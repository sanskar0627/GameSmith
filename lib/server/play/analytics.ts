import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { gameServices } from "@/lib/db/schema";
import { requireGameAccessFor } from "@/lib/server/games/access";

import { publicConfig, leaderboard, ensureServices, type LeaderboardEntry } from "./service";
import { utcDay } from "./secrets";

export const ANALYTICS_RANGES = [7, 30, 90] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export type LevelRow = { level: string; starts: number; completes: number; fails: number; quits: number };

export type AnalyticsReport = {
  gameId: string;
  title: string;
  days: AnalyticsRange;
  from: string;
  to: string;
  published: boolean;
  publicKey: string;
  totals: {
    plays: number;
    players: number;
    newPlayers: number;
    avgSessionMs: number | null;
    d1: number | null;
    d7: number | null;
    d1Cohort: number;
    d7Cohort: number;
  };
  byDay: { date: string; plays: number; players: number; newPlayers: number }[];
  levels: LevelRow[];
  events: { name: string; count: number; average: number | null }[];
  boards: { id: string; title: string; order: "asc" | "desc"; unit: string; top: LeaderboardEntry[] }[];
};

const addDays = (day: string, n: number) => utcDay(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000);

function levelOrder(a: string, b: string) {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a.localeCompare(b, "en", { numeric: true });
}

export async function dailySeries(gameId: string, from: string, to: string, database: Executor = db()) {
  const rows = await database.execute<{ date: string; plays: number; players: number; new_players: number }>(sql`
    select to_char(d.day, 'YYYY-MM-DD') as date,
           coalesce(pd.sessions, 0)::int as plays,
           coalesce(pd.new_players, 0)::int as new_players,
           (select count(*) from play_player_days ppd where ppd.game_id = ${gameId} and ppd.day = d.day)::int as players
    from generate_series(${from}::date, ${to}::date, interval '1 day') as d(day)
    left join play_daily pd on pd.game_id = ${gameId} and pd.day = d.day
    order by d.day`);
  return rows.map((r) => ({ date: r.date, plays: r.plays, players: r.players, newPlayers: r.new_players }));
}

export async function rangeTotals(gameId: string, from: string, to: string, today: string, database: Executor = db()) {
  const [daily] = await database.execute<{ plays: number; new_players: number; ended: number; session_ms: number }>(sql`
    select coalesce(sum(sessions), 0)::int as plays, coalesce(sum(new_players), 0)::int as new_players,
           coalesce(sum(ended_sessions), 0)::int as ended, coalesce(sum(session_ms), 0)::float8 as session_ms
    from play_daily where game_id = ${gameId} and day between ${from}::date and ${to}::date`);
  const [unique] = await database.execute<{ players: number }>(sql`
    select count(distinct player_id)::int as players from play_player_days
    where game_id = ${gameId} and day between ${from}::date and ${to}::date`);
  const [retention] = await database.execute<{ d1_cohort: number; d1: number; d7_cohort: number; d7: number }>(sql`
    select count(*) filter (where p.first_day <= ${addDays(today, -1)}::date)::int as d1_cohort,
           count(*) filter (where p.first_day <= ${addDays(today, -1)}::date and exists (
             select 1 from play_player_days r where r.game_id = p.game_id and r.day = p.first_day + 1 and r.player_id = p.id))::int as d1,
           count(*) filter (where p.first_day <= ${addDays(today, -7)}::date)::int as d7_cohort,
           count(*) filter (where p.first_day <= ${addDays(today, -7)}::date and exists (
             select 1 from play_player_days r where r.game_id = p.game_id and r.day = p.first_day + 7 and r.player_id = p.id))::int as d7
    from play_players p
    where p.game_id = ${gameId} and p.first_day between ${from}::date and ${to}::date`);
  const ended = daily?.ended ?? 0;
  return {
    plays: daily?.plays ?? 0,
    newPlayers: daily?.new_players ?? 0,
    players: unique?.players ?? 0,
    avgSessionMs: ended > 0 ? Math.round((daily?.session_ms ?? 0) / ended) : null,
    d1Cohort: retention?.d1_cohort ?? 0,
    d7Cohort: retention?.d7_cohort ?? 0,
    d1: retention && retention.d1_cohort > 0 ? retention.d1 / retention.d1_cohort : null,
    d7: retention && retention.d7_cohort > 0 ? retention.d7 / retention.d7_cohort : null,
  };
}

export async function levelFunnel(gameId: string, from: string, to: string, database: Executor = db()): Promise<LevelRow[]> {
  const rows = await database.execute<LevelRow>(sql`
    select level, sum(starts)::int as starts, sum(completes)::int as completes, sum(fails)::int as fails, sum(quits)::int as quits
    from play_level_daily where game_id = ${gameId} and day between ${from}::date and ${to}::date
    group by level`);
  return [...rows].sort((a, b) => levelOrder(a.level, b.level)).slice(0, 100);
}

export async function customEvents(gameId: string, from: string, to: string, database: Executor = db()) {
  const rows = await database.execute<{ name: string; count: number; value_sum: number }>(sql`
    select name, sum(count)::int as count, sum(value_sum)::float8 as value_sum
    from play_event_daily where game_id = ${gameId} and day between ${from}::date and ${to}::date
    group by name order by count desc limit 20`);
  return rows.map((r) => ({ name: r.name, count: r.count, average: r.count > 0 && r.value_sum !== 0 ? r.value_sum / r.count : null }));
}

export async function analyticsReport(userId: string, gameId: string, days: AnalyticsRange, database: Executor = db(), now = new Date()): Promise<AnalyticsReport> {
  const game = await requireGameAccessFor(gameId, userId, "write", database);
  const { publicKey, config } = await ensureServices(game.id, database);
  const to = utcDay(now);
  const from = addDays(to, -(days - 1));
  const [totals, byDay, levels, events] = [
    await rangeTotals(game.id, from, to, to, database),
    await dailySeries(game.id, from, to, database),
    await levelFunnel(game.id, from, to, database),
    await customEvents(game.id, from, to, database),
  ];
  const published = Boolean(game.publishedBuildId);
  const boards = [];
  for (const board of publicConfig(config).boards.slice(0, 4)) {
    const top = published
      ? (await leaderboard(game.id, { key: publicKey, board: board.id, window: "all", limit: 5 }, database, now)).entries
      : [];
    boards.push({ ...board, top });
  }
  return { gameId: game.id, title: game.title, days, from, to, published, publicKey, totals, byDay, levels, events, boards };
}

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

export async function playerInsights(gameId: string, database: Executor = db(), now = new Date()): Promise<string | null> {
  const [services] = await database.select({ gameId: gameServices.gameId }).from(gameServices).where(and(eq(gameServices.gameId, gameId))).limit(1);
  if (!services) return null;
  const to = utcDay(now);
  const from = addDays(to, -6);
  const totals = await rangeTotals(gameId, from, to, to, database);
  if (totals.plays < 5) return null;
  const lines = [
    `Last 7 days on the published game: ${totals.plays} plays by ${totals.players} players${totals.avgSessionMs !== null ? `, average session ${formatDuration(totals.avgSessionMs)}` : ""}${totals.d1 !== null && totals.d1Cohort >= 5 ? `, ${pct(totals.d1)} came back the next day` : ""}.`,
  ];
  const levels = (await levelFunnel(gameId, from, to, database)).filter((l) => l.starts >= 5);
  const quitter = [...levels].sort((a, b) => b.quits / b.starts - a.quits / a.starts)[0];
  if (quitter && quitter.quits / quitter.starts >= 0.2) {
    lines.push(`Level ${quitter.level}: ${pct(quitter.quits / quitter.starts)} of the players who started it quit there (${pct(quitter.fails / quitter.starts)} fail rate).`);
  }
  const hardest = [...levels].sort((a, b) => a.completes / a.starts - b.completes / b.starts)[0];
  if (hardest && hardest !== quitter && hardest.completes / hardest.starts < 0.5) {
    lines.push(`Level ${hardest.level} is the hardest: only ${pct(hardest.completes / hardest.starts)} of attempts complete it.`);
  }
  if (levels.length >= 2) {
    const first = levels[0]!;
    const last = levels[levels.length - 1]!;
    if (first.starts > 0) lines.push(`Funnel: ${first.starts} starts on level ${first.level}, ${last.starts} reach level ${last.level}.`);
  }
  const events = await customEvents(gameId, from, to, database);
  if (events.length) lines.push(`Top custom events: ${events.slice(0, 3).map((e) => `${e.name} ${e.count}`).join(", ")}.`);
  return lines.join("\n");
}
