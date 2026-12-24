import "server-only";

import { randomBytes } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { appProjects, type AppProject } from "@/lib/db/schema";
import { buildStorage } from "@/lib/server/games/storage";
import type { ScreenshotAsset, ScreenshotDevice } from "@/lib/ship/types";

import { featureGraphic, imageSize, masterIcon, normalizeUploadedIcon, storeScreenshot } from "./art";
import { getOrCreateProject, ShipError } from "./projects";

export const shipKey = (gameId: string, name: string) => `ship/${gameId}/${name}`;

export async function readAsset(key: string | null | undefined): Promise<Buffer | null> {
  if (!key) return null;
  const data = await buildStorage().get(key);
  return data ? Buffer.from(data) : null;
}

export async function ensureIcon(project: AppProject, database: Executor = db()): Promise<Buffer> {
  const existing = await readAsset(project.iconKey);
  if (existing) return existing;
  const shot = project.screenshots.find((s) => s.device === "phone") ?? project.screenshots[0];
  const icon = await masterIcon(project.brandColor, await readAsset(shot?.key));
  const key = shipKey(project.gameId, `icon-${randomBytes(4).toString("hex")}.png`);
  await buildStorage().put(key, icon);
  await database
    .update(appProjects)
    .set({ iconKey: key, iconSource: "generated" })
    .where(and(eq(appProjects.gameId, project.gameId), eq(appProjects.ownerId, project.ownerId)));
  return icon;
}

export async function regenerateIcon(ownerId: string, gameId: string, database: Executor = db()) {
  const project = await getOrCreateProject(ownerId, gameId, database);
  const shot = project.screenshots.find((s) => s.device === "phone") ?? project.screenshots[0];
  const icon = await masterIcon(project.brandColor, await readAsset(shot?.key));
  const key = shipKey(gameId, `icon-${randomBytes(4).toString("hex")}.png`);
  await buildStorage().put(key, icon);
  const [row] = await database
    .update(appProjects)
    .set({ iconKey: key, iconSource: "generated" })
    .where(and(eq(appProjects.gameId, gameId), eq(appProjects.ownerId, ownerId)))
    .returning();
  return row;
}

const MAX_UPLOAD = 8 * 1024 * 1024;

export async function uploadIcon(ownerId: string, gameId: string, data: Buffer, database: Executor = db()) {
  if (data.length > MAX_UPLOAD) throw new ShipError(400, "Keep images under 8 MB.");
  const project = await getOrCreateProject(ownerId, gameId, database);
  let icon: Buffer;
  try {
    icon = await normalizeUploadedIcon(data, project.brandColor);
  } catch (error) {
    throw new ShipError(400, error instanceof Error && /512|image/.test(error.message) ? error.message : "That file isn't an image we can use.");
  }
  const key = shipKey(gameId, `icon-${randomBytes(4).toString("hex")}.png`);
  await buildStorage().put(key, icon);
  const [row] = await database
    .update(appProjects)
    .set({ iconKey: key, iconSource: "uploaded" })
    .where(and(eq(appProjects.gameId, gameId), eq(appProjects.ownerId, ownerId)))
    .returning();
  return row;
}

export async function uploadScreenshot(ownerId: string, gameId: string, device: ScreenshotDevice, data: Buffer, database: Executor = db()) {
  if (data.length > MAX_UPLOAD) throw new ShipError(400, "Keep images under 8 MB.");
  const project = await getOrCreateProject(ownerId, gameId, database);
  let jpeg: Buffer;
  let size: { width: number; height: number };
  try {
    jpeg = await storeScreenshot(data);
    size = await imageSize(jpeg);
  } catch {
    throw new ShipError(400, "That file isn't an image we can use.");
  }
  const long = Math.max(size.width, size.height);
  const short = Math.min(size.width, size.height);
  if (short < 320 || long > 7680 || long / short > 2.3) {
    throw new ShipError(400, "Screenshots need sides between 320 and 7680 pixels, at most 2.3 times longer than wide.");
  }
  const key = shipKey(gameId, `screens/${device}-up-${randomBytes(4).toString("hex")}.jpg`);
  await buildStorage().put(key, jpeg);
  const keep = project.screenshots.filter((s) => s.device !== device || s.source === "uploaded");
  const added: ScreenshotAsset = { device, key, ...size, source: "uploaded" };
  const screenshots: ScreenshotAsset[] = [...keep, added].slice(-40);
  const [row] = await database
    .update(appProjects)
    .set({ screenshots })
    .where(and(eq(appProjects.gameId, gameId), eq(appProjects.ownerId, ownerId)))
    .returning();
  return row;
}

export async function removeScreenshot(ownerId: string, gameId: string, key: string, database: Executor = db()) {
  const project = await getOrCreateProject(ownerId, gameId, database);
  if (!project.screenshots.some((s) => s.key === key)) throw new ShipError(404, "That screenshot is gone.");
  const [row] = await database
    .update(appProjects)
    .set({ screenshots: project.screenshots.filter((s) => s.key !== key) })
    .where(and(eq(appProjects.gameId, gameId), eq(appProjects.ownerId, ownerId)))
    .returning();
  await buildStorage().deletePrefix(key).catch(() => {});
  return row;
}

export async function featureGraphicFor(project: AppProject): Promise<Buffer> {
  const shot =
    project.screenshots.find((s) => s.width > s.height) ?? project.screenshots.find((s) => s.device === "tablet") ?? project.screenshots[0];
  return featureGraphic(project.brandColor, await readAsset(shot?.key));
}
