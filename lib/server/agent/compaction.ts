import type { ModelMessage } from "ai";

import type { ChatMessage } from "@/lib/workspace/types";

import { estimateTokens } from "./usage";

/**
 * Keeps what the model sees small without losing what matters.
 *
 * Across runs: only the most recent turns are replayed verbatim; older ones
 * are folded into a running summary in project memory (incrementally, each
 * message is summarized once).
 *
 * Within a run: every step re-sends the whole conversation, so file
 * contents the agent wrote many steps ago are paid for again and again.
 * Older steps drop the bodies of files the agent wrote, and of reads that
 * went stale because the file changed afterwards. Reads of unchanged files
 * are kept: dropping them makes models re-read in a loop (seen with real
 * models), and with prompt caching they cost a tenth anyway. The cut-off
 * moves in chunks so the prefix stays byte-identical for several steps and
 * keeps hitting the provider's prompt cache.
 */

export type HistoryWindow = {
  /** Messages to replay verbatim (starts at a user message). */
  recent: ChatMessage[];
  /** Messages that aged out since the last summary, oldest first. */
  toSummarize: ChatMessage[];
  /** New value for memory.summarizedCount. */
  summarizedCount: number;
};

export const HISTORY_TOKEN_BUDGET = 3_000;
export const MIN_RECENT_MESSAGES = 4;

function messageText(m: ChatMessage): string {
  return m.parts
    .map((p) => {
      switch (p.type) {
        case "text":
          return p.text;
        case "ask":
          return `${p.question} ${p.options.map((o) => o.label).join(" ")} ${p.answer ?? ""}`;
        case "brief":
          return JSON.stringify(p.brief);
        case "checkpoint":
          return p.label;
        default:
          return "";
      }
    })
    .join(" ")
    .concat(" ", (m.attachments ?? []).map((a) => a.message).join(" "));
}

/** Pure. `summarizedCount` is how many leading messages are already in the summary. */
export function selectHistory(thread: ChatMessage[], summarizedCount: number, budget = HISTORY_TOKEN_BUDGET): HistoryWindow {
  let start = thread.length;
  let tokens = 0;
  while (start > 0) {
    const cost = estimateTokens(messageText(thread[start - 1]!)) + 8;
    if (thread.length - start >= MIN_RECENT_MESSAGES && tokens + cost > budget) break;
    tokens += cost;
    start--;
  }
  // Never cut below what's already summarized... and start on a user turn.
  start = Math.max(start, Math.min(summarizedCount, thread.length));
  while (start < thread.length && thread[start]!.role !== "user") start++;
  if (start >= thread.length) {
    // No user message in the window: replay from the last user message.
    const lastUser = thread.findLastIndex((m) => m.role === "user");
    start = Math.max(0, lastUser);
  }
  const from = Math.min(summarizedCount, start);
  return { recent: thread.slice(start), toSummarize: thread.slice(from, start), summarizedCount: Math.max(summarizedCount, start) };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Extractive summary of aged-out messages (no model call). Pure. */
export function extractiveSummary(messages: ChatMessage[]): string {
  const lines: string[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").trim();
      if (text) lines.push(`- Player: ${clip(text.replace(/\s+/g, " "), 220)}`);
      if (m.attachments?.some((a) => a.kind === "runtime-error")) lines.push("- Player reported a crash from the preview.");
      continue;
    }
    for (const p of m.parts) {
      if (p.type === "ask" && p.answer) lines.push(`- Asked "${clip(p.question, 100)}": ${clip(p.answer, 100)}`);
      if (p.type === "brief") lines.push(`- Brief "${p.brief.title}" ${p.status}: ${clip(p.brief.pitch, 160)}`);
      if (p.type === "checkpoint") lines.push(`- Saved v${p.version}: ${p.label}`);
    }
    const said = m.parts.filter((p) => p.type === "text").map((p) => (p.type === "text" ? p.text : "")).join(" ").trim();
    if (said) lines.push(`- Smith: ${clip(said.replace(/\s+/g, " ").split(/(?<=[.!?])\s/)[0] ?? said, 180)}`);
  }
  return lines.join("\n");
}

export const SUMMARY_MAX_CHARS = 2_400;

/** Appends new summary lines and keeps the total bounded (oldest lines go first). Pure. */
export function mergeSummary(previous: string, addition: string, max = SUMMARY_MAX_CHARS): string {
  const lines = [...previous.split("\n"), ...addition.split("\n")].map((l) => l.trimEnd()).filter(Boolean);
  while (lines.join("\n").length > max && lines.length > 1) lines.shift();
  return lines.join("\n");
}

/* --- Within a run -------------------------------------------------------- */

/** Steps kept verbatim at the end of the conversation. */
export const KEEP_STEPS = 3;
/** The elision boundary moves this many steps at a time (cache friendliness). */
export const ELIDE_CHUNK = 4;
const BULKY = 600;

type AssistantContent = Exclude<Extract<ModelMessage, { role: "assistant" }>["content"], string>;
type ToolContent = Extract<ModelMessage, { role: "tool" }>["content"];

function lineCount(s: string) {
  return s.split("\n").length;
}

function elideAssistant(content: AssistantContent): AssistantContent {
  return content.map((part) => {
    if (part.type !== "tool-call") return part;
    const input = (part.input ?? {}) as Record<string, unknown>;
    if (part.toolName === "write_file" && typeof input.content === "string" && input.content.length > BULKY) {
      return { ...part, input: { path: input.path, content: `[${lineCount(input.content)} lines written earlier in this turn; read_file if you need them]` } };
    }
    if (part.toolName === "edit_file" && Array.isArray(input.edits)) {
      const size = JSON.stringify(input.edits).length;
      if (size > BULKY) return { ...part, input: { path: input.path, edits: `[${input.edits.length} edit(s) applied earlier in this turn]` } };
    }
    return part;
  });
}

function elideTool(content: ToolContent, staleReads: Set<string>): ToolContent {
  return content.map((part) => {
    if (part.type !== "tool-result" || part.toolName !== "read_file" || !staleReads.has(part.toolCallId)) return part;
    const output = part.output;
    if (output.type !== "json" || !output.value || typeof output.value !== "object") return part;
    const value = output.value as Record<string, unknown>;
    if (typeof value.content !== "string" || value.content.length <= BULKY) return part;
    return {
      ...part,
      output: {
        type: "json",
        value: { path: String(value.path ?? ""), hash: String(value.hash ?? ""), note: `[${lineCount(value.content)} lines read earlier; the file changed since. Read it again if you need exact text.]` },
      },
    };
  });
}

/** read_file calls whose file was written or edited later in the run (their content is stale). */
function staleReadIds(messages: ModelMessage[], initialCount: number): Set<string> {
  const lastRead = new Map<string, string[]>();
  const stale = new Set<string>();
  for (let i = initialCount; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const part of m.content) {
      if (part.type !== "tool-call") continue;
      const path = String((part.input as { path?: unknown } | undefined)?.path ?? "").replace(/^\.\//, "");
      if (!path) continue;
      if (part.toolName === "read_file") lastRead.set(path, [...(lastRead.get(path) ?? []), part.toolCallId]);
      else if (["write_file", "edit_file", "replace_text", "delete_file"].includes(part.toolName)) {
        for (const id of lastRead.get(path) ?? []) stale.add(id);
        lastRead.delete(path);
      }
    }
  }
  return stale;
}

/**
 * Elides bulky payloads in steps older than the boundary. `initialCount` is
 * the number of messages before this run's first step. Pure; returns a new
 * array when anything changed, else the same one.
 */
export function compactSteps(messages: ModelMessage[], initialCount: number, stepNumber: number): ModelMessage[] {
  const elideSteps = Math.max(0, Math.floor((stepNumber - KEEP_STEPS) / ELIDE_CHUNK) * ELIDE_CHUNK);
  if (elideSteps === 0) return messages;
  const stale = staleReadIds(messages, initialCount);
  let step = -1;
  let changed = false;
  const out = messages.map((message, index) => {
    if (index < initialCount) return message;
    if (message.role === "assistant") step++;
    if (step < 0 || step >= elideSteps) return message;
    if (message.role === "assistant" && Array.isArray(message.content)) {
      changed = true;
      return { ...message, content: elideAssistant(message.content) };
    }
    if (message.role === "tool") {
      changed = true;
      return { ...message, content: elideTool(message.content, stale) };
    }
    return message;
  });
  return changed ? out : messages;
}

const CACHE = { anthropic: { cacheControl: { type: "ephemeral" as const } } };

/**
 * Marks the last message as a cache breakpoint so the next step reads the
 * growing prefix from cache, and clears breakpoints from earlier steps (the
 * AI SDK carries prepareStep's messages forward, and Anthropic allows at
 * most 4 breakpoints per request: 2 system + this one).
 */
export function withCacheBreakpoint(messages: ModelMessage[]): ModelMessage[] {
  if (messages.length === 0) return messages;
  const out = messages.map((m, i) => {
    if (m.role === "system" || i === messages.length - 1 || !m.providerOptions?.anthropic) return m;
    const { anthropic, ...rest } = m.providerOptions;
    const { cacheControl, ...keep } = anthropic as Record<string, unknown>;
    void cacheControl;
    const providerOptions = Object.keys(keep).length ? { ...rest, anthropic: keep } : Object.keys(rest).length ? rest : undefined;
    return { ...m, providerOptions } as ModelMessage;
  });
  const last = out[out.length - 1]!;
  out[out.length - 1] = { ...last, providerOptions: { ...(last.providerOptions ?? {}), ...CACHE } } as ModelMessage;
  return out;
}
