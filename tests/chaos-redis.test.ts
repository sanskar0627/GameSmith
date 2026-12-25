import { execFileSync } from "node:child_process";

import { Redis } from "ioredis";
import { afterAll, describe, expect, it, vi } from "vitest";

const target = vi.hoisted(() => ({ url: process.env.CHAOS_REDIS_URL, container: process.env.CHAOS_REDIS_CONTAINER }));

import { RedisBus } from "@/lib/server/agent/bus";
import type { RunEvent } from "@/lib/workspace/events";

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!target.url || !target.container)("run events across a Redis restart", () => {
  const redis = new Redis(target.url!, { maxRetriesPerRequest: null, retryStrategy: (n) => Math.min(n * 100, 1000) });
  redis.on("error", () => {});
  afterAll(() => redis.disconnect());

  it("a reader keeps going through a restart, resumes from its last id and ends on done", async () => {
    const bus = new RedisBus(redis);
    const runId = `chaos-${Date.now()}`;
    const seen: RunEvent[] = [];
    const controller = new AbortController();
    const reading = (async () => {
      for await (const { event } of bus.read(runId, null, controller.signal)) seen.push(event);
    })().catch((error: unknown) => ({ error }));

    await bus.publish(runId, { type: "text", id: "t", delta: "one" } as unknown as RunEvent);
    await delay(300);
    execFileSync("docker", ["restart", "-t", "0", target.container!]);
    let published = false;
    for (let i = 0; i < 50 && !published; i++) {
      published = await bus
        .publish(runId, { type: "text", id: "t", delta: "two" } as unknown as RunEvent)
        .then(() => true)
        .catch(() => false);
      if (!published) await delay(200);
    }
    expect(published).toBe(true);
    await bus.publish(runId, { type: "done", status: "settled" } as unknown as RunEvent);
    const result = await Promise.race([reading, delay(20_000).then(() => "timeout")]);
    controller.abort();
    expect(result).not.toBe("timeout");
    expect(result).toBeUndefined();
    expect(seen.at(-1)).toMatchObject({ type: "done" });
    expect(seen.filter((e) => (e as { delta?: string }).delta === "two")).toHaveLength(1);
  }, 40_000);

  it("a resumed reader replays exactly what came after Last-Event-ID", async () => {
    const bus = new RedisBus(redis);
    const runId = `chaos-resume-${Date.now()}`;
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await bus.publish(runId, { type: "text", id: "t", delta: String(i) } as unknown as RunEvent));
    await bus.publish(runId, { type: "done", status: "settled" } as unknown as RunEvent);
    const got: string[] = [];
    for await (const { event } of bus.read(runId, ids[2]!, AbortSignal.timeout(5000))) got.push((event as { delta?: string; type: string }).delta ?? event.type);
    expect(got).toEqual(["3", "4", "done"]);
  });
});
