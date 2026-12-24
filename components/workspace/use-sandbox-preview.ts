"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FilesApiError, sandboxStatus, startSandbox } from "@/lib/games/files-api";

export type SandboxPreview = {
  /** The live preview URL; null while it starts, while asleep, or on a problem. */
  url: string | null;
  /** Why there is no preview (sandboxes not set up, all busy). */
  problem: string | null;
  /** The sandbox went to sleep (idle). It wakes when the tab comes back, or on `wake()`. */
  asleep: boolean;
  /** Starts the sandbox again. */
  wake: () => void;
  /** Checks right away for a new preview link (after a restore, say). */
  recheck: () => void;
};

/** How often an open, visible tab checks that its preview link still works. */
const CHECK_MS = 15_000;

function problemOf(error: unknown): string {
  return error instanceof FilesApiError ? error.message : "The game didn’t start.";
}

/**
 * The game's live sandbox preview, kept connected. Every sandbox start hands
 * out a new private preview link, so this hook:
 *
 * - starts the sandbox once there is something to play;
 * - checks the link every few seconds while the tab is visible and swaps the
 *   iframe to the new one when the sandbox restarted (a restore, the agent,
 *   another tab), without a page reload;
 * - notices when the idle sandbox went to sleep, and wakes it when the tab
 *   is shown or focused again (never from a background tab, so idle
 *   sandboxes really stop).
 *
 * Never falls back to a demo build.
 */
export function useSandboxPreview(gameId: string | null, enabled: boolean): SandboxPreview {
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asleep, setAsleep] = useState(false);
  const starting = useRef<Promise<void> | null>(null);
  const alive = useRef(true);

  const start = useCallback(() => {
    if (!gameId || starting.current) return starting.current ?? Promise.resolve();
    setAsleep(false);
    setProblem(null);
    starting.current = startSandbox(gameId)
      .then(
        (sandbox) => {
          if (!alive.current) return;
          if (sandbox.running) setUrl(sandbox.previewUrl);
          else setProblem("The game didn’t start.");
        },
        (error: unknown) => {
          if (alive.current) setProblem(problemOf(error));
        },
      )
      .finally(() => {
        starting.current = null;
      });
    return starting.current;
  }, [gameId]);

  const check = useCallback(async () => {
    if (!gameId || starting.current) return;
    try {
      const sandbox = await sandboxStatus(gameId);
      if (!alive.current || starting.current) return;
      if (sandbox.running) {
        setAsleep(false);
        setUrl((current) => (current === sandbox.previewUrl ? current : sandbox.previewUrl));
      } else {
        setUrl(null);
        setAsleep(true);
      }
    } catch {
      /* offline or a hiccup: the next check tries again */
    }
  }, [gameId]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!gameId || !enabled) return;
    void start();

    const visible = () => document.visibilityState === "visible";
    const timer = setInterval(() => {
      if (visible()) void check();
    }, CHECK_MS);
    // Coming back to the tab: wake a sleeping sandbox, or pick up a new link.
    const onShow = () => {
      if (!visible()) return;
      void sandboxStatus(gameId).then(
        (sandbox) => {
          if (!alive.current) return;
          if (sandbox.running) {
            setAsleep(false);
            setUrl((current) => (current === sandbox.previewUrl ? current : sandbox.previewUrl));
          } else void start();
        },
        () => {},
      );
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [gameId, enabled, start, check]);

  return {
    url,
    problem,
    asleep,
    wake: () => void start(),
    recheck: () => void check(),
  };
}
