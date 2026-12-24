import type { ModelMessage } from "ai";

import type { ChatMessage } from "@/lib/workspace/types";

import { estimateTokens } from "./usage";

export type HistoryWindow = {
  recent: ChatMessage[];
  toSummarize: ChatMessage[];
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

export function selectHistory(thread: ChatMessage[], summarizedCount: number, budget = HISTORY_TOKEN_BUDGET): HistoryWindow {
  let start = thread.length;
  let tokens = 0;
  while (start > 0) {
    const cost = estimateTokens(messageText(thread[start - 1]!)) + 8;
    if (thread.length - start >= MIN_RECENT_MESSAGES && tokens + cost > budget) break;
    tokens += cost;
    start--;
  }
  start = Math.max(start, Math.min(summarizedCount, thread.length));
  while (start < thread.length && thread[start]!.role !== "user") start++;
  if (start >= thread.length) {
    const lastUser = thread.findLastIndex((m) => m.role === "user");
    start = Math.max(0, lastUser);
  }
  const from = Math.min(summarizedCount, start);
  return { recent: thread.slice(start), toSummarize: thread.slice(from, start), summarizedCount: Math.max(summarizedCount, start) };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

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

export function mergeSummary(previous: string, addition: string, max = SUMMARY_MAX_CHARS): string {
  const lines = [...previous.split("\n"), ...addition.split("\n")].map((l) => l.trimEnd()).filter(Boolean);
  while (lines.join("\n").length > max && lines.length > 1) lines.shift();
  return lines.join("\n");
}

export const KEEP_STEPS = 3;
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
