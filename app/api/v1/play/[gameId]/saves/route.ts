import { bearerToken, handlePlay, MAX_BODY_BYTES, playPreflight, readJsonBody } from "@/lib/server/play/http";
import { cloudSave } from "@/lib/server/play/service";

type Ctx = { params: Promise<{ gameId: string }> };

export async function POST(request: Request, { params }: Ctx) {
  const { gameId } = await params;
  return handlePlay(request, gameId, async () => {
    const body = await readJsonBody(request, MAX_BODY_BYTES);
    return cloudSave(gameId, { token: bearerToken(request, body), body });
  });
}

export const OPTIONS = playPreflight;
