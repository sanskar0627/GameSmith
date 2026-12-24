import { z } from "zod";

import { requireApiUser } from "@/lib/auth";
import { requireGameAccessFor } from "@/lib/server/games/access";
import { listVersions, toGameVersion } from "@/lib/server/games/queries";
import { saveVersion } from "@/lib/server/games/versions";
import { RateLimiter, tooManyRequests } from "@/lib/server/rate-limit";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";

type Ctx = { params: Promise<{ gameId: string }> };

/** The game's versions, newest first. Owner only. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    const game = await requireGameAccessFor((await params).gameId, userId, "write");
    return Response.json({ versions: (await listVersions(game.id)).map(toGameVersion) }, { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}

const body = z.object({ label: z.string().max(200).optional() });
// Each save snapshots the whole workspace (up to 100 MB).
const saves = new RateLimiter({ name: "version-save", limit: 30, windowMs: 10 * 60_000 });

/** Saves the live files as a new version ("Save version" in the editor). 409 while the agent works. */
export async function POST(request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    const limit = await saves.check(userId);
    if (!limit.ok) return tooManyRequests(limit, "Too many saves in a short time. Give it a minute.");
    const parsed = body.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return Response.json({ error: "Send { label }." }, { status: 400 });
    const version = await saveVersion(userId, (await params).gameId, parsed.data.label ?? "");
    return Response.json({ version }, { status: 201, headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
