import { requireApiUser } from "@/lib/auth";
import { restoreVersion } from "@/lib/server/games/versions";
import { RateLimiter, tooManyRequests } from "@/lib/server/rate-limit";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";

type Ctx = { params: Promise<{ gameId: string; version: string }> };

const restores = new RateLimiter({ name: "version-restore", limit: 20, windowMs: 10 * 60_000 });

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
