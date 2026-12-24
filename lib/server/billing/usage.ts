import "server-only";

import { and, desc, eq, gte, sql } from "drizzle-orm";

import type { ProviderErrorCode } from "@/lib/ai/errors";
import { ASSET_KINDS, ASSET_SPECS } from "@/lib/assets/catalog";
import { DEFAULT_RUN_PROFILES, RUN_KINDS, type RunKind, type RunProfile, type RunProfiles } from "@/lib/ai/cost";
import { getModel, openRouterApiId, type ProviderId } from "@/lib/ai/models";
import type { TokenUsage } from "@/lib/billing/pricing";
import { db, type Executor } from "@/lib/db";
import { customModels, games, runUsage } from "@/lib/db/schema";

/**
 * Per-run usage: written when a run settles, read by Settings > Usage and by
 * the cost estimate next to the model picker.
 */

const whole = (n: number | undefined) => Math.max(0, Math.min(2_147_483_647, Math.floor(n ?? 0)));

export type RunUsageInput = {
  /** Null for assets made outside an agent run (the Assets panel). */
  runId: string | null;
  userId: string;
  gameId: string;
  provider: ProviderId;
  modelId: string;
  paidWith: "byok" | "credits";
  outcome: "settled" | "failed" | "canceled";
  usage: TokenUsage;
  /** List-price cost already computed by the caller (the same figure that was charged). */
  costMicroUsd: number;
  sparksCharged: number;
  steps?: number;
  errorCode?: ProviderErrorCode | null;
  /** Non-token usage (generated assets, lib/server/assets/billing.ts). */
  units?: number;
  unit?: string;
  runMode?: RunKind | null;
};

/**
 * Records (or adds to) a run's usage for one model. Idempotent per call site
 * only in the sense that finishRun calls it once per run; a second model used
 * in the same run (e.g. a cheaper helper model) adds its own row.
 */
export async function recordRunUsage(input: RunUsageInput, database: Executor = db()): Promise<void> {
  const u = input.usage;
  const values = {
    runId: input.runId,
    userId: input.userId,
    gameId: input.gameId,
    provider: input.provider,
    modelId: input.modelId,
    paidWith: input.paidWith,
    outcome: input.outcome,
    inputTokens: whole(u.inputTokens),
    outputTokens: whole(u.outputTokens),
    cacheReadTokens: whole(u.cacheReadTokens),
    cacheWriteTokens: whole(u.cacheWriteTokens),
    reasoningTokens: whole(u.reasoningTokens),
    steps: whole(input.steps),
    costMicroUsd: whole(input.costMicroUsd),
    reportedCostMicroUsd: u.reportedCostMicroUsd === undefined ? null : whole(u.reportedCostMicroUsd),
    sparksCharged: whole(input.sparksCharged),
    errorCode: input.errorCode ?? null,
    units: whole(input.units),
    unit: input.unit ?? null,
    runMode: input.runMode ?? null,
  };
  await database
    .insert(runUsage)
    .values(values)
    .onConflictDoUpdate({
      target: [runUsage.runId, runUsage.modelId],
      set: {
        inputTokens: sql`${runUsage.inputTokens} + excluded.input_tokens`,
        outputTokens: sql`${runUsage.outputTokens} + excluded.output_tokens`,
        cacheReadTokens: sql`${runUsage.cacheReadTokens} + excluded.cache_read_tokens`,
        cacheWriteTokens: sql`${runUsage.cacheWriteTokens} + excluded.cache_write_tokens`,
        reasoningTokens: sql`${runUsage.reasoningTokens} + excluded.reasoning_tokens`,
        steps: sql`${runUsage.steps} + excluded.steps`,
        costMicroUsd: sql`${runUsage.costMicroUsd} + excluded.cost_micro_usd`,
        reportedCostMicroUsd: sql`case when excluded.reported_cost_micro_usd is null then ${runUsage.reportedCostMicroUsd} else coalesce(${runUsage.reportedCostMicroUsd}, 0) + excluded.reported_cost_micro_usd end`,
        sparksCharged: sql`${runUsage.sparksCharged} + excluded.sparks_charged`,
        units: sql`${runUsage.units} + excluded.units`,
        outcome: sql`excluded.outcome`,
        runMode: sql`coalesce(excluded.run_mode, ${runUsage.runMode})`,
        errorCode: sql`coalesce(excluded.error_code, ${runUsage.errorCode})`,
      },
    });
}

/* --- Typical run size (for estimates) ------------------------------------ */

const MIN_SAMPLES = 20;
const PROFILE_TTL_MS = 10 * 60_000;
let profileCache: { at: number; profiles: RunProfiles } | null = null;

/**
 * Token counts of a small and a large message for each kind of run (first
 * build from a template, first build from scratch, edit), measured across
 * everyone's settled runs in the last 30 days (25th and 90th percentile).
 * Aggregates only, nothing per user. A kind falls back to its defaults until
 * it has enough runs.
 */
export async function typicalRunProfiles(database: Executor = db(), now = Date.now()): Promise<RunProfiles> {
  if (profileCache && now - profileCache.at < PROFILE_TTL_MS) return profileCache.profiles;
  const profiles: RunProfiles = { ...DEFAULT_RUN_PROFILES };
  try {
    const rows = await database
      .select({
        kind: runUsage.runMode,
        n: sql<number>`count(*)::int`,
        inLow: sql<number>`coalesce(percentile_cont(0.25) within group (order by ${runUsage.inputTokens}), 0)::float8`,
        inHigh: sql<number>`coalesce(percentile_cont(0.9) within group (order by ${runUsage.inputTokens}), 0)::float8`,
        outLow: sql<number>`coalesce(percentile_cont(0.25) within group (order by ${runUsage.outputTokens}), 0)::float8`,
        outHigh: sql<number>`coalesce(percentile_cont(0.9) within group (order by ${runUsage.outputTokens}), 0)::float8`,
        cacheShare: sql<number>`coalesce(sum(${runUsage.cacheReadTokens})::float8 / nullif(sum(${runUsage.inputTokens}), 0), 0)::float8`,
      })
      .from(runUsage)
      .where(
        and(
          eq(runUsage.outcome, "settled"),
          sql`${runUsage.inputTokens} > 0`,
          sql`${runUsage.runMode} is not null`,
          gte(runUsage.createdAt, new Date(now - 30 * 86_400_000)),
        ),
      )
      .groupBy(runUsage.runMode);
    for (const row of rows) {
      const kind = row.kind as RunKind | null;
      if (!kind || !RUN_KINDS.includes(kind) || row.n < MIN_SAMPLES) continue;
      const share = Math.min(0.95, Math.max(0, row.cacheShare));
      const tokens = (input: number, output: number) => ({
        inputTokens: Math.round(input),
        outputTokens: Math.round(output),
        cacheReadTokens: Math.round(input * share),
      });
      profiles[kind] = { low: tokens(row.inLow, row.outLow), high: tokens(row.inHigh, row.outHigh), basis: "history" } satisfies RunProfile;
    }
  } catch (error) {
    console.warn(`[usage] typical run profiles failed: ${error instanceof Error ? error.message : "unknown"}`);
  }
  profileCache = { at: now, profiles };
  return profiles;
}

export function resetRunProfileCache() {
  profileCache = null;
}

/* --- Report (Settings > Usage) ------------------------------------------- */

export type UsageTotals = {
  runs: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /** Your own keys: estimated provider bill (provider-reported where available). */
  byokCostMicroUsd: number;
  byokRuns: number;
  /** Sparks runs: sparks charged, and what that work costs at list price. */
  sparks: number;
  sparksCostMicroUsd: number;
  sparksRuns: number;
  failedRuns: number;
};

export type UsageDay = { date: string; byokCostMicroUsd: number; sparks: number; tokens: number; runs: number };

export type UsageByModel = {
  modelId: string;
  label: string;
  provider: ProviderId;
  runs: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  byokCostMicroUsd: number;
  sparks: number;
};

export type UsageByGame = {
  gameId: string | null;
  title: string;
  runs: number;
  byokCostMicroUsd: number;
  sparks: number;
};

export type UsageReport = {
  days: number;
  since: string;
  totals: UsageTotals;
  byDay: UsageDay[];
  byModel: UsageByModel[];
  byGame: UsageByGame[];
};

/** "Fal 3D models" for an asset row (`fal/<endpoint>`). */
function assetLabel(modelId: string): string | null {
  if (!modelId.startsWith("fal/")) return null;
  const endpoint = modelId.slice(4);
  const kinds = ASSET_KINDS.filter((k) => ASSET_SPECS[k].endpoint === endpoint).map((k) => ASSET_SPECS[k].label.toLowerCase());
  return kinds.length ? `Fal (${kinds.join(", ")})` : `Fal (${endpoint})`;
}

export const USAGE_RANGES = [7, 30, 90] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];

/** What the user paid their provider for this row: OpenRouter's own figure when it sent one. */
const BYOK_COST = sql<number>`case when ${runUsage.paidWith} = 'byok' then coalesce(${runUsage.reportedCostMicroUsd}, ${runUsage.costMicroUsd}) else 0 end`;

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function getUsageReport(
  userId: string,
  days: UsageRange = 30,
  database: Executor = db(),
  now = new Date(),
): Promise<UsageReport> {
  // Whole UTC days: today plus the days before it.
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));
  const scope = and(eq(runUsage.userId, userId), gte(runUsage.createdAt, start));
  const num = (expr: ReturnType<typeof sql>) => sql<number>`coalesce(${expr}, 0)::float8`;

  const [[totals], dayRows, modelRows, gameRows, custom] = await Promise.all([
    database
      .select({
        runs: sql<number>`count(distinct ${runUsage.runId})::int`,
        inputTokens: num(sql`sum(${runUsage.inputTokens})`),
        outputTokens: num(sql`sum(${runUsage.outputTokens})`),
        cacheReadTokens: num(sql`sum(${runUsage.cacheReadTokens})`),
        byokCostMicroUsd: num(sql`sum(${BYOK_COST})`),
        byokRuns: sql<number>`count(distinct ${runUsage.runId}) filter (where ${runUsage.paidWith} = 'byok')::int`,
        sparks: num(sql`sum(${runUsage.sparksCharged})`),
        sparksCostMicroUsd: num(sql`sum(${runUsage.costMicroUsd}) filter (where ${runUsage.paidWith} = 'credits')`),
        sparksRuns: sql<number>`count(distinct ${runUsage.runId}) filter (where ${runUsage.paidWith} = 'credits')::int`,
        failedRuns: sql<number>`count(distinct ${runUsage.runId}) filter (where ${runUsage.outcome} = 'failed')::int`,
      })
      .from(runUsage)
      .where(scope),
    database
      .select({
        day: sql<string>`to_char(${runUsage.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`,
        byokCostMicroUsd: num(sql`sum(${BYOK_COST})`),
        sparks: num(sql`sum(${runUsage.sparksCharged})`),
        tokens: num(sql`sum(${runUsage.inputTokens} + ${runUsage.outputTokens})`),
        runs: sql<number>`count(distinct ${runUsage.runId})::int`,
      })
      .from(runUsage)
      .where(scope)
      .groupBy(sql`1`),
    database
      .select({
        modelId: runUsage.modelId,
        provider: runUsage.provider,
        runs: sql<number>`count(distinct ${runUsage.runId})::int`,
        inputTokens: num(sql`sum(${runUsage.inputTokens})`),
        outputTokens: num(sql`sum(${runUsage.outputTokens})`),
        cacheReadTokens: num(sql`sum(${runUsage.cacheReadTokens})`),
        byokCostMicroUsd: num(sql`sum(${BYOK_COST})`),
        sparks: num(sql`sum(${runUsage.sparksCharged})`),
      })
      .from(runUsage)
      .where(scope)
      .groupBy(runUsage.modelId, runUsage.provider)
      .orderBy(desc(sql`sum(${runUsage.inputTokens} + ${runUsage.outputTokens})`))
      .limit(20),
    database
      .select({
        gameId: runUsage.gameId,
        title: games.title,
        runs: sql<number>`count(distinct ${runUsage.runId})::int`,
        byokCostMicroUsd: num(sql`sum(${BYOK_COST})`),
        sparks: num(sql`sum(${runUsage.sparksCharged})`),
      })
      .from(runUsage)
      .leftJoin(games, eq(games.id, runUsage.gameId))
      .where(scope)
      .groupBy(runUsage.gameId, games.title)
      .orderBy(desc(sql`sum(${BYOK_COST}) + sum(${runUsage.sparksCharged}) * 500`))
      .limit(10),
    database
      .select({ apiId: customModels.apiId, label: customModels.label })
      .from(customModels)
      .where(eq(customModels.userId, userId)),
  ]);

  const customLabels = new Map(custom.map((c) => [c.apiId, c.label]));
  const labelFor = (modelId: string) => {
    const spec = getModel(modelId);
    if (spec) return spec.label;
    const asset = assetLabel(modelId);
    if (asset) return asset;
    const apiId = openRouterApiId(modelId);
    return (apiId && customLabels.get(apiId)) || apiId || modelId;
  };

  const byDayMap = new Map(dayRows.map((r) => [r.day, r]));
  const byDay: UsageDay[] = [];
  for (let i = 0; i < days; i++) {
    const date = utcDay(new Date(start.getTime() + i * 86_400_000));
    const row = byDayMap.get(date);
    byDay.push({
      date,
      byokCostMicroUsd: Math.round(row?.byokCostMicroUsd ?? 0),
      sparks: Math.round(row?.sparks ?? 0),
      tokens: Math.round(row?.tokens ?? 0),
      runs: row?.runs ?? 0,
    });
  }

  const round = <T extends Record<string, unknown>>(row: T): T =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "number" ? Math.round(v) : v])) as T;

  return {
    days,
    since: start.toISOString(),
    totals: round(
      totals ?? {
        runs: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        byokCostMicroUsd: 0,
        byokRuns: 0,
        sparks: 0,
        sparksCostMicroUsd: 0,
        sparksRuns: 0,
        failedRuns: 0,
      },
    ),
    byDay,
    byModel: modelRows.map((r) => round({ ...r, label: labelFor(r.modelId) })),
    byGame: gameRows.map((r) => round({ ...r, title: r.gameId ? (r.title ?? "Deleted game") : "Deleted game" })),
  };
}
