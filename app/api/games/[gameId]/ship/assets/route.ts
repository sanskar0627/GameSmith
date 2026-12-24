import { z } from "zod";

import { readAsset, uploadIcon, uploadScreenshot } from "@/lib/server/ship/assets";
import { notFound, ownerId, privateHeaders, shipErrorResponse } from "@/lib/server/ship/http";
import { getOrCreateProject, ShipError } from "@/lib/server/ship/projects";
import { RateLimiter } from "@/lib/server/rate-limit";
import { shipState } from "@/lib/server/ship/state";

type Ctx = { params: Promise<{ gameId: string }> };

/** One of the project's screenshots, by its key (only keys the project lists). Owner only. */
export async function GET(request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const project = await getOrCreateProject(userId, (await params).gameId);
    const key = new URL(request.url).searchParams.get("key") ?? "";
    if (!project.screenshots.some((s) => s.key === key)) return notFound();
    const data = await readAsset(key);
    if (!data) return notFound();
    const download = new URL(request.url).searchParams.has("download");
    return new Response(new Uint8Array(data), {
      headers: {
        ...privateHeaders,
        "content-type": "image/jpeg",
        ...(download ? { "content-disposition": `attachment; filename="${key.split("/").pop()}"` } : {}),
      },
    });
  } catch (error) {
    return shipErrorResponse(error);
  }
}

const kind = z.enum(["icon", "phone", "tablet", "iphone", "ipad"]);
// Each upload is decoded and re-encoded (seconds of CPU for a big image) and stored.
const uploads = new RateLimiter({ name: "ship-asset-upload", limit: 30, windowMs: 10 * 60_000 });

/** Owner uploads: their own icon, or a screenshot for one device. multipart/form-data with `kind` and `file`. */
export async function POST(request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const { gameId } = await params;
    if (!(await uploads.take(userId))) throw new ShipError(429, "That's a lot of uploads. Wait a few minutes and try again.");
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    const parsed = kind.safeParse(form?.get("kind"));
    if (!form || !(file instanceof File) || !parsed.success) throw new ShipError(400, "Choose an image to upload.");
    if (file.size > 8 * 1024 * 1024) throw new ShipError(400, "Keep images under 8 MB.");
    const data = Buffer.from(await file.arrayBuffer());
    if (parsed.data === "icon") await uploadIcon(userId, gameId, data);
    else await uploadScreenshot(userId, gameId, parsed.data, data);
    return Response.json(await shipState(userId, gameId), { headers: privateHeaders });
  } catch (error) {
    return shipErrorResponse(error);
  }
}
