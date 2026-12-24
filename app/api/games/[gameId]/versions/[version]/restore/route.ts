import { requireApiUser } from "@/lib/auth";
import { restoreVersion } from "@/lib/server/games/versions";
import { RateLimiter, tooManyRequests } from "@/lib/server/rate-limit";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";

type Ctx = { params: Promise<{ gameId: string; version: string }> };

// A restore rewrites the workspace and snapshots it as a new version.
const restores = new RateLimiter({ name: "version-restore", limit: 20, windowMs: 10 * 60_000 });

/**
 * Restores an old version as a new one ("Restored v2"). History is never
 * rewritten. 409 while the agent is working on the game.
 */
export async function POST(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    const limit = await restores.check(userId);
    if (!limit.ok) return tooManyRequests(limit, "Too many restores in a short time. Give it a minute.");
    const { gameId, version } = await params;
    return Response.json(await restoreVersion(userId, gameId, Number(version)), { status: 201, headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
