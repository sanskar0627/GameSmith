import "server-only";

import { and, eq } from "drizzle-orm";

import { DecryptError, open, seal } from "@/lib/crypto/keyring";
import { db, type Executor } from "@/lib/db";
import { storeConnections, type StoreConnectionRow } from "@/lib/db/schema";
import { keyring } from "@/lib/server/keys";
import type { StoreConnectionInfo, StoreKind } from "@/lib/ship/types";

import { AscError, parseAscKey, validateAscKey, type AscKey } from "./app-store";
import { parseServiceAccount, PlayError, validatePlayCredentials, type ServiceAccount } from "./google-play";

/**
 * Store credentials, BYOK style. Sealed with the keyring (AAD binds them to
 * the user and store); only `label` ever leaves the server. Saving runs a
 * read-only check: rejected credentials are never stored, unreachable
 * stores save them as "unverified".
 */

export function connectionContext(userId: string, store: StoreKind) {
  return `gamesmith/store-connection/v1|${userId}|${store}`;
}

export class ConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConnectionError";
  }
}

function info(row: StoreConnectionRow): StoreConnectionInfo {
  return { store: row.store, label: row.label, status: row.status, verifiedAt: row.verifiedAt?.toISOString() ?? null };
}

export async function listConnections(userId: string, database: Executor = db()): Promise<StoreConnectionInfo[]> {
  const rows = await database.select().from(storeConnections).where(eq(storeConnections.userId, userId));
  return rows.map(info);
}

async function save(userId: string, store: StoreKind, secret: string, label: string, status: "valid" | "unverified", database: Executor) {
  const sealed = seal(keyring(), secret, connectionContext(userId, store));
  const fields = { ...sealed, label, status, verifiedAt: status === "valid" ? new Date() : null };
  const [row] = await database
    .insert(storeConnections)
    .values({ userId, store, ...fields })
    .onConflictDoUpdate({ target: [storeConnections.userId, storeConnections.store], set: { ...fields, updatedAt: new Date() } })
    .returning();
  return info(row);
}

type Deps = { fetch?: typeof fetch; database?: Executor };

/** Google Play service account JSON. Optionally checks access to one app (dry run). */
export async function connectGooglePlay(userId: string, json: string, packageName: string | null, deps: Deps = {}) {
  const database = deps.database ?? db();
  let sa: ServiceAccount;
  try {
    sa = parseServiceAccount(json);
  } catch (error) {
    throw new ConnectionError(error instanceof PlayError ? error.message : "That key file can't be read.");
  }
  const check = await validatePlayCredentials(sa, packageName, deps.fetch);
  if (!check.ok && check.error.code !== "unreachable") throw new ConnectionError(check.error.message);
  const connection = await save(userId, "google_play", JSON.stringify(sa), sa.client_email, check.ok ? "valid" : "unverified", database);
  return { connection, appAccess: check.ok ? check.appAccess : null };
}

export async function connectAppStore(userId: string, input: { keyId: string; issuerId: string; privateKey: string }, deps: Deps = {}) {
  const database = deps.database ?? db();
  let key: AscKey;
  try {
    key = parseAscKey(input);
  } catch (error) {
    throw new ConnectionError(error instanceof AscError ? error.message : "That key can't be read.");
  }
  const check = await validateAscKey(key, deps.fetch);
  if (!check.ok && check.error.code === "invalid-credentials") throw new ConnectionError(check.error.message);
  return save(userId, "app_store", JSON.stringify(key), `Key ${key.keyId}`, check.ok ? "valid" : "unverified", database);
}

export async function removeConnection(userId: string, store: StoreKind, database: Executor = db()) {
  await database.delete(storeConnections).where(and(eq(storeConnections.userId, userId), eq(storeConnections.store, store)));
}

/** Server-only: the decrypted credentials for an upload. */
export async function openConnection<T extends StoreKind>(
  userId: string,
  store: T,
  database: Executor = db(),
): Promise<(T extends "google_play" ? ServiceAccount : AscKey) | null> {
  const [row] = await database
    .select()
    .from(storeConnections)
    .where(and(eq(storeConnections.userId, userId), eq(storeConnections.store, store)))
    .limit(1);
  if (!row) return null;
  try {
    return JSON.parse(open(keyring(), row, connectionContext(userId, store)));
  } catch (error) {
    if (error instanceof DecryptError) throw new ConnectionError("Your saved store key can't be decrypted. Connect it again.");
    throw error;
  }
}
