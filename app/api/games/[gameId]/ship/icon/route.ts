import { resized } from "@/lib/server/ship/art";
import { ensureIcon } from "@/lib/server/ship/assets";
import { ownerId, privateHeaders, shipErrorResponse } from "@/lib/server/ship/http";
import { getOrCreateProject } from "@/lib/server/ship/projects";

type Ctx = { params: Promise<{ gameId: string }> };

/** The app icon (generated from gameplay on first request). ?size=512 for the Play Store icon. Owner only. */
export async function GET(request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const project = await getOrCreateProject(userId, (await params).gameId);
    const icon = await ensureIcon(project);
    const size = Number(new URL(request.url).searchParams.get("size"));
    const data = [48, 192, 512].includes(size) ? await resized(icon, size) : icon;
    const download = new URL(request.url).searchParams.has("download");
    return new Response(new Uint8Array(data), {
      headers: {
        ...privateHeaders,
        "content-type": "image/png",
        ...(download ? { "content-disposition": `attachment; filename="icon-${size || 1024}.png"` } : {}),
      },
    });
  } catch (error) {
    return shipErrorResponse(error);
  }
}
