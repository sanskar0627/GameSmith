/**
 * Step budget and run metrics. Pure (no I/O): the runner feeds it steps and
 * events, and it says which phase the run is in, whether a phase is over
 * its budget, and when to tell the model to wrap up.
 *
 * Phases: plan (looking around before the first write), build (writing
 * until the first saved version), verify (checkpoint in progress), polish
 * (after a version is saved). Budgets are per mode: a template build should
 * be short (customize a working game), a from-scratch build longer.
 */

export type RunMode = "template" | "scratch" | "edit";
export type Phase = "plan" | "build" | "verify" | "polish";

export type Budget = { maxSteps: number; plan: number; build: number; wrapUpAt: number };

/** Steps for a run of this mode (maxSteps overrides the total; phases scale with it). */
export function budgetFor(mode: RunMode, maxSteps?: number): Budget {
  const total = maxSteps ?? (mode === "scratch" ? 50 : mode === "template" ? 32 : 30);
  const share = mode === "template" ? { plan: 0.12, build: 0.45 } : mode === "scratch" ? { plan: 0.1, build: 0.6 } : { plan: 0.15, build: 0.5 };
  return {
    maxSteps: total,
    plan: Math.max(2, Math.round(total * share.plan)),
    build: Math.max(4, Math.round(total * share.build)),
    wrapUpAt: Math.max(1, Math.floor(total * 0.8)),
  };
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
  /** Milliseconds from the start of the run to its first saved version. */
  timeToFirstSaveMs: number | null;
  phaseSteps: Record<Phase, number>;
  wrapUpSent: boolean;
};

export class RunTracker {
  readonly budget: Budget;
  private readonly started: number;
  private stepNo = 0;
  private savedAt: number | null = null;
  private verifying = false;
  private planNoticeSent = false;
  private buildNoticeSent = false;
  readonly metrics: RunMetrics;

  constructor(mode: RunMode, maxSteps?: number, now = Date.now()) {
    this.budget = budgetFor(mode, maxSteps);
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

  /** A model step finished. */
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

  /** At or past the wrap-up mark (80% of the steps). */
  get wrapUp(): boolean {
    return this.stepNo >= this.budget.wrapUpAt;
  }

  /**
   * A budget note for the model, or null. Each phase note is sent once;
   * the wrap-up note repeats on every result from 80% on.
   */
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
