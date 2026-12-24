import { requireApiUser } from "@/lib/auth";
import { downloadPlayableZip } from "@/lib/server/games/publish";
import { RateLimiter, tooManyRequests } from "@/lib/server/rate-limit";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";
import { downloadGameZip } from "@/lib/server/sandbox/service";

// A playable download runs a full production build; a source download zips the workspace.
const builds = new RateLimiter({ name: "download-build", limit: 10, windowMs: 10 * 60_000 });
const sources = new RateLimiter({ name: "download-source", limit: 30, windowMs: 10 * 60_000 });

/**
 * Downloads for the owner:
 *   (default)     the game's source as a zip (no dependencies or build output),
 *                 from the live workspace or the last snapshot when the sandbox sleeps.
 *   ?kind=build   a fresh production build as a zip that runs from any static host.
 */
export async function GET(request: Request, { params }: { params: Promise<{ gameId: string }> }) {
  try {
    const { userId } = await requireApiUser();
    const { gameId } = await params;
    const kind = new URL(request.url).searchParams.get("kind");
    const limit = await (kind === "build" ? builds : sources).check(userId);
    if (!limit.ok) return tooManyRequests(limit, "Too many downloads. Give it a few minutes.");
    const { filename, data } = kind === "build" ? await downloadPlayableZip(userId, gameId) : await downloadGameZip(userId, gameId);
    return new Response(new Uint8Array(data), {
      headers: {
        ...noStore,
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${filename}"`,
        "content-length": String(data.length),
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
