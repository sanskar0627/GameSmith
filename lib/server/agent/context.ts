import type { GamePlan } from "@/lib/workspace/plan";

import { renderFileMap } from "./filemap";
import { getGenre, renderGenre } from "./knowledge/genres";
import { getStyle, renderStyle } from "./knowledge/styles";
import type { ProjectMemory } from "./memory";

/**
 * The per-game context block (second system message). Built from project
 * memory, so a run starts knowing the plan, the files and past decisions
 * without replaying the whole thread. Pure.
 */

export function renderPlan(plan: GamePlan): string {
  return `## Build plan: ${plan.title}
Genre: ${plan.genre}. Art direction: ${plan.style}.
Hook (the signature idea; make it obvious within 10 seconds of play): ${plan.hook ?? "(not set: pick one and save it with update_plan)"}
Core loop: ${plan.coreLoop}
Mechanics:
${plan.mechanics.map((m) => `- ${m}`).join("\n")}
Controls: ${plan.controls.map((c) => `${c.keys.join("/")} ${c.action}`).join("; ")}
Camera: ${plan.camera}
Physics: ${plan.physics}
Art: ${plan.artDirection}
Audio: ${plan.audio}
Win/lose: ${plan.winLose}
Files:
${plan.files.map((f) => `- ${f.path}: ${f.purpose}`).join("\n")}
Acceptance checklist (the build must pass all of these):
${plan.acceptance.map((a) => `- [ ] ${a}`).join("\n")}`;
}

export type ContextInput = {
  title: string;
  pitch: string;
  memory: ProjectMemory;
  /** Versions saved so far. */
  version: number;
  players?: string | null;
};

export function buildContext({ title, pitch, memory, version, players }: ContextInput): string {
  const sections: string[] = [];
  sections.push(`# This game
Title: ${title}
First idea: ${pitch || "(none yet)"}
Saved versions: ${version > 0 ? `v1 to v${version} (v${version} is live)` : "none yet"}`);

  const plan = memory.plan;
  if (plan) {
    sections.push(renderPlan(plan));
    const genre = getGenre(plan.genre);
    if (genre) sections.push(renderGenre(genre));
    const style = getStyle(plan.style);
    if (style) sections.push(renderStyle(style));
  } else {
    sections.push("## Build plan\nNone yet. Ask or propose a brief first (see How a turn goes).");
  }

  const files = Object.keys(memory.fileMap).length ? renderFileMap(memory.fileMap) : "(only the starter files)";
  sections.push(`## Files (path, size, what it does). Read a file before editing it.\n${files}`);

  const { decisions, preferences, issues } = memory.notes;
  const notes = [
    decisions.length ? `Decisions:\n${decisions.map((d) => `- ${d}`).join("\n")}` : "",
    preferences.length ? `Player preferences:\n${preferences.map((d) => `- ${d}`).join("\n")}` : "",
    issues.length ? `Known issues (fix when relevant):\n${issues.map((d) => `- ${d}`).join("\n")}` : "",
  ].filter(Boolean);
  if (notes.length) sections.push(`## Project memory\n${notes.join("\n")}`);

  if (players?.trim()) {
    sections.push(`## How players play it (real stats from GameSmith services; use them to suggest or make improvements)\n${players.trim()}`);
  }

  if (memory.summary.trim()) sections.push(`## Earlier in this conversation (summary)\n${memory.summary.trim()}`);
  return sections.join("\n\n");
}
