/**
 * Turns two token-benchmark recordings (tests/agent-token-bench.test.ts run
 * against the old and the new runner) into numbers: input tokens per turn,
 * totals, and the effective (cache-priced) input under Anthropic prompt
 * caching rules (reads 0.1x, writes 1.25x, 1024-token minimum, prefixes
 * must match byte for byte up to a breakpoint).
 *
 *   npx tsx scripts/brain/bench-report.mts /tmp/old.json /tmp/new.json
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

type Call = { turn: number; step: number; prompt: { role: string; content: unknown; providerOptions?: unknown }[]; tools: unknown };

const tokens = (s: string) => Math.ceil(s.length / 3.6);
const strip = (m: { role: string; content: unknown }) => JSON.stringify({ role: m.role, content: m.content });
const isBreakpoint = (m: { providerOptions?: unknown }) => JSON.stringify(m.providerOptions ?? {}).includes("ephemeral");

type Row = { calls: number; input: number; effectiveWarm: number; effectiveCold: number; read: number; write: number };

function analyze(file: string, label: string) {
  const data = JSON.parse(readFileSync(file, "utf8")) as { calls: Call[] };
  const perTurn = new Map<number, Row>();
  const warm = new Set<string>();
  let cold = new Set<string>();
  let lastTurn = -1;
  let max = 0;
  const total: Row = { calls: 0, input: 0, effectiveWarm: 0, effectiveCold: 0, read: 0, write: 0 };
  for (const c of data.calls) {
    if (c.turn !== lastTurn) {
      cold = new Set();
      lastTurn = c.turn;
    }
    const elements = [JSON.stringify(c.tools ?? []), ...c.prompt.map(strip)];
    const sizes = elements.map(tokens);
    const input = sizes.reduce((a, b) => a + b, 0);
    max = Math.max(max, input);
    // Breakpoints: index into elements (tools = 0, prompt[i] = i + 1).
    const marks = c.prompt.map((m, i) => (isBreakpoint(m) ? i + 1 : -1)).filter((i) => i >= 0);
    const price = (cache: Set<string>) => {
      // Anthropic checks for hits at earlier block boundaries (up to 20 back) before each breakpoint,
      // and writes at the breakpoints. Messages stand in for blocks here (conservative).
      let read = 0;
      let cum = 0;
      const boundaries: { hash: string; upTo: number; index: number }[] = [];
      const h = createHash("sha256");
      for (let i = 0; i < elements.length; i++) {
        h.update(elements[i]!);
        cum += sizes[i]!;
        boundaries.push({ hash: h.copy().digest("hex"), upTo: cum, index: i });
      }
      for (const mark of marks) {
        for (const b of boundaries) if (b.index <= mark && b.index >= mark - 20 && cache.has(b.hash)) read = Math.max(read, b.upTo);
      }
      const prefixes = boundaries.filter((b) => marks.includes(b.index));
      const lastMark = prefixes.at(-1)?.upTo ?? 0;
      const write = lastMark > read && lastMark >= 1024 ? lastMark - read : 0;
      for (const p of prefixes) if (p.upTo >= 1024) cache.add(p.hash);
      return { read, write, effective: input - read - write + read * 0.1 + write * 1.25 };
    };
    const w = price(warm);
    const k = price(cold);
    const row = perTurn.get(c.turn) ?? { calls: 0, input: 0, effectiveWarm: 0, effectiveCold: 0, read: 0, write: 0 };
    for (const r of [row, total]) {
      r.calls++;
      r.input += input;
      r.effectiveWarm += w.effective;
      r.effectiveCold += k.effective;
      r.read += w.read;
      r.write += w.write;
    }
    perTurn.set(c.turn, row);
  }
  return { label, perTurn, total, max, firstCall: tokens(JSON.stringify(data.calls[0]!.tools ?? [])) + data.calls[0]!.prompt.map(strip).map(tokens).reduce((a, b) => a + b, 0) };
}

const [oldFile, newFile] = process.argv.slice(2);
const a = analyze(oldFile!, "before");
const b = analyze(newFile!, "after");
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
console.log("turn | calls before/after | input tokens before | after (raw) | after (cache-priced, warm) | after (cache-priced, cold per turn)");
for (const [turn, row] of a.perTurn) {
  const n = b.perTurn.get(turn)!;
  console.log(`${turn + 1} | ${row.calls}/${n.calls} | ${fmt(row.input)} | ${fmt(n.input)} | ${fmt(n.effectiveWarm)} | ${fmt(n.effectiveCold)}`);
}
const t = (x: number, y: number) => `${(((y - x) / x) * 100).toFixed(1)}%`;
console.log(`total | ${a.total.calls}/${b.total.calls} | ${fmt(a.total.input)} | ${fmt(b.total.input)} (${t(a.total.input, b.total.input)}) | ${fmt(b.total.effectiveWarm)} (${t(a.total.input, b.total.effectiveWarm)}) | ${fmt(b.total.effectiveCold)} (${t(a.total.input, b.total.effectiveCold)})`);
console.log(`first call: before ${fmt(a.firstCall)} tokens, after ${fmt(b.firstCall)} tokens; largest single call: before ${fmt(a.max)}, after ${fmt(b.max)}`);
console.log(`after, warm cache: ${fmt(b.total.read)} tokens read from cache, ${fmt(b.total.write)} written`);
