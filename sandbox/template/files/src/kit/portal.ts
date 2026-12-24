export type PortalName = "none" | "poki" | "crazygames" | "discord" | "telegram" | "youtube";
export type Haptic = "light" | "medium" | "heavy" | "rigid" | "soft" | "success" | "warning" | "error" | "select";
export type PortalEvent = "pause" | "resume" | "back";

type Bridge = {
  name: PortalName;
  claim(): void;
  loading(progress: number): void;
  loadingFinished(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  commercialBreak(): Promise<void>;
  rewardedBreak(): Promise<boolean>;
  happyTime(): void;
  haptic(kind: Haptic): void;
  backButton(visible: boolean): void;
  audioEnabled(): boolean;
  on(event: PortalEvent, fn: () => void): () => void;
};

type Win = { GameSmithPortal?: Bridge };

let claimed: Bridge | null = null;

function peek(): Bridge | null {
  return claimed ?? (typeof window === "undefined" ? undefined : (window as unknown as Win).GameSmithPortal) ?? null;
}

function bridge(): Bridge | null {
  if (claimed) return claimed;
  const found = peek();
  if (!found) return null;
  found.claim();
  claimed = found;
  return found;
}

const backHandlers = new Set<() => void>();
let backHooked = false;

export const portal = {
  get name(): PortalName {
    return peek()?.name ?? "none";
  },
  get active(): boolean {
    return peek() !== null;
  },
  loading(progress: number) {
    bridge()?.loading(progress);
  },
  ready() {
    bridge()?.loadingFinished();
  },
  gameplayStart() {
    bridge()?.gameplayStart();
  },
  gameplayStop() {
    bridge()?.gameplayStop();
  },
  commercialBreak(): Promise<void> {
    const b = bridge();
    return b ? b.commercialBreak() : Promise.resolve();
  },
  rewardedBreak(): Promise<boolean> {
    const b = bridge();
    return b ? b.rewardedBreak() : Promise.resolve(true);
  },
  happyTime() {
    bridge()?.happyTime();
  },
  haptic(kind: Haptic = "light") {
    bridge()?.haptic(kind);
  },
  audioEnabled(): boolean {
    return peek()?.audioEnabled() ?? true;
  },
  on(event: PortalEvent, fn: () => void): () => void {
    return peek()?.on(event, fn) ?? (() => {});
  },
  onBack(fn: () => void): () => void {
    const b = bridge();
    backHandlers.add(fn);
    if (b && !backHooked) {
      backHooked = true;
      b.on("back", () => [...backHandlers].at(-1)?.());
    }
    b?.backButton(true);
    return () => {
      backHandlers.delete(fn);
      if (!backHandlers.size) bridge()?.backButton(false);
    };
  },
};
