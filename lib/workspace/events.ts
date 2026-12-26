import type { AgentActivity, BuildState, ChatMessage, MessagePart } from "./types";

export type RunEvent =
  | { type: "start"; runId: string; messageId: string; createdAt: string }
  | { type: "part"; index: number; part: MessagePart }
  | { type: "delta"; index: number; text: string }
  | { type: "activity"; activity: AgentActivity }
  | { type: "build"; build: BuildState }
  | { type: "done"; status: "settled" | "failed" | "canceled" };

export type RunEventEnvelope = { id: string; event: RunEvent };

export function applyPartEvent(parts: MessagePart[], event: RunEvent): MessagePart[] {
  if (event.type === "part") {
    const next = parts.slice();
    next[event.index] = event.part;
    return next;
  }
  if (event.type === "delta") {
    const current = parts[event.index];
    if (!current || (current.type !== "text" && current.type !== "reasoning")) return parts;
    const next = parts.slice();
    next[event.index] = { ...current, text: current.text + event.text };
    return next;
  }
  return parts;
}

export function emptyAssistant(event: Extract<RunEvent, { type: "start" }>): ChatMessage {
  return { id: event.messageId, role: "assistant", createdAt: event.createdAt, parts: [] };
}

export function isBusy(activity: AgentActivity): boolean {
  return activity.state === "thinking" || activity.state === "working" || activity.state === "queued";
}
