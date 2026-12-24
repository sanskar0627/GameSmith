import { featureGraphicFor } from "@/lib/server/ship/assets";
import { ownerId, privateHeaders, shipErrorResponse } from "@/lib/server/ship/http";
import { getOrCreateProject } from "@/lib/server/ship/projects";

type Ctx = { params: Promise<{ gameId: string }> };

/** Google Play feature graphic (1024 x 500 JPEG), made from gameplay. Owner only. */
export async function GET(request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const project = await getOrCreateProject(userId, (await params).gameId);
    const data = await featureGraphicFor(project);
    const download = new URL(request.url).searchParams.has("download");
    return new Response(new Uint8Array(data), {
      headers: { ...privateHeaders, "content-type": "image/jpeg", ...(download ? { "content-disposition": 'attachment; filename="feature-graphic.jpg"' } : {}) },
    });
  } catch (error) {
    return shipErrorResponse(error);
  }
}
