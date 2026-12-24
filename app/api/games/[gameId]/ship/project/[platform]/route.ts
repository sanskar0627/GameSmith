import { serverEnv } from "@/lib/env";
import { archiveName, writeZip } from "@/lib/server/sandbox/archive";
import { requireGameAccessFor } from "@/lib/server/games/access";
import { ensureIcon } from "@/lib/server/ship/assets";
import { download, notFound, ownerId, shipErrorResponse } from "@/lib/server/ship/http";
import { servicesTarget } from "@/lib/server/play/service";
import { projectDownloadEntries } from "@/lib/server/ship/native-project";
import { readBuildFiles } from "@/lib/server/ship/preview-server";
import { pwaEntries } from "@/lib/server/ship/pwa";
import { getOrCreateProject, publishedBuildFor, ShipError } from "@/lib/server/ship/projects";
import { RateLimiter } from "@/lib/server/rate-limit";

// Each download renders icons and zips the whole published build.
const downloads = new RateLimiter({ name: "ship-project-download", limit: 20, windowMs: 10 * 60_000 });

type Ctx = { params: Promise<{ gameId: string; platform: string }> };

/**
 * "Download Android Studio project" / "Download Xcode project": a complete
 * Capacitor project with the published build, icons, splash, app id,
 * version and orientation. Never includes signing keys. `pwa`: the
 * published build as an installable, offline web app. Owner only.
 */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const { gameId, platform } = await params;
    if (platform !== "android" && platform !== "ios" && platform !== "pwa") return notFound();
    if (!(await downloads.take(userId))) throw new ShipError(429, "Too many downloads. Give it a few minutes.");
    const game = await requireGameAccessFor(gameId, userId, "write");
    const project = await getOrCreateProject(userId, gameId);
    const published = await publishedBuildFor(game);
    if (!published) throw new ShipError(422, "Publish the web version first. The project is made from the published build.");
    const web = await readBuildFiles(published);
    if (platform === "pwa") {
      const zip = writeZip(
        await pwaEntries(web, await ensureIcon(project), {
          appName: project.appName,
          shortName: project.appName,
          description: project.listing.shortDescription,
          brandColor: project.brandColor,
          orientation: game.orientation,
          services: await servicesTarget(game.id, serverEnv().NEXT_PUBLIC_APP_URL),
        }),
        `${archiveName(project.appName)}-web-app`,
      );
      return download(zip, `${archiveName(project.appName)}-web-app.zip`, "application/zip");
    }
    const entries = await projectDownloadEntries(platform, {
      config: {
        appName: project.appName,
        packageId: project.packageId,
        iosBundleId: project.iosBundleId ?? project.packageId,
        versionName: project.versionName,
        versionCode: Math.max(project.versionCode, project.lastBuiltCode + 1),
        orientation: game.orientation,
        brandColor: project.brandColor,
        services: await servicesTarget(game.id, serverEnv().NEXT_PUBLIC_APP_URL),
      },
      web,
      icon: await ensureIcon(project),
    });
    const name = `${archiveName(project.appName)}-${platform === "android" ? "android-studio" : "xcode"}`;
    return download(writeZip(entries, name), `${name}.zip`, "application/zip");
  } catch (error) {
    return shipErrorResponse(error);
  }
}
