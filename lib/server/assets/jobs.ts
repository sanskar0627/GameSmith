import "server-only";

import { Queue, QueueEvents } from "bullmq";

import { agentMode, redisOptions } from "@/lib/server/queue-config";
import { buildStorage } from "@/lib/server/games/storage";

import { blenderProcess, BlenderJobError, type BlenderDeps, type BlenderOptions, type BlenderReport, type ModelInputFormat } from "./blender-client";

export const ASSET_QUEUE = "asset-jobs";
export const BLENDER_QUEUE = "blender-jobs";

export type AssetJob = { assetId: string };
export type BlenderJob = { key: string; format: ModelInputFormat; options: BlenderOptions };
export type BlenderJobResult = { glbKey: string; lods: { ratio: number; triangles: number; key: string }[]; thumbnailKey: string | null; report: BlenderReport };

const g = globalThis as unknown as {
  __gsAssetQueue?: Queue<AssetJob>;
  __gsBlenderQueue?: Queue<BlenderJob, BlenderJobResult>;
  __gsBlenderEvents?: QueueEvents;
  __gsAssetInline?: (job: AssetJob) => Promise<void>;
  __gsBlenderDeps?: BlenderDeps;
};

export function setAssetRuntimeForTests(runtime: { inline?: (job: AssetJob) => Promise<void>; blender?: BlenderDeps } | null) {
  g.__gsAssetInline = runtime?.inline;
  g.__gsBlenderDeps = runtime?.blender;
}

export function testBlenderDeps(): BlenderDeps | undefined {
  return g.__gsBlenderDeps;
}

export function assetQueue() {
  g.__gsAssetQueue ??= new Queue<AssetJob>(ASSET_QUEUE, { connection: redisOptions() });
  return g.__gsAssetQueue;
}

function blenderQueue() {
  g.__gsBlenderQueue ??= new Queue<BlenderJob, BlenderJobResult>(BLENDER_QUEUE, { connection: redisOptions() });
  return g.__gsBlenderQueue;
}

function blenderEvents() {
  g.__gsBlenderEvents ??= new QueueEvents(BLENDER_QUEUE, { connection: redisOptions() });
  return g.__gsBlenderEvents;
}

export async function closeAssetQueues() {
  await Promise.all([g.__gsAssetQueue?.close(), g.__gsBlenderQueue?.close(), g.__gsBlenderEvents?.close()]);
  g.__gsAssetQueue = undefined;
  g.__gsBlenderQueue = undefined;
  g.__gsBlenderEvents = undefined;
}

export function inlineAssetRunner(): ((job: AssetJob) => Promise<void>) | undefined {
  return g.__gsAssetInline;
}

export async function executeBlenderJob(job: BlenderJob, deps: BlenderDeps = g.__gsBlenderDeps ?? {}): Promise<BlenderJobResult> {
  const storage = buildStorage();
  const input = await storage.get(job.key);
  if (!input) throw new BlenderJobError("The model to process is missing from storage.");
  const result = await blenderProcess(input, job.format, job.options, deps);
  const base = job.key.replace(/\/[^/]+$/, "");
  const glbKey = `${base}/optimized.glb`;
  await storage.put(glbKey, result.glb);
  const lods = [];
  for (const [i, lod] of result.lods.entries()) {
    const key = `${base}/lod${i + 1}.glb`;
    await storage.put(key, lod.glb);
    lods.push({ ratio: lod.ratio, triangles: lod.triangles, key });
  }
  let thumbnailKey: string | null = null;
  if (result.thumbnail) {
    thumbnailKey = `${base}/render.png`;
    await storage.put(thumbnailKey, result.thumbnail);
  }
  return { glbKey, lods, thumbnailKey, report: result.report };
}

export async function optimizeModel(job: BlenderJob, timeoutMs = 8 * 60_000): Promise<BlenderJobResult> {
  if (agentMode() !== "redis") return executeBlenderJob(job);
  const queued = await blenderQueue().add("process", job, { attempts: 1, removeOnComplete: 200, removeOnFail: 200 });
  try {
    return await queued.waitUntilFinished(blenderEvents(), timeoutMs);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new BlenderJobError(/timed out|timeout/i.test(message) ? "Processing the 3D model took too long." : message.slice(0, 300));
  }
}
