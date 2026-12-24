/**
 * GameSmith agent worker: runs agent jobs from the BullMQ queue.
 *
 *   npm run worker        (needs AGENT_QUEUE=redis and Redis: npm run redis:up)
 *
 * Runs with the `react-server` export condition so server-only modules load
 * outside Next. One process handles AGENT_CONCURRENCY runs at a time; start
 * more processes to scale out.
 */
import { writeFile } from "node:fs/promises";

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());

const { Worker } = await import("bullmq");
const { serverEnv } = await import("@/lib/env");
const { QUEUE_NAME, closeAgentConnections, redisOptions, runBus } = await import("@/lib/server/agent/queue");
const { executeRun } = await import("@/lib/server/agent/runner");
const { sweepStaleRuns } = await import("@/lib/server/agent/service");
const { reportError } = await import("@/lib/observability/report");
// stores: app store shipping jobs (Android builds, mobile playtests, store screenshots).
const { SHIP_QUEUE, executeShipJob, sweepStaleBuilds, closeShipQueue } = await import("@/lib/server/ship/jobs");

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
    // A job whose worker died is not retried: the sweeper fails the run and releases its sparks.
    maxStalledCount: 0,
  },
);

worker.on("failed", (job, error) => void reportError(error, { source: "worker", tags: { runId: job?.data.runId } }));

// One ship job at a time: Gradle and headless Chrome are heavy, and the builder takes one build at a time.
const shipWorker = new Worker(SHIP_QUEUE, async (job) => executeShipJob(job.data), {
  connection: redisOptions(),
  concurrency: 1,
  lockDuration: 60_000,
  maxStalledCount: 0,
});
shipWorker.on("failed", (job, error) => void reportError(error, { source: "worker", tags: { shipJob: job?.name } }));
worker.on("ready", () => console.log(`[worker] waiting for runs (concurrency ${env.AGENT_CONCURRENCY})`));

const sweep = () =>
  Promise.all([sweepStaleRuns(), sweepStaleBuilds().catch(() => 0)]).then(([n]) => n).then(
    (n) => n && console.log(`[worker] failed ${n} stale run(s)`),
    (error) => console.error("[worker] sweep failed", error),
  );
await sweep();
const sweeper = setInterval(sweep, 60_000);

// Liveness for the container healthcheck (Dockerfile): touched while the event loop runs.
const heartbeatFile = process.env.WORKER_HEARTBEAT_FILE;
const beat = () => heartbeatFile && writeFile(heartbeatFile, String(Date.now())).catch(() => {});
void beat();
const heartbeat = setInterval(beat, 10_000);

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`[worker] ${signal}: stopping ${active.size} run(s)`);
  clearInterval(sweeper);
  clearInterval(heartbeat);
  // Ask running agents to stop; each saves what it has and settles its sparks.
  await Promise.all([...active].map((runId) => runBus().cancel(runId)));
  await worker.close();
  await shipWorker.close();
  await closeShipQueue();
  await closeAgentConnections();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
