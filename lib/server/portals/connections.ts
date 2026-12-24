import "server-only";

import { and, eq } from "drizzle-orm";

import { DecryptError, open, seal } from "@/lib/crypto/keyring";
import { db, type Executor } from "@/lib/db";
import { portalConnections, type PortalConnectionRow } from "@/lib/db/schema";
import type { PortalConnectionInfo, PortalConnectionKind } from "@/lib/portals/types";
import { keyring } from "@/lib/server/keys";

import { normalizeItchKey, verifyItchKey, type ItchProfile } from "./itch";
import { PortalError } from "./package";

export function portalConnectionContext(userId: string, kind: PortalConnectionKind) {
  return `gamesmith/portal-connection/v1|${userId}|${kind}`;
}

function info(row: PortalConnectionRow): PortalConnectionInfo {
  return { kind: row.kind as PortalConnectionKind, label: row.label, status: row.status, verifiedAt: row.verifiedAt?.toISOString() ?? null };
}

export async function listPortalConnections(userId: string, database: Executor = db()): Promise<PortalConnectionInfo[]> {
  const rows = await database.select().from(portalConnections).where(eq(portalConnections.userId, userId));
  return rows.map(info);
}

export async function connectItch(
  userId: string,
  rawKey: string,
  deps: { fetch?: typeof fetch; database?: Executor } = {},
): Promise<{ connection: PortalConnectionInfo; profile: ItchProfile }> {
  const database = deps.database ?? db();
  let key: string;
  try {
    key = normalizeItchKey(rawKey);
  } catch (error) {
    throw new PortalError(422, (error as Error).message, "key");
  }
  const check = await verifyItchKey(key, deps.fetch);
  if (!check.ok) throw new PortalError(check.code === "invalid" ? 422 : 503, check.message, "key");
  const sealed = seal(keyring(), key, portalConnectionContext(userId, "itch"));
  const fields = { ...sealed, label: check.profile.username, status: "valid" as const, verifiedAt: new Date() };
  const [row] = await database
    .insert(portalConnections)
    .values({ userId, kind: "itch", ...fields })
    .onConflictDoUpdate({ target: [portalConnections.userId, portalConnections.kind], set: { ...fields, updatedAt: new Date() } })
    .returning();
  return { connection: info(row), profile: check.profile };
}

export async function removePortalConnection(userId: string, kind: PortalConnectionKind, database: Executor = db()) {
  await database.delete(portalConnections).where(and(eq(portalConnections.userId, userId), eq(portalConnections.kind, kind)));
}

export async function openPortalKey(userId: string, kind: PortalConnectionKind, database: Executor = db()): Promise<string | null> {
  const [row] = await database
    .select()
    .from(portalConnections)
    .where(and(eq(portalConnections.userId, userId), eq(portalConnections.kind, kind)))
    .limit(1);
  if (!row) return null;
  try {
    return open(keyring(), row, portalConnectionContext(userId, kind));
  } catch (error) {
    if (error instanceof DecryptError) throw new PortalError(409, "Your saved itch.io key can't be decrypted. Connect it again.");
    throw error;
  }
}
