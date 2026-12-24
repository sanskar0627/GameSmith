import { requireApiUser } from "@/lib/auth";
import { downloadPlayableZip } from "@/lib/server/games/publish";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";
import { downloadGameZip } from "@/lib/server/sandbox/service";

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
