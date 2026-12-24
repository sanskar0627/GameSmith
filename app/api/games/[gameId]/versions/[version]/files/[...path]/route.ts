import { requireApiUser } from "@/lib/auth";
import { versionFile } from "@/lib/server/games/versions";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";

type Ctx = { params: Promise<{ gameId: string; version: string; path: string[] }> };

/** One file of an old version, as bytes (read-only preview). Owner only. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    const { gameId, version, path } = await params;
    const data = await versionFile(userId, gameId, Number(version), path.join("/"));
    return new Response(new Uint8Array(data), {
      headers: { ...noStore, "content-type": "application/octet-stream", "x-content-type-options": "nosniff" },
    });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
