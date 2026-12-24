import { MODELS, type ModelSpec } from "@/lib/ai/models";

export type AgentTask =
  | "code"
  | "plan"
  | "summary"
  | "review";

export type BillingMode = "byok" | "credits";

export function blendedPrice(spec: ModelSpec): number {
  return spec.price.input * 3 + spec.price.output;
}

export type Route = {
  spec: ModelSpec;
  downgraded: boolean;
};

export function routeModel(task: AgentTask, selected: ModelSpec, mode: BillingMode, catalog: readonly ModelSpec[] = MODELS): Route {
  if (task === "code") return { spec: selected, downgraded: false };

  const candidates = catalog
    .filter((m) => m.provider === selected.provider)
    .filter((m) => mode === "byok" || m.credits)
    .filter((m) => task !== "review" || m.vision)
    .filter((m) => blendedPrice(m) <= blendedPrice(selected))
    .sort((a, b) => blendedPrice(a) - blendedPrice(b) || a.id.localeCompare(b.id));

  const helper = candidates[0];
  if (helper && helper.id !== selected.id) return { spec: helper, downgraded: true };
  return { spec: selected, downgraded: false };
}

export function canRun(task: AgentTask, selected: ModelSpec, mode: BillingMode, catalog: readonly ModelSpec[] = MODELS): boolean {
  if (task !== "review") return true;
  return routeModel(task, selected, mode, catalog).spec.vision;
}
