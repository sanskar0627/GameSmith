/** Seeded randomness so levels and looks are the same on every reload. */
export function rng(seed = 1): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const range = (rand: () => number, min: number, max: number) => min + rand() * (max - min);
export const pick = <T>(rand: () => number, items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;

/** Reuses objects instead of allocating every spawn (bullets, enemies, coins). */
export class Pool<T> {
  private free: T[] = [];
  readonly active = new Set<T>();
  constructor(
    private readonly create: () => T,
    private readonly reset: (item: T) => void = () => {},
    readonly max = Infinity,
  ) {}

  /** An item, or null when `max` are already active. */
  get(): T | null {
    if (this.active.size >= this.max) return null;
    const item = this.free.pop() ?? this.create();
    this.active.add(item);
    return item;
  }

  release(item: T) {
    if (!this.active.delete(item)) return;
    this.reset(item);
    this.free.push(item);
  }

  releaseAll() {
    for (const item of [...this.active]) this.release(item);
  }
}
