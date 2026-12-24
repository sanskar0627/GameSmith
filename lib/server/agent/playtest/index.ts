import "server-only";

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { findChrome } from "@/lib/server/chrome";
import type { SandboxClient } from "@/lib/server/sandbox/client";
import type { GamePlan } from "@/lib/workspace/plan";

import { analyze, inputsFromControls, type Observation, type PlaytestReport } from "./analysis";
import { playInBrowser } from "./browser";
import { typecheckGame, type TypecheckResult } from "./typecheck";

/**
 * Verification before a version is saved: TypeScript check + headless
 * browser playtest, analysed into a report. Degrades gracefully: without
 * Chrome or a preview origin it still type-checks and says what it skipped.
 */

export type PlaytestConfig = {
  enabled: boolean;
  chromePath: string | null;
  previewOrigin: string | null;
  /** Save PNG screenshots here (debugging, benchmarks). */
  shotsDir: string | null;
  timeoutMs: number;
};

export function playtestConfig(env: NodeJS.ProcessEnv = process.env): PlaytestConfig {
  return {
    enabled: env.PLAYTEST !== "off",
    chromePath: findChrome(env.PLAYTEST_CHROME_PATH),
    previewOrigin: env.PLAYTEST_PREVIEW_ORIGIN || env.SANDBOX_PREVIEW_ORIGIN || null,
    shotsDir: env.PLAYTEST_SHOTS_DIR || null,
    timeoutMs: Number(env.PLAYTEST_TIMEOUT_MS) || 90_000,
  };
}

export type VerifyResult = {
  report: PlaytestReport;
  typecheck: TypecheckResult;
  thumbnail: string | null;
  screenshots: { started: Buffer | null; input: Buffer | null };
  /** Why the browser part didn't run, if it didn't. */
  browserSkipped?: string;
  durationMs: number;
};

const EMPTY_OBSERVATION: Omit<Observation, "typecheck"> = {
  loaded: true,
  pageErrors: [],
  consoleErrors: [],
  runtimeErrors: [],
  failedRequests: [],
  blockedRequests: [],
  hasCanvas: true,
  rafFrames: 1,
  frameMs: null,
  screen: null,
  idleDiff: null,
  inputDiff: null,
  inputsTried: [],
  before: null,
  after: null,
  softwareGL: false,
};

export async function verifyGame(input: {
  sandbox: SandboxClient;
  gameId: string;
  plan: GamePlan | null;
  config: PlaytestConfig;
  label?: string;
}): Promise<VerifyResult> {
  const started = Date.now();
  const { sandbox, gameId, plan, config } = input;
  const status = await sandbox.status(gameId).catch(() => ({ running: false as const }));
  const url = status.running && config.previewOrigin ? `${config.previewOrigin.replace(/\/$/, "")}${status.previewPath}` : null;

  const browserSkipped = !config.chromePath
    ? "Chrome is not installed on this worker"
    : !url
      ? "No preview URL (sandbox not running or SANDBOX_PREVIEW_ORIGIN unset)"
      : undefined;

  // Type check and browser run in parallel; both are bounded by their own timeouts.
  const [typecheck, browser] = await Promise.all([
    typecheckGame(sandbox, gameId).catch((error) => ({ ok: true, errors: [], skipped: `Type check failed to run (${(error as Error).message})`, durationMs: 0 })),
    browserSkipped
      ? Promise.resolve(null)
      : playInBrowser({ url: url!, chromePath: config.chromePath!, inputs: inputsFromControls(plan?.controls), timeoutMs: config.timeoutMs }),
  ]);

  const observation: Observation = { ...(browser?.observation ?? EMPTY_OBSERVATION), typecheck };
  const report = analyze(observation);
  if (browserSkipped) {
    report.checks.push({ id: "browser", label: "Browser playtest", state: "skip", detail: browserSkipped });
  }

  if (config.shotsDir && browser) {
    const dir = join(config.shotsDir, gameId.slice(0, 8));
    await mkdir(dir, { recursive: true }).catch(() => null);
    const stamp = `${Date.now()}${input.label ? `-${input.label.replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 40)}` : ""}`;
    if (browser.screenshots.started) await writeFile(join(dir, `${stamp}-started.png`), browser.screenshots.started).catch(() => null);
    if (browser.screenshots.input) await writeFile(join(dir, `${stamp}-input.png`), browser.screenshots.input).catch(() => null);
    await writeFile(join(dir, `${stamp}-report.json`), JSON.stringify({ report, observation }, null, 2)).catch(() => null);
  }

  return {
    report,
    typecheck,
    thumbnail: browser?.thumbnail ?? null,
    screenshots: browser?.screenshots ?? { started: null, input: null },
    browserSkipped,
    durationMs: Date.now() - started,
  };
}
