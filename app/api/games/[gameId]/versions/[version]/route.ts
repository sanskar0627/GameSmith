import { requireApiUser } from "@/lib/auth";
import { versionDetail } from "@/lib/server/games/versions";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";

type Ctx = { params: Promise<{ gameId: string; version: string }> };

/** One version's files and what changed since the version before it. Owner only. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    const { gameId, version } = await params;
    return Response.json(await versionDetail(userId, gameId, Number(version)), { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
