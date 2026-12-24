import { handlePlay, playPreflight } from "@/lib/server/play/http";
import { leaderboard } from "@/lib/server/play/service";

type Ctx = { params: Promise<{ gameId: string; board: string }> };

export async function GET(request: Request, { params }: Ctx) {
  const { gameId, board } = await params;
  const query = new URL(request.url).searchParams;
  return handlePlay(request, gameId, async () =>
    leaderboard(gameId, { key: query.get("key"), board, window: query.get("window"), limit: query.get("limit") }),
  );
}

export const OPTIONS = playPreflight;
