import { PORTALS, type PortalId } from "@/lib/portals/types";
import { portalErrorResponse } from "@/lib/server/portals/http";
import { PortalError } from "@/lib/server/portals/package";
import { downloadPortalPackage } from "@/lib/server/portals/service";
import { RateLimiter } from "@/lib/server/rate-limit";
import { download, notFound, ownerId } from "@/lib/server/ship/http";

const downloads = new RateLimiter({ name: "portal-package-download", limit: 30, windowMs: 10 * 60_000 });

type Ctx = { params: Promise<{ gameId: string; portal: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const { gameId, portal } = await params;
    if (!(PORTALS as readonly string[]).includes(portal)) return notFound();
    if (!(await downloads.take(userId))) throw new PortalError(429, "Too many downloads. Give it a few minutes.");
    const pkg = await downloadPortalPackage(userId, gameId, portal as PortalId);
    return download(pkg.data, pkg.filename, "application/zip");
  } catch (error) {
    return portalErrorResponse(error);
  }
}
