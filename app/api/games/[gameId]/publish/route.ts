import { requireApiUser } from "@/lib/auth";
import { publishGame, publishInfo, unpublishGame } from "@/lib/server/games/publish";
import { RateLimiter, tooManyRequests } from "@/lib/server/rate-limit";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";

type Ctx = { params: Promise<{ gameId: string }> };

// Each publish runs a production build in the sandbox (up to 3 minutes of CPU) and stores it.
const publishes = new RateLimiter({ name: "publish", limit: 12, windowMs: 10 * 60_000 });

/** Whether the game is published, which version, and when. Owner only. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    return Response.json(await publishInfo(userId, (await params).gameId), { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}

/** Builds the game and publishes it (also republishes). 409 while the agent works, 422 if the build fails. */
export async function POST(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    const limit = await publishes.check(userId);
    if (!limit.ok) return tooManyRequests(limit, "That's a lot of publishing. Give it a few minutes.");
    return Response.json(await publishGame(userId, (await params).gameId), { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}

/** Takes the game off /play and deletes its builds. */
export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    return Response.json(await unpublishGame(userId, (await params).gameId), { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
