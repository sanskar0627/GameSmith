import type { SelectedObject } from "@/lib/tweaks/types";
import type { GamePlan } from "./plan";

/**
 * Workspace contracts: what the chat and preview render.
 *
 * Shaped after AI SDK UI message parts so the real agent (BullMQ worker +
 * AI SDK) can stream into these without UI changes. The mock agent in
 * components/workspace/use-mock-agent.ts produces the same shapes.
 */

export type FileTool = "list_files" | "read_file" | "write_file" | "replace_text" | "edit_file" | "delete_file";

export type TextPart = { type: "text"; text: string; streaming?: boolean };

export type ReasoningPart = { type: "reasoning"; text: string; seconds?: number; streaming?: boolean };

/** One file operation inside the game's sandbox. */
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

/** `ask_player`: a focused design question with suggested answers. */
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

/** Marks a playable version in the thread. */
export type CheckpointPart = { type: "checkpoint"; version: number; label: string };

/** The build plan GameSmith expanded from the approved brief. */
export type PlanPart = { type: "plan"; plan: GamePlan; source?: "model" | "fallback" };

export type PlaytestCheckState = "pass" | "warn" | "fail" | "skip";

/** Automatic verification before a version is saved (type check + headless browser run). */
export type PlaytestPart = {
  type: "playtest";
  id: string;
  state: "running" | "passed" | "warned" | "failed" | "skipped";
  /** 1 for the first check of a run, 2+ for re-checks after fixes. */
  attempt: number;
  checks: { id: string; label: string; state: PlaytestCheckState; detail?: string }[];
  /** Small JPEG data URL of the game while being played. */
  thumbnail?: string;
  /** Visual review notes from a vision model, if one ran. */
  review?: { score: number; issues: string[] };
  durationMs?: number;
};

export type ErrorPart = {
  type: "error";
  message: string;
  detail?: string;
  /** The one fix the user can make (open API keys, add credit at the provider). */
  action?: { label: string; href: string; external?: boolean };
  retry?: string;
};

export type NoticePart = { type: "notice"; text: string };

/** `generate_asset`: one generated model, texture, skybox, icon or sound, with its cost. */
export type AssetPart = {
  type: "asset";
  id: string;
  kind: "model" | "texture" | "skybox" | "icon" | "sfx" | "music";
  name: string;
  prompt: string;
  state: "running" | "done" | "error";
  /** Pipeline step while running. */
  step?: "queued" | "generating" | "processing";
  /** Shown before Fal is called: list price, and sparks when paid with sparks (0 with the user's own key). */
  estimate: { costMicroUsd: number; sparks: number; paidWith: "byok" | "credits" };
  assetId?: string;
  path?: string;
  facts?: string[];
  /** Sparks actually charged once done or failed. */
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

/** What the agent is doing right now (drives the composer and status line). */
export type AgentActivity =
  | { state: "idle" }
  | { state: "thinking" }
  | { state: "working"; detail: string }
  | { state: "waiting" }; // asked the player a question or proposed a brief

export type WorkspaceSnapshot = {
  messages: ChatMessage[];
  build: BuildState;
  activity: AgentActivity;
};
