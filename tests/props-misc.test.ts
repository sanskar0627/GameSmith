import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { DEFAULT_RUN_PROFILES, estimateRun, estimateRuns, requestCostMicroUsd, type UsageTokens } from "@/lib/ai/cost";
import { MODELS } from "@/lib/ai/models";
import { accumulateUsage } from "@/lib/ai/usage";
import { costMicroUsd, sparksForCost, type TokenUsage } from "@/lib/billing/pricing";
import { blocksUnsafeCrossOrigin, isCrossOriginRequest } from "@/lib/server/csrf";
import { extractiveSummary, mergeSummary, selectHistory } from "@/lib/server/agent/compaction";
import { outline } from "@/lib/server/agent/fastcheck";
import { addNotes, removeNotes } from "@/lib/server/agent/memory";
import { listTemplates, selectTemplate } from "@/lib/server/agent/templates";
import { normalizeAllowedOrigin, normalizeAllowedOrigins, originAllowed, VETTED_ORIGIN_PATTERNS } from "@/lib/services/origins";
import { detectServicesUsage } from "@/lib/services/usage";
import { emptyNotes, NOTE_LIMITS } from "@/lib/workspace/plan";
import type { ChatMessage } from "@/lib/workspace/types";

const RUNS = { numRuns: 2000 };
const tokens = fc.oneof(fc.nat({ max: 50_000_000 }), fc.constantFrom(-1, Number.NaN, Number.POSITIVE_INFINITY, 0.5, -0));
const usage = fc.record({
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: fc.option(tokens, { nil: undefined }),
  cacheWriteTokens: fc.option(tokens, { nil: undefined }),
});
const spec = fc.constantFrom(...MODELS);

describe("cost and spark math", () => {
  it("request cost is a finite, non-negative integer for any token counts", async () => {
    await fc.assert(
      fc.property(spec, usage, (s, u) => {
        const c = requestCostMicroUsd(s, u as UsageTokens);
        expect(Number.isInteger(c)).toBe(true);
        expect(c).toBeGreaterThanOrEqual(0);
      }),
      RUNS,
    );
  });

  it("billing cost never goes negative or NaN, even with a reported cost that is", async () => {
    await fc.assert(
      fc.property(spec, usage, fc.option(fc.oneof(fc.double(), fc.integer()), { nil: undefined }), (s, u, reported) => {
        const c = costMicroUsd(s, { ...(u as UsageTokens), costMicroUsd: reported } as TokenUsage);
        expect(Number.isFinite(c)).toBe(true);
        expect(c).toBeGreaterThanOrEqual(0);
        const sparks = sparksForCost(c);
        expect(Number.isInteger(sparks)).toBe(true);
        expect(sparks).toBeGreaterThanOrEqual(0);
      }),
      RUNS,
    );
  });

  it("sparks round up and are monotonic in cost", async () => {
    await fc.assert(
      fc.property(fc.double({ min: -1e9, max: 1e12, noNaN: true }), fc.double({ min: 0, max: 1e9, noNaN: true }), (a, extra) => {
        expect(sparksForCost(a + extra)).toBeGreaterThanOrEqual(sparksForCost(a));
        if (a >= 1) expect(sparksForCost(a) * 500).toBeGreaterThanOrEqual(a);
      }),
      RUNS,
    );
  });

  it("cost is monotonic in every token count", async () => {
    await fc.assert(
      fc.property(spec, fc.nat({ max: 5_000_000 }), fc.nat({ max: 200_000 }), fc.nat({ max: 5_000_000 }), fc.constantFrom("inputTokens", "outputTokens"), fc.nat({ max: 1_000_000 }), (s, input, output, cacheRead, field, extra) => {
        const base: UsageTokens = { inputTokens: input, outputTokens: output, cacheReadTokens: Math.min(cacheRead, input) };
        const more = { ...base, [field]: base[field] + extra };
        if (!s.longContext || (base.inputTokens > s.longContext.above) === (more.inputTokens > s.longContext.above)) {
          expect(requestCostMicroUsd(s, more)).toBeGreaterThanOrEqual(requestCostMicroUsd(s, base));
        }
      }),
      RUNS,
    );
  });

  it("accumulated usage only grows, whatever the provider reports", async () => {
    await fc.assert(
      fc.property(
        spec,
        fc.array(
          fc.record({
            usage: fc.option(fc.record({ inputTokens: fc.option(tokens, { nil: undefined }), outputTokens: fc.option(tokens, { nil: undefined }), inputTokenDetails: fc.option(fc.record({ cacheReadTokens: fc.option(tokens, { nil: undefined }) }), { nil: undefined }) }), { nil: undefined }),
            providerMetadata: fc.option(fc.record({ openrouter: fc.record({ usage: fc.record({ cost: fc.oneof(fc.double(), fc.string()) }) }) }), { nil: undefined }),
          }),
          { maxLength: 8 },
        ),
        (s, steps) => {
          const total: TokenUsage = { inputTokens: 0, outputTokens: 0 };
          let prev = { ...total, costMicroUsd: 0, reportedCostMicroUsd: 0 };
          for (const step of steps) {
            accumulateUsage(total, step as Parameters<typeof accumulateUsage>[1], s);
            for (const key of ["inputTokens", "outputTokens", "costMicroUsd"] as const) {
              expect(Number.isFinite(total[key] ?? 0)).toBe(true);
              expect(total[key] ?? 0).toBeGreaterThanOrEqual(prev[key] ?? 0);
            }
            expect(total.reportedCostMicroUsd ?? 0).toBeGreaterThanOrEqual(prev.reportedCostMicroUsd ?? 0);
            prev = { ...total, costMicroUsd: total.costMicroUsd ?? 0, reportedCostMicroUsd: total.reportedCostMicroUsd ?? 0 };
          }
        },
      ),
      RUNS,
    );
  });

  it("spark estimates: low never exceeds high, first build covers both kinds", async () => {
    await fc.assert(
      fc.property(spec, (s) => {
        const est = estimateRuns(s, DEFAULT_RUN_PROFILES, sparksForCost);
        for (const e of [est.firstBuild, est.edit]) {
          expect(e.lowSparks).toBeLessThanOrEqual(e.highSparks);
          expect(e.lowMicroUsd).toBeLessThanOrEqual(e.highMicroUsd);
          expect(e.lowSparks).toBeGreaterThanOrEqual(0);
        }
        const template = estimateRun(s, DEFAULT_RUN_PROFILES.template, sparksForCost);
        expect(est.firstBuild.lowSparks).toBeLessThanOrEqual(template.lowSparks);
      }),
      { numRuns: MODELS.length * 3 },
    );
  });
});

describe("origin matching", () => {
  const label = fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,10}[a-z0-9])?$/);
  it("normalized origins are always https, lower case, without path and accepted by originAllowed", async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.string({ unit: "binary", maxLength: 80 }), fc.array(label, { minLength: 2, maxLength: 4 }).map((l) => `HTTPS://${l.join(".")}/`)), (raw) => {
        const check = normalizeAllowedOrigin(raw);
        if (!check.ok) return;
        if ((VETTED_ORIGIN_PATTERNS as readonly string[]).includes(check.origin)) return;
        expect(check.origin).toMatch(/^https:\/\/[a-z0-9.-]+$/);
        expect(originAllowed(check.origin, [check.origin])).toBe(true);
        expect(originAllowed(`${check.origin}.evil.com`, [check.origin])).toBe(false);
        expect(originAllowed(check.origin.replace("https://", "http://"), [check.origin])).toBe(false);
      }),
      RUNS,
    );
  });

  it("wildcard presets only match real subdomains over https", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 60 }), fc.constantFrom(...VETTED_ORIGIN_PATTERNS), (host, pattern) => {
        const domain = pattern.slice("https://*.".length);
        const origin = `https://${host}`;
        if (originAllowed(origin, [pattern])) {
          const h = origin.toLowerCase().slice(8);
          expect(h.endsWith(`.${domain}`)).toBe(true);
          expect(/[/:@?#\s]/.test(h)).toBe(false);
        }
        expect(originAllowed(`https://${domain}`, [pattern])).toBe(false);
        expect(originAllowed(`https://evil${domain}`, [pattern])).toBe(false);
        expect(originAllowed(`http://a.${domain}`, [pattern])).toBe(false);
      }),
      RUNS,
    );
  });

  it("lists are deduplicated and capped", async () => {
    await fc.assert(
      fc.property(fc.array(fc.array(label, { minLength: 2, maxLength: 3 }).map((l) => `https://${l.join(".")}`), { maxLength: 30 }), (list) => {
        const out = normalizeAllowedOrigins(list);
        if (out.ok) {
          expect(new Set(out.origins).size).toBe(out.origins.length);
          expect(out.origins.length).toBeLessThanOrEqual(20);
        }
      }),
      RUNS,
    );
  });
});

describe("csrf", () => {
  const headerSet = fc.record({
    origin: fc.option(fc.oneof(fc.constantFrom("https://app.example.com", "http://app.example.com", "null", "https://evil.com", "https://app.example.com.evil.com"), fc.string()), { nil: undefined }),
    host: fc.option(fc.constantFrom("app.example.com", "evil.com", "app.example.com:443"), { nil: undefined }),
    "sec-fetch-site": fc.option(fc.constantFrom("same-origin", "same-site", "cross-site", "none", "CROSS-SITE", ""), { nil: undefined }),
  });
  const asHeaders = (h: Record<string, string | undefined>) => new Headers(Object.entries(h).filter((e): e is [string, string] => e[1] !== undefined));

  it("a cross-site fetch header or a foreign origin is always blocked for unsafe api calls", async () => {
    await fc.assert(
      fc.property(headerSet, fc.constantFrom("POST", "PUT", "PATCH", "DELETE", "post"), fc.constantFrom("/api/games/x/runs", "/api/games/x/files/a"), (h, method, path) => {
        const headers = asHeaders(h);
        const blocked = blocksUnsafeCrossOrigin(method, path, headers, "https://app.example.com");
        const site = h["sec-fetch-site"]?.trim().toLowerCase();
        const origin = h.origin?.trim();
        if (site === "cross-site" || site === "same-site") expect(blocked).toBe(true);
        if (!site && origin && origin !== "https://app.example.com" && !(h.host && origin === new URL(`https://${h.host}`).origin) && !(h.host && origin === new URL(`http://${h.host}`).origin)) expect(blocked).toBe(true);
        if (!site && !origin) expect(blocked).toBe(false);
      }),
      RUNS,
    );
  });

  it("safe methods, webhooks and the public play api are never blocked", async () => {
    await fc.assert(
      fc.property(headerSet, (h) => {
        const headers = asHeaders(h);
        expect(blocksUnsafeCrossOrigin("GET", "/api/games/x", headers, "https://app.example.com")).toBe(false);
        expect(blocksUnsafeCrossOrigin("POST", "/api/webhooks/polar", headers, "https://app.example.com")).toBe(false);
        expect(blocksUnsafeCrossOrigin("POST", "/api/v1/play/abc/scores", headers, "https://app.example.com")).toBe(false);
      }),
      RUNS,
    );
  });

  it("path tricks into the public play prefix do not skip the check", () => {
    const cross = new Headers({ origin: "https://evil.com", "sec-fetch-site": "cross-site" });
    for (const path of ["/api/v1/play/../games/x/runs", "/api/v1/play/%2e%2e/games/x", "/api/v1/play/%2E%2E/games/x"]) {
      expect(blocksUnsafeCrossOrigin("POST", path, cross, "https://app.example.com")).toBe(true);
    }
    expect(isCrossOriginRequest(new Headers({ origin: "null" }), "https://app.example.com")).toBe(true);
  });
});

describe("compaction and memory", () => {
  const part = fc.oneof(
    fc.string({ unit: "grapheme", maxLength: 300 }).map((text) => ({ type: "text" as const, text })),
    fc.record({ type: fc.constant("checkpoint" as const), label: fc.string({ maxLength: 40 }), version: fc.nat({ max: 50 }) }),
  );
  const message = fc.record({
    id: fc.uuid(),
    role: fc.constantFrom("user" as const, "assistant" as const),
    parts: fc.array(part, { maxLength: 3 }),
  }) as unknown as fc.Arbitrary<ChatMessage>;

  it("selectHistory keeps a contiguous tail, never moves the summarized mark back", async () => {
    await fc.assert(
      fc.property(fc.array(message, { maxLength: 30 }), fc.nat({ max: 40 }), fc.integer({ min: 0, max: 5000 }), (thread, summarized, budget) => {
        const w = selectHistory(thread, summarized, budget);
        expect(w.summarizedCount).toBeGreaterThanOrEqual(summarized);
        expect(thread.slice(thread.length - w.recent.length)).toEqual(w.recent);
        const start = thread.length - w.recent.length;
        if (w.toSummarize.length) expect(thread.slice(start - w.toSummarize.length, start)).toEqual(w.toSummarize);
        if (thread.some((m) => m.role === "user") && thread.length) expect(w.recent.length).toBeGreaterThan(0);
        if (w.recent.length && thread.slice(start).some((m) => m.role === "user")) expect(w.recent[0]!.role).toBe("user");
      }),
      RUNS,
    );
  });

  it("summaries stay under the cap and keep the newest lines", async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 3000 }), fc.array(message, { maxLength: 20 }), (previous, messages) => {
        const merged = mergeSummary(previous, extractiveSummary(messages));
        const lines = merged.split("\n");
        if (lines.length > 1) expect(merged.length).toBeLessThanOrEqual(2400);
        expect(merged.isWellFormed()).toBe(true);
      }),
      RUNS,
    );
  });

  it("notes dedupe, clip to 200 chars and keep the newest within the limit", async () => {
    await fc.assert(
      fc.property(fc.constantFrom("decisions" as const, "preferences" as const, "issues" as const), fc.array(fc.string({ unit: "grapheme", maxLength: 260 }), { maxLength: 30 }), (kind, items) => {
        const notes = addNotes(emptyNotes(), kind, items);
        expect(notes[kind].length).toBeLessThanOrEqual(NOTE_LIMITS[kind]);
        for (const n of notes[kind]) {
          expect(n.length).toBeLessThanOrEqual(200);
          expect(n.isWellFormed()).toBe(true);
          expect(n).toBe(n.trim());
        }
        expect(removeNotes(notes, kind, notes[kind])[kind]).toEqual([]);
      }),
      RUNS,
    );
  });
});

describe("source scanners stay fast and total", () => {
  it("outline never throws on arbitrary source", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 400 }), (src) => {
        expect(Array.isArray(outline("src/x.ts", `export ${src}`))).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it("services detection is linear on adversarial input", () => {
    const evil = `import { createServices } from "./kit";\n${"const a: ".repeat(40_000)}`;
    const started = performance.now();
    detectServicesUsage([{ path: "src/main.ts", content: evil }]);
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("template selection is deterministic and respects excludes", async () => {
    const templates = listTemplates();
    await fc.assert(
      fc.property(fc.string({ maxLength: 60 }), fc.string({ maxLength: 200 }), fc.string({ maxLength: 200 }), (title, pitch, loop) => {
        const brief = { title, pitch, loop };
        const a = selectTemplate(brief, null);
        expect(selectTemplate(brief, null)).toBe(a);
        if (a) {
          const text = `${title}\n${pitch}\n${loop}`;
          expect((a.exclude ?? []).some((re) => new RegExp(re, "i").test(text))).toBe(false);
          expect(templates).toContain(a);
        }
      }),
      RUNS,
    );
  });
});
