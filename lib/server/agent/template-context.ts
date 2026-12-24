import "server-only";

import type { GamePlan } from "@/lib/workspace/plan";

import { outline } from "./fastcheck";
import { lineChange } from "./tools";
import type { GameTemplate } from "./templates";

/**
 * Template mode, made cheap to follow. Instead of letting Smith read the
 * template (cheap models read every module, then run out of steps), the
 * run injects a compact, precomputed context: the contract, the exact
 * current contents of the few editable files, and a symbol outline of the
 * template-owned modules. Reads of template-owned modules get a short note
 * (and the outline) instead of the code. A small checklist tracks the
 * customization (re-theme, copy, hook, feel) and is shown in tool results.
 */

export type Task = { id: string; label: string; done: boolean; optional?: boolean };

const outlineCache = new Map<string, string>();

export function editableFiles(template: GameTemplate): Set<string> {
  return new Set(template.editable ?? ["src/game/theme.ts", "src/game/config.ts"]);
}

/** A template module Smith should use, not read or rewrite (unchanged template code). */
export function isTemplateOwned(template: GameTemplate, path: string): boolean {
  if (!path.startsWith("src/") || path.startsWith("src/kit/")) return false;
  if (editableFiles(template).has(path)) return false;
  return template.files.some((f) => f.path === path);
}

export function templateOriginal(template: GameTemplate, path: string): string | undefined {
  return template.files.find((f) => f.path === path)?.content;
}

/** Symbol outline of every template-owned module (exports and public members). Memoized per template version. */
export function templateOutline(template: GameTemplate): string {
  const key = `${template.id}@${template.version}`;
  const cached = outlineCache.get(key);
  if (cached !== undefined) return cached;
  const blocks: string[] = [];
  for (const file of template.files) {
    if (!isTemplateOwned(template, file.path) || !file.path.endsWith(".ts")) continue;
    const lines = outline(file.path, file.content);
    if (lines.length) blocks.push(`${file.path}\n${lines.map((l) => `  ${l}`).join("\n")}`);
  }
  const text = blocks.join("\n");
  outlineCache.set(key, text);
  return text;
}

/**
 * The template block of the instructions: contract, the editable files as
 * they are now, and the outline of the rest.
 */
export function templateContext(template: GameTemplate, current: Map<string, string>, fresh: boolean): string {
  const files = (template.context ?? [])
    .map((path) => {
      const content = current.get(path) ?? templateOriginal(template, path);
      return content === undefined ? "" : `### ${path} (current, ${content.split("\n").length} lines)\n\`\`\`ts\n${content}\n\`\`\``;
    })
    .filter(Boolean);
  const outlineText = templateOutline(template);
  return `# This game is built on the "${template.name}" template
${fresh ? "GameSmith has just copied the template into the project: it runs and looks finished. Do NOT rewrite it. Make it this player's game: theme.ts first, then the hook, then config.ts.\n" : ""}Everything you need is below: do not read these files, and do not read the template-owned modules (their outline is below). After you change a file, the tool result is its new truth.

${template.doc}
## Editable files, as they are at the start of this turn
${files.join("\n\n")}

## Template-owned modules (public API; use them from the editable files, don't read or edit them)
${outlineText}`;
}

/** The template's customization tasks, judged from the current files. Pure. */
export function templateChecklist(template: GameTemplate, current: Map<string, string>): Task[] {
  return (template.checklist ?? []).map((item) => {
    const now = current.get(item.file);
    const original = templateOriginal(template, item.file) ?? "";
    let done = now !== undefined && now !== original;
    if (done && item.minChangedLines) done = lineChange(original, now!).added >= item.minChangedLines;
    if (done && item.gone) done = item.gone.every((s) => !now!.includes(s));
    return { id: item.id, label: item.label, done, optional: item.optional };
  });
}

/** From-scratch builds: every planned file written. Pure. */
export function planChecklist(plan: GamePlan | null, current: Map<string, string>, touched: Set<string>): Task[] {
  if (!plan) return [];
  return plan.files.slice(0, 12).map((f) => ({ id: f.path, label: `${f.path}: ${f.purpose}`, done: touched.has(f.path) && (current.get(f.path)?.trim().length ?? 0) > 0 }));
}

/** One short line for tool results and the activity line, e.g. "Tasks 2/3: [x] Re-theme [ ] Hook. Next: ...". */
export function renderTasks(tasks: Task[], saved: number | null): string {
  const required = tasks.filter((t) => !t.optional);
  const done = required.filter((t) => t.done).length;
  const next = required.find((t) => !t.done) ?? tasks.find((t) => !t.done);
  const marks = tasks.map((t) => `[${t.done ? "x" : " "}] ${t.label}`).join("; ");
  const tail = next ? ` Next: ${next.label}.` : saved ? " All done: finish with a short summary." : " All done: call checkpoint.";
  return `Tasks ${done}/${required.length}${saved ? ` (v${saved} saved)` : ""}: ${marks}.${tail}`;
}
