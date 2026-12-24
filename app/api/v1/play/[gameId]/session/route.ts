import { handlePlay, playPreflight, readJsonBody } from "@/lib/server/play/http";
import { openSession } from "@/lib/server/play/service";

type Ctx = { params: Promise<{ gameId: string }> };

export async function POST(request: Request, { params }: Ctx) {
  const { gameId } = await params;
  return handlePlay(request, gameId, async ({ ip }) => openSession(gameId, await readJsonBody(request, 2048), ip));
}

export const OPTIONS = playPreflight;
