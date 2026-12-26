import "server-only";

import { UnauthorizedError } from "@/lib/auth";
import { InsufficientSparksError } from "@/lib/server/billing/wallet";
import { ModelUnavailableError } from "@/lib/server/billing/runs";
import { GameNotFoundError } from "@/lib/server/games/access";
import { GameBusyError } from "@/lib/server/games/lock";

import { databaseProblem } from "@/lib/db/errors";
import { outageMessage } from "@/lib/system/outage";

import { QueueUnavailableError } from "./queue";
import { RunInProgressError, RunInputError, RunNotFoundError, RunsRateLimitedError, SandboxOfflineError } from "./service";

const MODEL_REASON: Record<ModelUnavailableError["reason"], string> = {
  "needs-key": "This model needs your own API key. Add one in Settings > API keys, or pick another model.",
  "platform-unavailable": "This model isn't available on sparks right now. Pick another model or add your own key.",
  "unknown-model": "That model isn't available any more. Pick another one.",
};

export function runErrorResponse(error: unknown): Response {
  if (error instanceof UnauthorizedError) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (error instanceof GameNotFoundError) return Response.json({ error: "Not found" }, { status: 404 });
  if (error instanceof GameBusyError) return Response.json({ error: error.message, code: error.code }, { status: 409 });
  if (error instanceof RunInProgressError) {
    return Response.json({ error: error.message, runId: error.runId || undefined }, { status: 409 });
  }
  if (error instanceof InsufficientSparksError) {
    return Response.json(
      { error: "You're out of sparks. Top up, or add your own API key to keep building.", code: "no-sparks" },
      { status: 402 },
    );
  }
  if (error instanceof ModelUnavailableError) {
    return Response.json({ error: MODEL_REASON[error.reason], code: error.reason }, { status: 400 });
  }
  if (error instanceof RunsRateLimitedError) return Response.json({ error: error.message }, { status: 429 });
  if (error instanceof RunNotFoundError) return Response.json({ error: error.message }, { status: 404 });
  if (error instanceof RunInputError) return Response.json({ error: error.message }, { status: 400 });
  if (error instanceof SandboxOfflineError) {
    console.error("[agent] sandbox manager unreachable, run not started");
    return Response.json({ error: outageMessage("sandbox"), code: "sandbox-offline" }, { status: 503 });
  }
  if (error instanceof QueueUnavailableError) {
    console.error("[agent] run queue unreachable, run not started");
    return Response.json({ error: outageMessage("queue"), code: "queue-offline" }, { status: 503 });
  }
  const database = databaseProblem(error);
  if (database) {
    console.error(`[agent] database unavailable: ${database.hint} (${database.code})`);
    return Response.json({ error: outageMessage("database"), code: "database-offline" }, { status: 503 });
  }
  console.error("[agent] request failed", error);
  return Response.json({ error: "Something went wrong. Try again." }, { status: 500 });
}
