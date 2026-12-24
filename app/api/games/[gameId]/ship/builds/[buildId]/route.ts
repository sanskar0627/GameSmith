import { ownerId, privateHeaders, shipErrorResponse } from "@/lib/server/ship/http";
import { getNativeBuild } from "@/lib/server/ship/jobs";
import { buildInfo } from "@/lib/server/ship/state";

type Ctx = { params: Promise<{ gameId: string; buildId: string }> };

/**
 * A build's progress and log. `?since=<chars>` returns only the log after
 * that offset, so the page can follow along cheaply. Owner only.
 */
export async function GET(request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const { gameId, buildId } = await params;
    const build = await getNativeBuild(userId, gameId, buildId);
    const since = Math.max(0, Number(new URL(request.url).searchParams.get("since")) || 0);
    const log = since > build.log.length ? build.log : build.log.slice(since);
    return Response.json({ build: buildInfo(build), log, logLength: build.log.length, reset: since > build.log.length }, { headers: privateHeaders });
  } catch (error) {
    return shipErrorResponse(error);
  }
}
