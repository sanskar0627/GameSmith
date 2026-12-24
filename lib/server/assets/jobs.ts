import "server-only";

import { Queue, QueueEvents } from "bullmq";

import { agentMode, redisOptions } from "@/lib/server/agent/queue";
import { buildStorage } from "@/lib/server/games/storage";

import { blenderProcess, BlenderJobError, type BlenderDeps, type BlenderOptions, type BlenderReport, type ModelInputFormat } from "./blender-client";

/**
 * Background work for assets, same deployment model as ship jobs:
 *
 * - `asset-jobs`: generations and uploads started from the Assets panel
 *   (the web process answers right away; the panel polls).
 * - `blender-jobs`: one model through the Blender worker at a time. Agent
 *   runs (already in the worker) and asset jobs both wait on it, so the
 *   heavy step is serialized across every process.
 *
 * Model bytes never go through Redis: the job names storage keys and the
 * Blender job writes its outputs next to the input.
 *
 * With AGENT_QUEUE=inline (development) both run in this process.
 */

export const ASSET_QUEUE = "asset-jobs";
export const BLENDER_QUEUE = "blender-jobs";

export type AssetJob = { assetId: string };
export type BlenderJob = { key: string; format: ModelInputFormat; options: BlenderOptions };
/** Storage keys of the outputs, written next to the input. */
export type BlenderJobResult = { glbKey: string; lods: { ratio: number; triangles: number; key: string }[]; thumbnailKey: string | null; report: BlenderReport };

const g = globalThis as unknown as {
  __gsAssetQueue?: Queue<AssetJob>;
  __gsBlenderQueue?: Queue<BlenderJob, BlenderJobResult>;
  __gsBlenderEvents?: QueueEvents;
  __gsAssetInline?: (job: AssetJob) => Promise<void>;
  __gsBlenderDeps?: BlenderDeps;
};

/** Tests swap the inline executor and the Blender transport. */
export function setAssetRuntimeForTests(runtime: { inline?: (job: AssetJob) => Promise<void>; blender?: BlenderDeps } | null) {
  g.__gsAssetInline = runtime?.inline;
  g.__gsBlenderDeps = runtime?.blender;
}

export function testBlenderDeps(): BlenderDeps | undefined {
  return g.__gsBlenderDeps;
}

function assetQueue() {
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

/** Starts a panel generation or upload in the background. */
export async function dispatchAssetJob(job: AssetJob): Promise<void> {
  if (agentMode() === "redis") {
    await assetQueue().add("asset", job, { jobId: `asset-${job.assetId}`, attempts: 1, removeOnComplete: 500, removeOnFail: 500 });
    return;
  }
  const run =
    g.__gsAssetInline ??
    (async (j: AssetJob) => {
      const { runAssetJob } = await import("./service");
      await runAssetJob(j.assetId);
    });
  void run(job).catch((error) => console.error("[assets] inline job crashed", error));
}

/** Worker side of `blender-jobs`: storage in, Blender worker, storage out. */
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

/** Runs a model through Blender, through the queue in production, and waits for it. */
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
