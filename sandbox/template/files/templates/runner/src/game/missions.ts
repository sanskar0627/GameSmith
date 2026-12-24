import type { MissionState, Save } from "./save";
import { THEME } from "./theme";

/**
 * Three missions at a time. Finishing all three raises the score
 * multiplier by one and deals a new set. Per-run missions must be done in a
 * single run; the others add up across runs.
 */

export type Stat = "coins" | "jumps" | "rolls" | "score" | "distance" | "powerups" | "dodges" | "runs";

type MissionDef = { id: string; stat: Stat; perRun: boolean; goal: (level: number) => number; text: (goal: number) => string; reward: number };

const C = THEME.words.coin.toLowerCase();

export const MISSIONS: MissionDef[] = [
  { id: "coins-run", stat: "coins", perRun: true, goal: (l) => 60 + l * 30, text: (g) => `Collect ${g} ${C} in one run`, reward: 80 },
  { id: "coins-total", stat: "coins", perRun: false, goal: (l) => 300 + l * 150, text: (g) => `Collect ${g} ${C} in total`, reward: 100 },
  { id: "jumps-run", stat: "jumps", perRun: true, goal: (l) => 12 + l * 4, text: (g) => `Jump ${g} times in one run`, reward: 60 },
  { id: "rolls-run", stat: "rolls", perRun: true, goal: (l) => 8 + l * 3, text: (g) => `Roll ${g} times in one run`, reward: 60 },
  { id: "score-run", stat: "score", perRun: true, goal: (l) => 2500 + l * 2000, text: (g) => `Score ${g.toLocaleString()} in one run`, reward: 120 },
  { id: "distance-run", stat: "distance", perRun: true, goal: (l) => 600 + l * 300, text: (g) => `Run ${g} m in one run`, reward: 90 },
  { id: "powerups-total", stat: "powerups", perRun: false, goal: (l) => 3 + l * 2, text: (g) => `Grab ${g} power-ups`, reward: 90 },
  { id: "dodges-run", stat: "dodges", perRun: true, goal: (l) => 25 + l * 10, text: (g) => `Dodge ${g} obstacles in one run`, reward: 90 },
  { id: "runs-total", stat: "runs", perRun: false, goal: (l) => 3 + l, text: (g) => `Play ${g} runs`, reward: 50 },
];

export type MissionView = { id: string; text: string; progress: number; goal: number; done: boolean; reward: number };

export class Missions {
  private run: Record<Stat, number> = { coins: 0, jumps: 0, rolls: 0, score: 0, distance: 0, powerups: 0, dodges: 0, runs: 0 };
  /** Called when a mission completes, and when a whole set does. */
  onComplete: ((m: MissionView) => void) | null = null;
  onSetComplete: ((level: number) => void) | null = null;

  constructor(private save: Save) {
    this.reload();
  }

  reload() {
    const missions = this.save.missions;
    if (missions.length !== 3 || missions.some((m) => !MISSIONS.some((d) => d.id === m.id))) this.deal();
  }

  private deal() {
    const pool = [...MISSIONS].sort(() => Math.random() - 0.5);
    const picked: MissionState[] = [];
    const stats = new Set<Stat>();
    for (const def of pool) {
      if (picked.length === 3) break;
      if (stats.has(def.stat)) continue;
      stats.add(def.stat);
      picked.push({ id: def.id, progress: 0, done: false });
    }
    this.save.missions = picked;
  }

  startRun() {
    for (const key of Object.keys(this.run) as Stat[]) this.run[key] = 0;
    for (const m of this.save.missions) {
      const def = MISSIONS.find((d) => d.id === m.id);
      if (def?.perRun && !m.done) m.progress = 0;
    }
    this.add("runs", 1);
  }

  /** Adds to a stat (score and distance: pass the new total with `set`). */
  add(stat: Stat, amount: number, set = false) {
    this.run[stat] = set ? amount : this.run[stat] + amount;
    for (const m of this.save.missions) {
      const def = MISSIONS.find((d) => d.id === m.id);
      if (!def || def.stat !== stat || m.done) continue;
      const goal = def.goal(this.save.level);
      m.progress = def.perRun ? this.run[stat] : set ? Math.max(m.progress, amount) : m.progress + amount;
      if (m.progress >= goal) {
        m.progress = goal;
        m.done = true;
        this.save.coins += def.reward;
        this.onComplete?.(this.view(m));
      }
    }
    if (this.save.missions.every((m) => m.done)) {
      this.save.level++;
      this.deal();
      this.onSetComplete?.(this.save.level);
    }
  }

  private view(m: MissionState): MissionView {
    const def = MISSIONS.find((d) => d.id === m.id)!;
    const goal = def.goal(this.save.level);
    return { id: m.id, text: def.text(goal), progress: Math.min(m.progress, goal), goal, done: m.done, reward: def.reward };
  }

  list(): MissionView[] {
    return this.save.missions.map((m) => this.view(m));
  }

  get multiplier() {
    return this.save.level + 1;
  }
}
