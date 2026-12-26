import type { SelectedObject } from "@/lib/tweaks/types";
import type { GamePlan } from "./plan";

export type FileTool = "list_files" | "read_file" | "write_file" | "replace_text" | "edit_file" | "delete_file";

export type TextPart = { type: "text"; text: string; streaming?: boolean };

export type ReasoningPart = { type: "reasoning"; text: string; seconds?: number; streaming?: boolean };

export type ToolPart = {
  type: "tool";
  id: string;
  tool: FileTool;
  state: "running" | "done" | "error";
  path: string;
  added?: number;
  removed?: number;
  error?: string;
};

export type AskOption = { id: string; label: string; description?: string };

export type AskPart = {
  type: "ask";
  id: string;
  question: string;
  hint?: string;
  options: AskOption[];
  answer?: string;
};

export type GameBrief = {
  title: string;
  pitch: string;
  loop: string;
  goal: string;
  challenge: string;
  controls: { keys: string[]; action: string }[];
  world: string;
  style: string;
  feel: string;
};

export type BriefPart = { type: "brief"; brief: GameBrief; status: "proposed" | "approved" };

export type CheckpointPart = { type: "checkpoint"; version: number; label: string };

export type PlanPart = { type: "plan"; plan: GamePlan; source?: "model" | "fallback" };

export type PlaytestCheckState = "pass" | "warn" | "fail" | "skip";

export type PlaytestPart = {
  type: "playtest";
  id: string;
  state: "running" | "passed" | "warned" | "failed" | "skipped";
  attempt: number;
  checks: { id: string; label: string; state: PlaytestCheckState; detail?: string }[];
  thumbnail?: string;
  review?: { score: number; issues: string[] };
  durationMs?: number;
};

export type ErrorPart = {
  type: "error";
  message: string;
  detail?: string;
  action?: { label: string; href: string; external?: boolean };
  retry?: string;
};

export type NoticePart = { type: "notice"; text: string; links?: { label: string; href: string }[]; retry?: string };

export type AssetPart = {
  type: "asset";
  id: string;
  kind: "model" | "texture" | "skybox" | "icon" | "sfx" | "music";
  name: string;
  prompt: string;
  state: "running" | "done" | "error";
  step?: "queued" | "generating" | "processing";
  estimate: { costMicroUsd: number; sparks: number; paidWith: "byok" | "credits" };
  assetId?: string;
  path?: string;
  facts?: string[];
  charged?: number;
  error?: string;
};

export type MessagePart =
  | TextPart
  | ReasoningPart
  | ToolPart
  | AskPart
  | BriefPart
  | CheckpointPart
  | PlanPart
  | PlaytestPart
  | ErrorPart
  | NoticePart
  | AssetPart;

export type Attachment =
  | { kind: "runtime-error"; message: string }
  | { kind: "selection"; message: string; object: SelectedObject };

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  parts: MessagePart[];
  createdAt: string;
  attachments?: Attachment[];
};

export type RuntimeError = { message: string; stack?: string; file?: string; line?: number };

export type BuildStep = { label: string; state: "done" | "active" | "pending" };

export type BuildState =
  | { status: "empty" }
  | { status: "building"; version: number; steps: BuildStep[]; previousVersion?: number }
  | { status: "ready"; version: number }
  | { status: "crashed"; version: number; error: RuntimeError };

export type AgentActivity =
  | { state: "idle" }
  | { state: "thinking" }
  | { state: "working"; detail: string }
  | { state: "waiting" }
  | { state: "queued"; workers: number };

export type WorkspaceSnapshot = {
  messages: ChatMessage[];
  build: BuildState;
  activity: AgentActivity;
};
