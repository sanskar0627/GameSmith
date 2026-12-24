import { MODELS, type ChatProviderId, type ModelSpec } from "@/lib/ai/models";

/**
 * Model routing for one run. Pure: no env, no database.
 *
 * The player's selected model writes the code. Side jobs (planning the build
 * from an approved brief, summarizing old turns, reviewing screenshots) go
 * to a cheaper model of the SAME provider, so they run on the same
 * credential the run already resolved:
 *
 * - BYOK runs only ever use the player's own key. Any model of that provider
 *   works with it, so a cheaper sibling is fine and costs the player less.
 * - Credits runs use the platform key and are paid in sparks, so a helper
 *   must itself be a `credits` model (the platform offers it).
 *
 * A helper is never more expensive than the selected model, and never from
 * another provider (that would need a different key, and for BYOK runs it
 * would mean paying with a platform key the player isn't paying for).
 */

export type AgentTask =
  /** The tool loop that writes and edits code. */
  | "code"
  /** Expands an approved brief into a structured build plan. */
  | "plan"
  /** Summarizes older turns into project memory. */
  | "summary"
  /** Looks at playtest screenshots (needs vision). */
  | "review";

export type BillingMode = "byok" | "credits";

/** Cheapest-first helper candidates per provider (catalog ids). */
const HELPERS: Record<ChatProviderId, string[]> = {
  anthropic: ["anthropic/claude-haiku-5-5"],
  openai: ["openai/gpt-6-luna"],
  openrouter: ["openrouter/deepseek/deepseek-v4.1-flash"],
};

/** Blended list price used to compare models (output weighs more in agent work). */
export function blendedPrice(spec: ModelSpec): number {
  return spec.price.input * 3 + spec.price.output;
}

export type Route = {
  spec: ModelSpec;
  /** True when the task runs on a model other than the selected one. */
  downgraded: boolean;
};

export function routeModel(task: AgentTask, selected: ModelSpec, mode: BillingMode, catalog: readonly ModelSpec[] = MODELS): Route {
  if (task === "code") return { spec: selected, downgraded: false };

  const byId = new Map(catalog.map((m) => [m.id, m]));
  const candidates = (HELPERS[selected.provider] ?? [])
    .map((id) => byId.get(id))
    .filter((m): m is ModelSpec => !!m)
    .filter((m) => m.provider === selected.provider)
    .filter((m) => mode === "byok" || m.credits)
    .filter((m) => task !== "review" || m.vision)
    .filter((m) => blendedPrice(m) <= blendedPrice(selected));

  const helper = candidates[0];
  if (helper && helper.id !== selected.id) return { spec: helper, downgraded: true };
  // No cheaper sibling that fits: the selected model does it (see canRun for vision).
  return { spec: selected, downgraded: false };
}

/** Whether a task can run at all for this selection (vision review needs a vision model). */
export function canRun(task: AgentTask, selected: ModelSpec, mode: BillingMode, catalog: readonly ModelSpec[] = MODELS): boolean {
  if (task !== "review") return true;
  return routeModel(task, selected, mode, catalog).spec.vision;
}
