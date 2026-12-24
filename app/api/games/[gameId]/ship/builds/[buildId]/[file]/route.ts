import { buildStorage } from "@/lib/server/games/storage";
import { download, notFound, ownerId, shipErrorResponse } from "@/lib/server/ship/http";
import { getNativeBuild } from "@/lib/server/ship/jobs";
import { getOrCreateProject } from "@/lib/server/ship/projects";

type Ctx = { params: Promise<{ gameId: string; buildId: string; file: string }> };

/** The signed AAB (for Google Play) or APK (to install on a phone). Owner only. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const { gameId, buildId, file } = await params;
    if (file !== "app.aab" && file !== "app.apk") return notFound();
    const build = await getNativeBuild(userId, gameId, buildId);
    const key = file === "app.aab" ? build.aabKey : build.apkKey;
    if (build.status !== "succeeded" || !key) return notFound();
    const data = await buildStorage().get(key);
    if (!data) return notFound();
    const project = await getOrCreateProject(userId, gameId);
    const name = `${project.appName.replace(/[^\w-]+/g, "-").toLowerCase() || "game"}-${build.versionName}-${build.versionCode}.${file.slice(4)}`;
    return download(data, name, file === "app.apk" ? "application/vnd.android.package-archive" : "application/octet-stream");
  } catch (error) {
    return shipErrorResponse(error);
  }
}
