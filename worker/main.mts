import { writeFile } from "node:fs/promises";

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());

const { Worker } = await import("bullmq");
const { serverEnv } = await import("@/lib/env");
const { QUEUE_NAME, closeAgentConnections, redisOptions, runBus } = await import("@/lib/server/agent/queue");
const { executeRun } = await import("@/lib/server/agent/runner");
const { sweepStaleRuns } = await import("@/lib/server/agent/service");
const { reportError } = await import("@/lib/observability/report");
const { SHIP_QUEUE, executeShipJob, sweepStaleBuilds, closeShipQueue } = await import("@/lib/server/ship/jobs");
const { ASSET_QUEUE, BLENDER_QUEUE, executeBlenderJob, closeAssetQueues } = await import("@/lib/server/assets/jobs");
const { runAssetJob, sweepStaleAssets } = await import("@/lib/server/assets/service");
const { runHousekeeping } = await import("@/lib/server/housekeeping");

process.on("unhandledRejection", (reason) => void reportError(reason, { source: "worker", tags: { kind: "unhandledRejection" } }));
process.on("uncaughtExceptionMonitor", (error, origin) => void reportError(error, { source: "worker", tags: { kind: origin } }));

const env = serverEnv();
if (env.AGENT_QUEUE !== "redis") {
  console.error("[worker] AGENT_QUEUE is not redis: runs execute inside the web app. Set AGENT_QUEUE=redis to use this worker.");
  process.exit(1);
}

const active = new Set<string>();
const worker = new Worker<{ runId: string }>(
  QUEUE_NAME,
  async (job) => {
    active.add(job.data.runId);
    try {
      await executeRun(job.data.runId, { bus: runBus() });
    } finally {
      active.delete(job.data.runId);
    }
  },
  {
    connection: redisOptions(),
    concurrency: env.AGENT_CONCURRENCY,
    lockDuration: 120_000,
    maxStalledCount: 0,
  },
);

worker.on("failed", (job, error) => void reportError(error, { source: "worker", tags: { runId: job?.data.runId } }));

const shipWorker = new Worker(SHIP_QUEUE, async (job) => executeShipJob(job.data), {
  connection: redisOptions(),
  concurrency: 1,
  lockDuration: 60_000,
  maxStalledCount: 0,
});
shipWorker.on("failed", (job, error) => void reportError(error, { source: "worker", tags: { shipJob: job?.name } }));
const assetWorker = new Worker(ASSET_QUEUE, async (job) => void (await runAssetJob(job.data.assetId)), {
  connection: redisOptions(),
  concurrency: 2,
  lockDuration: 60_000,
  maxStalledCount: 0,
});
assetWorker.on("failed", (job, error) => void reportError(error, { source: "worker", tags: { assetJob: job?.data.assetId } }));
const blenderWorker = new Worker(BLENDER_QUEUE, async (job) => executeBlenderJob(job.data), {
  connection: redisOptions(),
  concurrency: 1,
  lockDuration: 120_000,
  maxStalledCount: 0,
});
blenderWorker.on("failed", (job, error) => void reportError(error, { source: "worker", tags: { blenderJob: job?.id } }));
worker.on("ready", () => console.log(`[worker] waiting for runs (concurrency ${env.AGENT_CONCURRENCY})`));

const sweep = () =>
  Promise.all([sweepStaleRuns(), sweepStaleBuilds().catch(() => 0), sweepStaleAssets().catch(() => 0)]).then(([n]) => n).then(
    (n) => n && console.log(`[worker] failed ${n} stale run(s)`),
    (error) => {
      console.error("[worker] sweep failed", error);
      void reportError(error, { source: "worker", tags: { kind: "sweep" } });
    },
  );
await sweep();
const sweeper = setInterval(sweep, 60_000);

const housekeeping = () =>
  runHousekeeping().then(
    (report) => (report.purgedGames || report.canceledSubscriptions) && console.log(`[worker] housekeeping ${JSON.stringify(report)}`),
    (error) => {
      console.error("[worker] housekeeping failed", error);
      void reportError(error, { source: "worker", tags: { kind: "housekeeping" } });
    },
  );
void housekeeping();
const housekeeper = setInterval(housekeeping, 10 * 60_000);

const heartbeatFile = process.env.WORKER_HEARTBEAT_FILE;
const beat = () => heartbeatFile && writeFile(heartbeatFile, String(Date.now())).catch(() => {});
void beat();
const heartbeat = setInterval(beat, 10_000);

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  clearInterval(sweeper);
  clearInterval(housekeeper);
  const drainMs = drainSeconds() * 1000;
  console.log(`[worker] ${signal}: ${active.size} run(s) active, draining for up to ${drainMs / 1000}s`);
  const closed = worker.close();
  if (active.size > 0 && drainMs > 0) {
    const drained = await Promise.race([
      closed.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), drainMs).unref()),
    ]);
    if (!drained) console.log(`[worker] drain time is up: stopping ${active.size} run(s)`);
  }
  if (active.size > 0) await Promise.all([...active].map((runId) => runBus().cancel(runId)));
  await closed;
  clearInterval(heartbeat);
  await shipWorker.close();
  await closeShipQueue();
  await Promise.all([assetWorker.close(), blenderWorker.close()]);
  await closeAssetQueues();
  await closeAgentConnections();
  console.log("[worker] stopped");
  process.exit(0);
}

function drainSeconds(): number {
  const raw = Number(process.env.WORKER_DRAIN_SECONDS ?? 0);
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 3600) : 0;
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
