import { requireApiUser } from "@/lib/auth";
import { publishGame, publishInfo, unpublishGame } from "@/lib/server/games/publish";
import { RateLimiter, tooManyRequests } from "@/lib/server/rate-limit";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";

type Ctx = { params: Promise<{ gameId: string }> };

const publishes = new RateLimiter({ name: "publish", limit: 12, windowMs: 10 * 60_000 });

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    return Response.json(await publishInfo(userId, (await params).gameId), { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}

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

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    return Response.json(await unpublishGame(userId, (await params).gameId), { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
