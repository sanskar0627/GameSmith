"use client";

import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import Link from "next/link";
import { Check, Code2, Crosshair, ExternalLink, Maximize2, MousePointerClick, RotateCw, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { PixelLoader, DitherProgress } from "@/components/brand/pixel-loader";
import { Spark } from "@/components/brand/spark";
import { DitherField } from "@/components/dither/dither-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import type { GameVersion } from "@/lib/games/types";
import { readBridgeMessage, sendToGame, type OutboundMessage } from "@/lib/tweaks/bridge";
import type { SelectedObject } from "@/lib/tweaks/types";
import { isCommand, outageCopy } from "@/lib/system/outage";
import { InlineCode } from "@/components/system/inline-code";
import type { BuildState, BuildStep, RuntimeError } from "@/lib/workspace/types";
import { cn } from "@/lib/utils";
import { InspectCard } from "../tweaks/inspect-card";
import { TweakPanel } from "../tweaks/tweak-panel";
import { useTweaks } from "../tweaks/use-tweaks";

const DEMO_SRC = "/preview-demo.html";

export function PreviewPanel({
  build,
  onFix,
  src,
  problem,
  editHref,
  onRuntimeError,
  onRecovered,
  asleep = false,
  offline = false,
  onWake,
  gameId,
  busy = false,
  onAskSmith,
  onTweaksSaved,
}: {
  build: BuildState;
  onFix: () => void;
  src?: string | null;
  problem?: string | null;
  editHref?: string;
  onRuntimeError?: (error: RuntimeError) => void;
  onRecovered?: () => void;
  asleep?: boolean;
  offline?: boolean;
  onWake?: () => void;
  gameId?: string;
  busy?: boolean;
  onAskSmith?: (text: string, object: SelectedObject) => void;
  onTweaksSaved?: (version: GameVersion) => void;
}) {
  const frameSrc = src === undefined ? DEMO_SRC : src;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const handlers = useRef({ onRuntimeError, onRecovered });
  useEffect(() => {
    handlers.current = { onRuntimeError, onRecovered };
  });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const data = event.data as { type?: unknown; message?: unknown; stack?: unknown } | null;
      if (data?.type === "gamesmith:error" && typeof data.message === "string") {
        if (typeof data.stack === "string" && data.stack.includes("/@vite/client")) return;
        handlers.current.onRuntimeError?.({
          message: data.message.slice(0, 2000),
          stack: typeof data.stack === "string" ? data.stack.slice(0, 4000) : undefined,
        });
      } else if (data?.type === "gamesmith:ok") {
        handlers.current.onRecovered?.();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  const lastSrc = useRef(frameSrc);
  useEffect(() => {
    if (lastSrc.current && frameSrc && lastSrc.current !== frameSrc) handlers.current.onRecovered?.();
    lastSrc.current = frameSrc;
  }, [frameSrc]);
  const stageRef = useRef<HTMLDivElement>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const isMobile = useIsMobile();
  const [tweakOpen, setTweakOpen] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [bridge, setBridge] = useState<{ inspect: boolean } | null>(null);
  const [selection, setSelection] = useState<SelectedObject | null>(null);
  const located = useRef(new Map<string, { file: string; line: number } | null>());
  const send = useCallback((message: OutboundMessage) => sendToGame(frameRef.current?.contentWindow, message), []);
  const tweaks = useTweaks(gameId, send);
  const live = useRef({ inspecting, tweaks });
  useEffect(() => {
    live.current = { inspecting, tweaks };
  });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = readBridgeMessage(event, frameRef.current?.contentWindow, frameRef.current?.src);
      if (!message) return;
      switch (message.type) {
        case "gamesmith:bridge":
          setBridge({ inspect: message.inspect });
          live.current.tweaks.resend();
          live.current.tweaks.discardObjects();
          if (live.current.inspecting) send({ type: "gamesmith:inspect", on: true });
          break;
        case "gamesmith:select":
          setSelection(message.object);
          break;
        case "gamesmith:object":
          if (!message.name) break;
          if (message.op === "scale" && typeof message.value === "number") live.current.tweaks.recordObject(message.name, { scale: message.value });
          if (message.op === "color" && typeof message.value === "string") live.current.tweaks.recordObject(message.name, { color: message.value });
          if (message.op === "hide") live.current.tweaks.recordObject(message.name, { hidden: true });
          if (message.op === "duplicate" && message.copy) live.current.tweaks.recordObject(message.name, { copies: [message.copy] });
          break;
        case "gamesmith:inspect-exit":
          setInspecting(false);
          setSelection(null);
          break;
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [send]);

  useEffect(() => {
    send({ type: "gamesmith:inspect", on: inspecting });
  }, [inspecting, send]);
  const setInspect = (on: boolean) => {
    setInspecting(on);
    if (!on) setSelection(null);
  };

  const selectedName = selection?.name;
  const selectedFile = selection?.file;
  const selectedType = selection?.type;
  useEffect(() => {
    if (!gameId || !selectedName || selection?.line || selectedName === selectedType) return;
    const key = `${selectedName}|${selectedFile ?? ""}`;
    const apply = (found: { file: string; line: number } | null) => {
      if (found) setSelection((s) => (s && s.name === selectedName ? { ...s, file: found.file, line: found.line } : s));
    };
    if (located.current.has(key)) return apply(located.current.get(key) ?? null);
    const query = new URLSearchParams({ name: selectedName, ...(selectedFile ? { file: selectedFile } : {}) });
    let cancelled = false;
    void fetch(`/api/games/${gameId}/tweaks/locate?${query}`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ location: { file: string; line: number } | null }>) : { location: null }))
      .then(({ location }) => {
        located.current.set(key, location);
        if (!cancelled) apply(location);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [gameId, selectedName, selectedFile, selectedType, selection?.line]);

  const saveTweaks = async () => {
    try {
      const version = await tweaks.save();
      toast.add({ type: "success", title: `Saved as v${version.version}`, description: "No sparks used." });
      onTweaksSaved?.(version);
      void tweaks.load();
    } catch (e) {
      toast.add({ type: "error", title: "Couldn’t save", description: (e as Error).message });
    }
  };

  const objectOp = (op: "scale" | "color" | "hide" | "duplicate", value?: number | string) => {
    if (selection) send({ type: "gamesmith:object", id: selection.id, op, value });
  };

  const playableVersion =
    build.status === "ready" || build.status === "crashed"
      ? build.version
      : build.status === "building"
        ? build.previousVersion
        : undefined;

  const editable = Boolean(gameId) && playableVersion !== undefined && Boolean(frameSrc);
  const panel = editable && tweakOpen && (
    <TweakPanel
      tweaks={tweaks}
      live={bridge !== null}
      busy={busy}
      onSave={() => void saveTweaks()}
      onClose={() => setTweakOpen(false)}
      className={
        isMobile
          ? "absolute inset-x-0 bottom-0 z-20 max-h-[62%] rounded-t-xl border-t border-border shadow-float"
          : "w-[300px] shrink-0 border-l border-hairline"
      }
    />
  );

  return (
    <section aria-label="Game preview" className="dark flex h-full min-h-0 flex-col bg-background text-foreground">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-hairline px-3">
        <StatusChip build={build} />
        <div className="ml-auto flex items-center gap-0.5">
          {gameId && (
            <>
              <ToolbarButton
                label={inspecting ? "Stop inspecting" : bridge && !bridge.inspect ? "Inspect needs the kit’s game loop" : "Inspect objects"}
                aria-pressed={inspecting}
                disabled={!editable || (bridge !== null && !bridge.inspect)}
                onClick={() => setInspect(!inspecting)}
                className={cn("text-muted-foreground", inspecting && "bg-ember/15 text-ember-text hover:bg-ember/20 hover:text-ember-text")}
              >
                <Crosshair />
              </ToolbarButton>
              <ToolbarButton
                label={tweakOpen ? "Hide tweaks" : "Tweak settings"}
                aria-pressed={tweakOpen}
                disabled={!editable}
                onClick={() => setTweakOpen((v) => !v)}
                className={cn("relative text-muted-foreground", tweakOpen && "bg-ember/15 text-ember-text hover:bg-ember/20 hover:text-ember-text")}
              >
                <SlidersHorizontal />
                {tweaks.dirty > 0 && <span className="absolute top-1 right-1 size-1.5 rounded-[1px] bg-ember" />}
              </ToolbarButton>
              <span className="mx-1 h-4 w-px bg-hairline" />
            </>
          )}
          <ToolbarButton label="Reload game" disabled={!playableVersion} onClick={() => setReloadKey((k) => k + 1)}>
            <RotateCw />
          </ToolbarButton>
          <ToolbarButton
            label="Open in new tab"
            disabled={!playableVersion || !frameSrc}
            onClick={() => frameSrc && window.open(frameSrc, "_blank", "noopener,noreferrer")}
          >
            <ExternalLink />
          </ToolbarButton>
          <ToolbarButton label="Fullscreen" disabled={!playableVersion} onClick={() => stageRef.current?.requestFullscreen?.()}>
            <Maximize2 />
          </ToolbarButton>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1">
      <div className="relative min-h-0 min-w-0 flex-1 p-2">
        <div aria-hidden className="bg-dots pointer-events-none absolute inset-0 text-muted-foreground/60 [--dots-gap:16px]" />
        <div
          ref={stageRef}
          className={cn(
            "relative isolate size-full overflow-hidden rounded-xl bg-night shadow-float ring-1 ring-hairline transition-shadow duration-200",
            inspecting && "ring-2 ring-ember/70",
          )}
        >
          {playableVersion !== undefined && !frameSrc && <StartingStage problem={problem} asleep={asleep} offline={offline} onWake={onWake} />}
          {playableVersion !== undefined && frameSrc && (
            <iframe
              key={`${frameSrc}-${playableVersion}-${reloadKey}`}
              ref={frameRef}
              src={frameSrc}
              title={`Game preview, version ${playableVersion}`}
              sandbox="allow-scripts allow-pointer-lock"
              allow="fullscreen; gamepad; autoplay"
              onLoad={() => {
                setBridge(null);
                send({ type: "gamesmith:ping" });
              }}
              className={cn(
                "absolute inset-0 size-full border-0 transition-[filter,opacity] duration-300",
                (build.status === "building" || build.status === "crashed") && "opacity-40 saturate-50",
              )}
            />
          )}

          {build.status === "empty" && <EmptyStage editHref={editHref} />}
          {build.status === "building" && !build.previousVersion && <FirstBuild steps={build.steps} version={build.version} />}
          {build.status === "building" && build.previousVersion !== undefined && <Rebuild steps={build.steps} version={build.version} />}
          {build.status === "crashed" && (
            <CrashOverlay error={build.error} onFix={onFix} onReload={() => setReloadKey((k) => k + 1)} />
          )}
          {build.status === "ready" && !inspecting && <PlayHint />}
          {inspecting && !selection && (
            <div className="pointer-events-none absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-md bg-night/85 px-2.5 py-1 text-caption text-foreground backdrop-blur">
              <Crosshair className="size-3.5 text-ember-text" /> Click anything in the game · Esc to stop
            </div>
          )}
          {inspecting && selection && (
            <InspectCard
              key={selection.id}
              object={selection}
              busy={busy}
              className={cn("absolute z-10", isMobile && tweakOpen ? "top-3 left-3" : "bottom-3 left-3")}
              onScale={(f) => objectOp("scale", f)}
              onColor={(c) => objectOp("color", c)}
              onHide={() => objectOp("hide")}
              onDuplicate={() => objectOp("duplicate")}
              onClose={() => send({ type: "gamesmith:deselect" })}
              onAsk={(text) => {
                onAskSmith?.(text, selection);
                setInspect(false);
              }}
            />
          )}
          {inspecting && tweaks.objectCount > 0 && !tweakOpen && (
            <div className="absolute top-3 right-3 z-10 flex items-center gap-1.5 rounded-lg border border-border bg-night/95 p-1 pl-2.5 text-caption shadow-float">
              {tweaks.objectCount} unsaved
              <Button variant="ghost" size="xs" onClick={() => setReloadKey((k) => k + 1)}>
                Discard
              </Button>
              <Button variant="ember" size="xs" disabled={tweaks.saving || busy} onClick={() => void saveTweaks()}>
                Save
              </Button>
            </div>
          )}
        </div>
      </div>
      {panel}
      </div>
    </section>
  );
}

function ToolbarButton({
  label,
  children,
  ...props
}: { label: string; children: ReactNode } & ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={label} className="text-muted-foreground" {...props} />}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function StatusChip({ build }: { build: BuildState }) {
  const base = "flex items-center gap-1.5 px-1 text-caption font-medium";
  switch (build.status) {
    case "empty":
      return <span className={cn(base, "text-muted-foreground")}>No build yet</span>;
    case "building":
      return (
        <span className={cn(base, "text-foreground")}>
          <PixelLoader size="sm" /> Building
          <span className="font-normal text-muted-foreground">v{build.version}</span>
        </span>
      );
    case "ready":
      return (
        <span className={cn(base, "text-foreground")}>
          <span className="size-1.5 rounded-[1px] bg-ember" /> Live
          <span className="font-normal text-muted-foreground">v{build.version}</span>
        </span>
      );
    case "crashed":
      return (
        <span className={cn(base, "text-destructive")}>
          <TriangleAlert className="size-3.5" /> Crashed
          <span className="font-normal text-muted-foreground">v{build.version}</span>
        </span>
      );
  }
}

function EmptyStage({ editHref }: { editHref?: string }) {
  return (
    <div className="absolute inset-0 grid place-items-center">
      <div className="absolute inset-0 opacity-45">
        <DitherField scene="glow" pixel={4} palette={["--color-night", "--color-ember-900", "--ember"]} bias={-0.3} />
      </div>
      <div className="relative mx-6 max-w-xs rounded-xl bg-night/75 px-6 py-5 text-center backdrop-blur-sm">
        <p className="font-display text-display-sm">Your game appears here.</p>
        <p className="mt-2 text-sm text-muted-foreground">Describe it in the chat. Smith will ask what matters, then build.</p>
        {editHref && (
          <Link href={editHref} className={buttonVariants({ variant: "ghost", size: "sm", className: "mt-3 text-muted-foreground" })}>
            <Code2 data-icon="inline-start" /> Or edit the starter code
          </Link>
        )}
      </div>
    </div>
  );
}

function Steps({ steps }: { steps: BuildStep[] }) {
  return (
    <ol className="flex flex-col gap-1.5">
      {steps.map((s) => (
        <li
          key={s.label}
          className={cn(
            "flex items-center gap-2.5 text-ui",
            s.state === "pending" && "text-muted-foreground/60",
            s.state === "done" && "text-muted-foreground",
          )}
        >
          <span className="grid size-4 place-items-center">
            {s.state === "done" && <Check className="size-3.5" />}
            {s.state === "active" && <PixelLoader size="sm" />}
            {s.state === "pending" && <span className="size-1 rounded-[1px] bg-current" />}
          </span>
          {s.label}
        </li>
      ))}
    </ol>
  );
}

function progressOf(steps: BuildStep[]) {
  const done = steps.filter((s) => s.state === "done").length;
  return Math.round(((done + 0.5) / steps.length) * 100);
}

function FirstBuild({ steps, version }: { steps: BuildStep[]; version: number }) {
  return (
    <div className="absolute inset-0">
      <DitherField
        scene="forge"
        animated
        pixel={4}
        palette={["--color-night", "--color-ember-900", "--ember", "--color-ember-200"]}
        label="Forging your game"
      />
      <div className="absolute inset-x-3 bottom-3 rounded-lg border border-border bg-night/90 p-4 shadow-float backdrop-blur sm:right-auto sm:w-80">
        <p className="flex items-center gap-2 text-sm font-medium" role="status" aria-live="polite">
          <Spark size={14} twinkle /> Forging v{version}
          <span className="ml-auto text-caption font-normal text-muted-foreground tabular-nums">
            {steps.filter((s) => s.state === "done").length}/{steps.length}
          </span>
        </p>
        <div className="mt-3">
          <Steps steps={steps} />
        </div>
        <DitherProgress value={progressOf(steps)} className="mt-4" label="Build progress" />
      </div>
    </div>
  );
}

function Rebuild({ steps, version }: { steps: BuildStep[]; version: number }) {
  const activeIndex = steps.findIndex((s) => s.state === "active");
  const active = activeIndex >= 0 ? steps[activeIndex].label : "Building";
  const done = steps.filter((s) => s.state === "done").length;
  const position = activeIndex >= 0 ? activeIndex + 1 : Math.min(done + 1, steps.length);
  return (
    <div className="absolute inset-x-0 top-0">
      <DitherProgress className="h-1 bg-transparent" label="Rebuild progress" />
      <div
        role="status"
        aria-live="polite"
        className="m-3 inline-flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-md border border-border bg-night/90 px-2.5 py-1.5 text-ui shadow-float backdrop-blur"
      >
        <PixelLoader size="sm" />
        <span className="truncate">{active}</span>
        <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {steps.length > 0 ? `${position}/${steps.length} · ` : ""}v{version}
        </span>
      </div>
    </div>
  );
}

function CrashOverlay({ error, onFix, onReload }: { error: { message: string; stack?: string }; onFix: () => void; onReload: () => void }) {
  return (
    <div className="absolute inset-0 grid place-items-center bg-night/70 p-4 backdrop-blur-[2px]">
      <div role="alert" className="w-full max-w-md rounded-xl border border-destructive/30 bg-night/95 p-5 shadow-overlay">
        <p className="label-meta flex items-center gap-2 text-destructive">
          <TriangleAlert className="size-3.5" /> Runtime error
        </p>
        <p className="mt-3 font-display text-display-sm">The game crashed.</p>
        <pre tabIndex={0} aria-label="Error details" className="mt-3 max-h-36 overflow-auto rounded-md bg-background/70 p-3 font-mono text-caption leading-relaxed text-muted-foreground">
          {error.message}
          {error.stack ? `\n  ${error.stack.replaceAll("\n", "\n  ")}` : ""}
        </pre>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="ember" size="sm" onClick={onFix}>
            <Spark size={7} className="text-ink" /> Ask Smith to fix it
          </Button>
          <Button variant="ghost" size="sm" onClick={onReload}>
            Reload
          </Button>
        </div>
      </div>
    </div>
  );
}

function StartingStage({
  problem,
  asleep,
  offline,
  onWake,
}: {
  problem?: string | null;
  asleep?: boolean;
  offline?: boolean;
  onWake?: () => void;
}) {
  if (problem && offline) return <OfflineStage onRetry={onWake} />;
  return (
    <div className="absolute inset-0 grid place-items-center p-6 text-center">
      {asleep && !problem ? (
        <div className="max-w-xs">
          <p className="font-display text-display-sm">The game is asleep.</p>
          <p className="mt-2 text-sm text-muted-foreground">It naps after a while without play to save power. Your files are safe.</p>
          {onWake && (
            <Button variant="outline" size="sm" className="mt-4" onClick={onWake}>
              Wake it up
            </Button>
          )}
        </div>
      ) : problem ? (
        <div className="max-w-xs">
          <p className="font-display text-display-sm">The preview isn’t running.</p>
          <p className="mt-2 text-sm text-muted-foreground">
            <InlineCode text={problem} />
          </p>
          {onWake && (
            <Button variant="outline" size="sm" className="mt-4" onClick={onWake}>
              Try again
            </Button>
          )}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 text-sm text-muted-foreground">
          <PixelLoader label="Starting the game" />
          Starting the game…
        </div>
      )}
    </div>
  );
}

function OfflineStage({ onRetry }: { onRetry?: () => void }) {
  const copy = outageCopy("sandbox");
  const commands = copy.steps.filter(isCommand);
  return (
    <div className="absolute inset-0 grid place-items-center p-6 text-center" data-outage="sandbox">
      <div className="max-w-sm">
        <p className="font-display text-display-sm">{copy.title}</p>
        <p className="mt-2 text-sm text-muted-foreground">{copy.body}</p>
        {commands.length > 0 && (
          <div className="mt-4 flex flex-col items-center gap-1.5">
            {commands.map((command) => (
              <code key={command} className="rounded-sm bg-foreground/5 px-2 py-1 font-mono text-caption text-foreground">
                {command}
              </code>
            ))}
          </div>
        )}
        <div className="mt-4 flex items-center justify-center gap-3">
          {onRetry && (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          )}
          <span className="text-caption text-muted-foreground">Checking again on its own</span>
        </div>
      </div>
    </div>
  );
}

function PlayHint() {
  return (
    <div className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 animate-hint-out items-center gap-1.5 rounded-md bg-night/80 px-2 py-1 text-caption text-muted-foreground backdrop-blur">
      <MousePointerClick className="size-3.5" /> Click the game to play
    </div>
  );
}
