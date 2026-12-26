"use client";

import { useEffect, useRef, useState } from "react";
import { Maximize2 } from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";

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

  const [loaded, setLoaded] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setLoaded(true), 4000);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <div ref={stage} className="group/play relative isolate size-full overflow-hidden rounded-xl bg-night shadow-float ring-1 ring-hairline">
      <iframe
        ref={frame}
        src={src}
        title={title}
        sandbox="allow-scripts allow-pointer-lock"
        allow="fullscreen; gamepad; autoplay"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        className={`absolute inset-0 size-full border-0 transition-opacity duration-500 ${loaded ? "opacity-100" : "opacity-0"}`}
      />
      {!loaded && (
        <div className="absolute inset-0 grid place-items-center">
          <div className="bg-dots pointer-events-none absolute inset-0 text-muted-foreground/50 [--dots-gap:16px]" aria-hidden />
          <div className="relative flex flex-col items-center gap-3 text-sm text-muted-foreground">
            <PixelLoader label="Loading the game" />
            Loading the game…
          </div>
        </div>
      )}
      <button
        type="button"
        aria-label="Fullscreen"
        title="Fullscreen"
        onClick={() => void stage.current?.requestFullscreen?.()}
        className="absolute top-2 right-2 grid size-8 place-items-center rounded-md bg-night/70 text-muted-foreground opacity-0 backdrop-blur transition-opacity group-hover/play:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ember max-sm:opacity-100"
      >
        <Maximize2 className="size-4" />
      </button>
    </div>
  );
}
