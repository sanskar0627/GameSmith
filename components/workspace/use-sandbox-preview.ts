"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FilesApiError, sandboxStatus, startSandbox } from "@/lib/games/files-api";

export type SandboxPreview = {
  url: string | null;
  problem: string | null;
  offline: boolean;
  asleep: boolean;
  wake: () => void;
  recheck: () => void;
};

const CHECK_MS = 15_000;

const OFFLINE_CODES = new Set(["sandbox-offline", "sandbox-unconfigured", "database-offline"]);

function problemOf(error: unknown): string {
  return error instanceof FilesApiError ? error.message : "The game didn’t start.";
}

function isOffline(error: unknown): boolean {
  return error instanceof FilesApiError && OFFLINE_CODES.has(error.code ?? "");
}

export function useSandboxPreview(gameId: string | null, enabled: boolean): SandboxPreview {
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [asleep, setAsleep] = useState(false);
  const starting = useRef<Promise<void> | null>(null);
  const offlineRef = useRef(false);
  useEffect(() => {
    offlineRef.current = offline;
  }, [offline]);
  const alive = useRef(true);

  const start = useCallback(() => {
    if (!gameId || starting.current) return starting.current ?? Promise.resolve();
    setAsleep(false);
    starting.current = startSandbox(gameId)
      .then(
        (sandbox) => {
          if (!alive.current) return;
          setOffline(false);
          if (sandbox.running) {
            setProblem(null);
            setUrl(sandbox.previewUrl);
          } else setProblem("The game didn’t start.");
        },
        (error: unknown) => {
          if (!alive.current) return;
          setOffline(isOffline(error));
          setProblem(problemOf(error));
        },
      )
      .finally(() => {
        starting.current = null;
      });
    return starting.current;
  }, [gameId]);

  const check = useCallback(async () => {
    if (!gameId || starting.current) return;
    if (offlineRef.current) return void start();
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
    }
  }, [gameId, start]);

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
    offline,
    asleep,
    wake: () => void start(),
    recheck: () => void check(),
  };
}
