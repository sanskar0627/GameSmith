"use client";

import { useEffect, useRef } from "react";

const BRIDGE = "gamesmith:storage";
const MAX_KEY = 120;
const MAX_VALUE = 96 * 1024;
const MAX_KEYS = 64;

type BridgeMessage = { type: string; id: string; op: "get" | "set"; key: string; value?: unknown };

function isBridgeMessage(data: unknown): data is BridgeMessage {
  if (!data || typeof data !== "object") return false;
  const m = data as Partial<BridgeMessage>;
  return m.type === BRIDGE && typeof m.id === "string" && m.id.length <= 64 && (m.op === "get" || m.op === "set") && typeof m.key === "string" && m.key.length <= MAX_KEY;
}

function gameKeys(prefix: string): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

export function PlayFrame({ src, title, gameId }: { src: string; title: string; gameId: string }) {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const prefix = `gs-play:${gameId}:`;
    const onMessage = (event: MessageEvent) => {
      const target = frame.current?.contentWindow;
      if (!target || event.source !== target || !isBridgeMessage(event.data)) return;
      const { id, op, key, value } = event.data;
      let result: string | null = null;
      try {
        const storageKey = `${prefix}${key}`;
        if (op === "get") {
          result = localStorage.getItem(storageKey);
        } else if (typeof value === "string" && value.length <= MAX_VALUE) {
          const known = localStorage.getItem(storageKey) !== null;
          if (known || gameKeys(prefix).length < MAX_KEYS) localStorage.setItem(storageKey, value);
        }
      } catch {
        result = null;
      }
      target.postMessage({ type: `${BRIDGE}:result`, id, value: result }, "*");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [gameId]);

  return (
    <iframe
      ref={frame}
      src={src}
      title={title}
      sandbox="allow-scripts allow-pointer-lock"
      allow="fullscreen; gamepad; autoplay"
      referrerPolicy="no-referrer"
      className="size-full rounded-xl border-0 bg-night ring-1 ring-hairline"
    />
  );
}
