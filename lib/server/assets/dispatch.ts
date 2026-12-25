import "server-only";

import { reportError } from "@/lib/observability/report";
import { agentMode } from "@/lib/server/queue-config";

import { assetQueue, inlineAssetRunner, type AssetJob } from "./jobs";
import { runAssetJob } from "./service";

export async function dispatchAssetJob(job: AssetJob): Promise<void> {
  if (agentMode() === "redis") {
    await assetQueue().add("asset", job, { jobId: `asset-${job.assetId}`, attempts: 1, removeOnComplete: 500, removeOnFail: 500 });
    return;
  }
  const run = inlineAssetRunner() ?? ((j: AssetJob) => runAssetJob(j.assetId));
  void run(job).catch((error) => {
    console.error("[assets] inline job crashed", error);
    void reportError(error, { source: "assets", tags: { kind: "inline-job", assetId: job.assetId } });
  });
}
