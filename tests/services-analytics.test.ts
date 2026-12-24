import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { gameServices, playDaily, playLevelDaily, playPlayerDays, playPlayers } from "@/lib/db/schema";
import { buildContext } from "@/lib/server/agent/context";
import { emptyMemory } from "@/lib/server/agent/memory";
import { analyticsReport, playerInsights } from "@/lib/server/play/analytics";
import { ensureServices } from "@/lib/server/play/service";

import { createGame, createUser } from "./support/factories";

const NOW = new Date("2026-12-24T15:00:00Z");

let gameId: string;

beforeEach(async () => {
  await createUser("owner");
  await createUser("stranger");
  gameId = (await createGame("owner", { title: "Cave Run" })).id;
  await ensureServices(gameId);
});

async function seedPlayers(rows: { firstDay: string; days: string[] }[]) {
  for (const [i, row] of rows.entries()) {
    const [player] = await db()
      .insert(playPlayers)
      .values({ gameId, deviceHash: `h${i}`, firstDay: row.firstDay })
      .returning({ id: playPlayers.id });
    for (const day of new Set([row.firstDay, ...row.days])) await db().insert(playPlayerDays).values({ gameId, day, playerId: player!.id });
  }
}

describe("analytics report", () => {
  it("computes plays, unique players, session length and day-1 and day-7 retention", async () => {
    await seedPlayers([
      { firstDay: "2026-12-10", days: ["2026-12-11", "2026-12-17"] },
      { firstDay: "2026-12-10", days: ["2026-12-11"] },
      { firstDay: "2026-12-10", days: [] },
      { firstDay: "2026-12-20", days: ["2026-12-21"] },
      { firstDay: "2026-12-24", days: [] },
    ]);
    await db().insert(playDaily).values([
      { gameId, day: "2026-12-10", sessions: 4, endedSessions: 4, sessionMs: 4 * 120_000, newPlayers: 3 },
      { gameId, day: "2026-12-24", sessions: 2, endedSessions: 1, sessionMs: 60_000, newPlayers: 1 },
    ]);
    await db().insert(playLevelDaily).values([
      { gameId, day: "2026-12-10", level: "1", starts: 10, completes: 8, fails: 2, quits: 1 },
      { gameId, day: "2026-12-11", level: "1", starts: 5, completes: 5, fails: 0, quits: 0 },
      { gameId, day: "2026-12-11", level: "2", starts: 12, completes: 3, fails: 9, quits: 7 },
      { gameId, day: "2026-12-11", level: "10", starts: 2, completes: 2, fails: 0, quits: 0 },
    ]);

    const report = await analyticsReport("owner", gameId, 30, db(), NOW);
    expect(report.from).toBe("2026-11-25");
    expect(report.to).toBe("2026-12-24");
    expect(report.byDay).toHaveLength(30);
    expect(report.byDay.find((d) => d.date === "2026-12-11")).toEqual({ date: "2026-12-11", plays: 0, players: 2, newPlayers: 0 });
    expect(report.totals).toMatchObject({ plays: 6, newPlayers: 4, players: 5, avgSessionMs: 108_000 });
    expect(report.totals.d1Cohort).toBe(4);
    expect(report.totals.d1).toBeCloseTo(3 / 4);
    expect(report.totals.d7Cohort).toBe(3);
    expect(report.totals.d7).toBeCloseTo(1 / 3);
    expect(report.levels.map((l) => [l.level, l.starts, l.quits])).toEqual([["1", 15, 1], ["2", 12, 7], ["10", 2, 0]]);
    expect(report.published).toBe(false);
    expect(report.boards[0]).toMatchObject({ id: "main", top: [] });
  });

  it("is owner only", async () => {
    await expect(analyticsReport("stranger", gameId, 7, db(), NOW)).rejects.toThrow();
  });

  it("feeds a compact summary into Smith's context", async () => {
    await seedPlayers(Array.from({ length: 8 }, (_, i) => ({ firstDay: "2026-12-20", days: i < 3 ? ["2026-12-21"] : [] })));
    await db().insert(playDaily).values({ gameId, day: "2026-12-20", sessions: 20, endedSessions: 20, sessionMs: 20 * 190_000, newPlayers: 8 });
    await db().insert(playLevelDaily).values([
      { gameId, day: "2026-12-20", level: "1", starts: 20, completes: 15, fails: 5, quits: 2 },
      { gameId, day: "2026-12-20", level: "2", starts: 15, completes: 4, fails: 11, quits: 9 },
    ]);
    const insights = await playerInsights(gameId, db(), NOW);
    expect(insights).toContain("20 plays by 8 players, average session 3m 10s, 38% came back the next day");
    expect(insights).toContain("Level 2: 60% of the players who started it quit there (73% fail rate)");
    const context = buildContext({ title: "Cave Run", pitch: "", memory: emptyMemory(), version: 2, players: insights });
    expect(context).toContain("## How players play it");
    expect(context).toContain("Level 2: 60%");
    expect(buildContext({ title: "Cave Run", pitch: "", memory: emptyMemory(), version: 2, players: null })).not.toContain("How players play it");
  });

  it("stays quiet without enough plays", async () => {
    await db().insert(playDaily).values({ gameId, day: "2026-12-24", sessions: 2, newPlayers: 2 });
    expect(await playerInsights(gameId, db(), NOW)).toBeNull();
  });
});

type PlanNode = { "Node Type": string; "Relation Name"?: string; "Index Name"?: string; Plans?: PlanNode[] };

function nodes(plan: PlanNode): PlanNode[] {
  return [plan, ...(plan.Plans ?? []).flatMap(nodes)];
}

async function explain(query: ReturnType<typeof sql>) {
  const rows = await db().execute<{ "QUERY PLAN": [{ Plan: PlanNode; "Execution Time": number }] }>(sql`explain (analyze, format json) ${query}`);
  const [result] = rows[0]!["QUERY PLAN"];
  return { all: nodes(result.Plan), ms: result["Execution Time"] };
}

describe("aggregation queries on seeded data", () => {
  it("use the indexes, not sequential scans", async () => {
    const noise = (await createGame("owner", { title: "Noise" })).id;
    await db().insert(gameServices).values({ gameId: noise, publicKey: "pk_noise" }).onConflictDoNothing();
    for (const target of [noise, gameId]) {
      const size = target === noise ? 20_000 : 2_000;
      await db().execute(sql`
        insert into play_players (game_id, device_hash, first_day)
        select ${target}, md5(${target} || g::text), date '2026-11-01' + (g % 50)
        from generate_series(1, ${size}) g`);
      await db().execute(sql`
        insert into play_player_days (game_id, day, player_id)
        select p.game_id, p.first_day + d, p.id from play_players p, generate_series(0, 6) d
        where p.game_id = ${target} and (hashtext(p.id::text) + d) % 3 = 0
        on conflict do nothing`);
      await db().execute(sql`
        insert into play_best (game_id, board, period, player_id, score, rank_key, achieved_at)
        select p.game_id, 'main', 'all', p.id, (hashtext(p.id::text) % 100000)::float8, (hashtext(p.id::text) % 100000)::float8, now()
        from play_players p where p.game_id = ${target}`);
      await db().execute(sql`
        insert into play_daily (game_id, day, sessions, ended_sessions, session_ms, new_players)
        select ${target}, day::date, 100, 90, 90 * 150000, 20 from generate_series(${target === noise ? "2019-01-01" : "2026-09-01"}::date, date '2026-12-24', interval '1 day') day`);
      await db().execute(sql`
        insert into play_level_daily (game_id, day, level, starts, completes, fails, quits)
        select ${target}, day::date, l::text, 50, 30, 20, 5
        from generate_series(${target === noise ? "2019-01-01" : "2026-09-01"}::date, date '2026-12-24', interval '1 day') day, generate_series(1, 20) l`);
    }
    await db().execute(sql`analyze play_players, play_player_days, play_best, play_daily, play_level_daily`);

    const seqScans = (all: PlanNode[], tables: string[]) =>
      all.filter((n) => n["Node Type"] === "Seq Scan" && tables.includes(n["Relation Name"] ?? "")).map((n) => n["Relation Name"]);
    const timings: Record<string, number> = {};

    const top = await explain(sql`
      select b.player_id, p.display_name, b.score from play_best b join play_players p on p.id = b.player_id
      where b.game_id = ${gameId} and b.board = 'main' and b.period = 'all'
      order by b.rank_key desc, b.achieved_at asc limit 10`);
    expect(top.all.some((n) => n["Index Name"] === "play_best_rank_idx")).toBe(true);
    expect(top.all.some((n) => n["Node Type"] === "Sort")).toBe(false);
    timings.leaderboard = top.ms;

    const rank = await explain(sql`
      select count(*) from play_best where game_id = ${gameId} and board = 'main' and period = 'all'
      and (rank_key > 50000 or (rank_key = 50000 and achieved_at < now()))`);
    expect(seqScans(rank.all, ["play_best"])).toEqual([]);
    timings.rank = rank.ms;

    const retention = await explain(sql`
      select count(*) filter (where exists (select 1 from play_player_days r where r.game_id = p.game_id and r.day = p.first_day + 1 and r.player_id = p.id))
      from play_players p where p.game_id = ${gameId} and p.first_day between '2026-11-25' and '2026-12-24'`);
    expect(seqScans(retention.all, ["play_players", "play_player_days"])).toEqual([]);
    timings.retention = retention.ms;

    const unique = await explain(sql`
      select count(distinct player_id) from play_player_days where game_id = ${gameId} and day between '2026-11-25' and '2026-12-24'`);
    expect(seqScans(unique.all, ["play_player_days"])).toEqual([]);
    timings.uniquePlayers = unique.ms;

    const daily = await explain(sql`
      select sum(sessions) from play_daily where game_id = ${gameId} and day between '2026-11-25' and '2026-12-24'`);
    expect(seqScans(daily.all, ["play_daily"])).toEqual([]);
    timings.daily = daily.ms;

    const funnel = await explain(sql`
      select level, sum(starts) from play_level_daily where game_id = ${gameId} and day between '2026-11-25' and '2026-12-24' group by level`);
    expect(seqScans(funnel.all, ["play_level_daily"])).toEqual([]);
    timings.funnel = funnel.ms;

    const started = performance.now();
    const report = await analyticsReport("owner", gameId, 90, db(), NOW);
    timings.fullReport = performance.now() - started;
    expect(report.totals.players).toBeGreaterThan(0);
    expect(report.levels).toHaveLength(20);
    console.log(`[services-analytics] EXPLAIN ANALYZE ms ${JSON.stringify(Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, Math.round(v * 100) / 100])))}`);
    for (const ms of Object.values(timings)) expect(ms).toBeLessThan(500);
  }, 60_000);
});
