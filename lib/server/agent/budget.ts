import type { RunKind } from "@/lib/ai/cost";

export type RunMode = RunKind;
export type Phase = "plan" | "build" | "verify" | "polish";

export type Budget = { maxSteps: number; plan: number; build: number; wrapUpAt: number; hardCap: number };

export type StepClass = "standard" | "light";

const STEPS: Record<StepClass, Record<RunMode, number>> = {
  standard: { scratch: 50, template: 32, edit: 30 },
  light: { scratch: 80, template: 40, edit: 36 },
};

const HARD_CAP: Record<StepClass, number> = { standard: 80, light: 120 };

export const AUTO_EXTENSION_SHARE = 0.4;

function shares(total: number, mode: RunMode) {
  const share = mode === "template" ? { plan: 0.12, build: 0.45 } : mode === "scratch" ? { plan: 0.1, build: 0.6 } : { plan: 0.15, build: 0.5 };
  return {
    plan: Math.max(2, Math.round(total * share.plan)),
    build: Math.max(4, Math.round(total * share.build)),
    wrapUpAt: Math.max(1, Math.floor(total * 0.8)),
  };
}

export function budgetFor(mode: RunMode, maxSteps?: number, stepClass: StepClass = "standard", hardCap?: number): Budget {
  const total = maxSteps ?? STEPS[stepClass][mode];
  const cap = hardCap ?? (maxSteps === undefined ? HARD_CAP[stepClass] : total);
  return { maxSteps: total, ...shares(total, mode), hardCap: Math.max(total, cap) };
}

export type RunMetrics = {
  mode: RunMode;
  steps: number;
  maxSteps: number;
  reads: number;
  guardedReads: number;
  writes: number;
  editFailures: Record<string, number>;
  compileErrorsAfterWrite: number;
  checkpoints: number;
  autosaves: number;
  salvaged: string | null;
  firstWriteStep: number | null;
  firstSaveStep: number | null;
  timeToFirstSaveMs: number | null;
  phaseSteps: Record<Phase, number>;
  wrapUpSent: boolean;
  extensions: number;
};

export class RunTracker {
  budget: Budget;
  private readonly started: number;
  private stepNo = 0;
  private savedAt: number | null = null;
  private verifying = false;
  private planNoticeSent = false;
  private buildNoticeSent = false;
  readonly metrics: RunMetrics;

  constructor(mode: RunMode, maxSteps?: number, now = Date.now(), stepClass: StepClass = "standard", hardCap?: number) {
    this.budget = budgetFor(mode, maxSteps, stepClass, hardCap);
    this.started = now;
    this.metrics = {
      mode,
      steps: 0,
      maxSteps: this.budget.maxSteps,
      reads: 0,
      guardedReads: 0,
      writes: 0,
      editFailures: {},
      compileErrorsAfterWrite: 0,
      checkpoints: 0,
      autosaves: 0,
      salvaged: null,
      firstWriteStep: null,
      firstSaveStep: null,
      timeToFirstSaveMs: null,
      phaseSteps: { plan: 0, build: 0, verify: 0, polish: 0 },
      wrapUpSent: false,
      extensions: 0,
    };
  }

  get phase(): Phase {
    if (this.verifying) return "verify";
    if (this.savedAt !== null) return "polish";
    if (this.metrics.firstWriteStep === null) return "plan";
    return "build";
  }

  get step(): number {
    return this.stepNo;
  }

  onStep(): void {
    this.metrics.phaseSteps[this.phase]++;
    this.stepNo++;
    this.metrics.steps = this.stepNo;
  }

  onRead(guarded = false): void {
    this.metrics.reads++;
    if (guarded) this.metrics.guardedReads++;
  }

  onWrite(compileErrors = 0): void {
    this.metrics.writes++;
    if (compileErrors) this.metrics.compileErrorsAfterWrite++;
    this.metrics.firstWriteStep ??= this.stepNo;
  }

  onEditFailure(reason: string): void {
    this.metrics.editFailures[reason] = (this.metrics.editFailures[reason] ?? 0) + 1;
  }

  verify(on: boolean): void {
    this.verifying = on;
    if (on) this.metrics.checkpoints++;
  }

  onSaved(auto: boolean, now = Date.now()): void {
    if (auto) this.metrics.autosaves++;
    if (this.savedAt === null) {
      this.savedAt = now;
      this.metrics.firstSaveStep = this.stepNo;
      this.metrics.timeToFirstSaveMs = now - this.started;
    }
  }

  get saved(): boolean {
    return this.savedAt !== null;
  }

  extend(): number {
    const { maxSteps, hardCap } = this.budget;
    const extra = Math.min(hardCap - maxSteps, Math.max(1, Math.ceil(maxSteps * AUTO_EXTENSION_SHARE)));
    if (extra <= 0) return 0;
    const total = maxSteps + extra;
    this.budget = { ...this.budget, maxSteps: total, wrapUpAt: Math.max(1, Math.floor(total * 0.8)) };
    this.metrics.maxSteps = total;
    this.metrics.extensions++;
    return extra;
  }

  get wrapUp(): boolean {
    return this.stepNo >= this.budget.wrapUpAt;
  }

  notice(versionSaved: number | null): string | null {
    const { maxSteps, plan, build, wrapUpAt } = this.budget;
    const left = Math.max(0, maxSteps - this.stepNo);
    if (this.stepNo >= wrapUpAt) {
      this.metrics.wrapUpSent = true;
      return versionSaved
        ? `WRAP UP: step ${this.stepNo} of ${maxSteps}, ${left} left. v${versionSaved} is saved. No new features: finish with a short summary now (checkpoint again only if you fixed something important).`
        : `WRAP UP: step ${this.stepNo} of ${maxSteps}, ${left} left. Call checkpoint NOW with what you have, then finish with a short summary. No new features.`;
    }
    if (this.phase === "plan" && this.stepNo >= plan && !this.planNoticeSent) {
      this.planNoticeSent = true;
      return `Budget: ${this.stepNo} steps spent looking around (plan budget ${plan}). You have what you need: start writing files now.`;
    }
    if (this.phase === "build" && this.stepNo >= plan + build && !this.buildNoticeSent) {
      this.buildNoticeSent = true;
      return `Budget: the build phase is used up (${this.stepNo} of ${maxSteps} steps). Call checkpoint now to save a playable version, then polish.`;
    }
    return null;
  }
}
