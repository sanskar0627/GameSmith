import { handlePlay, playPreflight } from "@/lib/server/play/http";
import { dailyChallenge } from "@/lib/server/play/service";

type Ctx = { params: Promise<{ gameId: string }> };

export async function GET(request: Request, { params }: Ctx) {
  const { gameId } = await params;
  const key = new URL(request.url).searchParams.get("key");
  return handlePlay(request, gameId, async () => dailyChallenge(gameId, key));
}

export const OPTIONS = playPreflight;
