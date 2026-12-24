import { bearerToken, handlePlay, playPreflight, readJsonBody } from "@/lib/server/play/http";
import { setPlayerName } from "@/lib/server/play/service";

type Ctx = { params: Promise<{ gameId: string }> };

export async function POST(request: Request, { params }: Ctx) {
  const { gameId } = await params;
  return handlePlay(request, gameId, async () => {
    const body = await readJsonBody(request, 4096);
    return setPlayerName(gameId, { token: bearerToken(request, body), body });
  });
}

export const OPTIONS = playPreflight;
