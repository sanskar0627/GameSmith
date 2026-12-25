"use client";

import { ArrowLeft, ArrowRight, ChevronRight, Moon, Pause, Play, RotateCcw, Sun } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useTheme } from "@/components/theme/theme";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

import styles from "./architecture.module.css";
import { FlowBoard } from "./flow-board";
import { routeScene } from "./geometry";
import { PartNotes, StepNotes, type PathLine } from "./panel";
import { fromHash, move, readingTime, timeHops, toHash, type Place } from "./playback";
import { SequenceBoard } from "./sequence-board";
import { Stepper } from "./stepper";
import type { Detail, FlowView, Hop, Scene, View } from "./types";

const STILL_QUERY = "(prefers-reduced-motion: reduce)";
const NO_HOPS: Hop[] = [];
const NO_IDS: string[] = [];

function useReducedMotion() {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(STILL_QUERY);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(STILL_QUERY).matches,
    () => false,
  );
}

function ThemeSwitch() {
  const [theme, setTheme] = useTheme();
  const isNight = useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      return () => observer.disconnect();
    },
    () => document.documentElement.classList.contains("dark"),
    () => theme === "night",
  );
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={isNight ? "Switch to Paper" : "Switch to Night"}
      title={isNight ? "Paper" : "Night"}
      onClick={() => setTheme(isNight ? "paper" : "night")}
    >
      {isNight ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </Button>
  );
}

type Selected = { id: string; title: string; mono?: boolean; detail: Detail } | null;

function sceneOf(view: FlowView, id: string): Scene {
  return view.scenes.find((s) => s.id === id) ?? view.scenes[0];
}

function zoomOrigin(view: FlowView, from: Scene | undefined, to: Scene): string {
  const anchorScene = to.parent && from?.id === to.parent ? from : from && from.parent === to.id ? to : undefined;
  const groupId = to.parent && from?.id === to.parent ? to.group : from?.group;
  const box = anchorScene?.parts.find((p) => p.id === groupId);
  if (!box) return "50% 50%";
  return `${((box.x + box.w / 2) / view.width) * 100}% ${((box.y + box.h / 2) / view.height) * 100}%`;
}

export function Explorer({ title, views }: { title: string; views: View[] }) {
  const [place, setPlace] = useState<Place>({ view: 0, step: 0 });
  const [override, setOverride] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [replay, setReplay] = useState(0);
  const [hop, setHop] = useState<{ key: string; index: number }>({ key: "", index: -1 });
  const still = useReducedMotion();
  const notesRef = useRef<HTMLDivElement>(null);
  const [trailIds, setTrailIds] = useState<{ current: string | null; previous: string | null }>({ current: null, previous: null });

  const view = views[place.view];
  const flow = view.kind === "flow" ? view : null;
  const flowStep = flow ? flow.steps[place.step] : null;
  const seqStep = view.kind === "sequence" ? view.steps[place.step] : null;
  const step = flowStep ?? seqStep!;
  const scene = flow ? sceneOf(flow, override ?? flowStep!.scene) : null;
  const routed = useMemo(() => (flow && scene ? routeScene(scene) : []), [flow, scene]);
  const onTour = !flow || !override || override === flowStep!.scene;
  const hops = flowStep && onTour ? (flowStep.hops ?? NO_HOPS) : NO_HOPS;
  const seqLit = seqStep ? seqStep.messages : NO_IDS;
  const runKey = `${place.view}-${place.step}-${scene?.id ?? "seq"}-${replay}`;
  const currentHop = hop.key === runKey ? hop.index : still ? -1 : 0;
  const onHop = useCallback((index: number) => setHop({ key: runKey, index }), [runKey]);

  const lit = useMemo(() => {
    const ids = new Set<string>();
    for (const h of hops) {
      ids.add(h.from);
      ids.add(h.to);
    }
    for (const id of flowStep?.lit ?? []) ids.add(id);
    return ids;
  }, [hops, flowStep]);

  const sceneId = scene?.id ?? null;
  if (trailIds.current !== sceneId) setTrailIds({ current: sceneId, previous: trailIds.current });
  const before = flow && trailIds.previous ? flow.scenes.find((s) => s.id === trailIds.previous) : undefined;
  const motion: "in" | "out" | "fade" = !scene || !before ? "fade" : scene.parent === before.id ? "in" : before.parent === scene.id ? "out" : "fade";
  const origin = flow && scene ? zoomOrigin(flow, before, scene) : "50% 50%";

  const names = useMemo<Record<string, string>>(() => {
    if (view.kind === "sequence") return Object.fromEntries(view.actors.map((a) => [a.id, a.title]));
    return Object.fromEntries(Object.entries(view.parts).map(([id, info]) => [id, info.title]));
  }, [view]);

  const selected: Selected = useMemo(() => {
    if (!selectedId) return null;
    if (view.kind === "sequence") {
      const actor = view.actors.find((a) => a.id === selectedId);
      return actor ? { id: actor.id, title: actor.title, detail: actor.detail } : null;
    }
    const info = view.parts[selectedId];
    return info ? { id: selectedId, title: info.title, mono: info.mono, detail: info.detail } : null;
  }, [selectedId, view]);

  const lines: PathLine[] = useMemo(() => {
    if (view.kind === "sequence") {
      return seqLit.map((id) => {
        const m = view.messages.find((message) => message.id === id)!;
        return { from: names[m.from], to: names[m.to], label: m.label };
      });
    }
    return hops.map((h) => ({ from: names[h.from], to: names[h.to], label: h.label }));
  }, [view, seqLit, hops, names]);

  const animationLength = useMemo(() => {
    const count = view.kind === "sequence" ? seqLit.length : hops.length;
    return timeHops(Array.from({ length: count }, () => 260)).total;
  }, [view.kind, seqLit.length, hops.length]);

  const goTo = useCallback(
    (next: Place) => {
      setPlace(next);
      setOverride(null);
      setSelectedId(null);
      notesRef.current?.scrollTo({ top: 0 });
      window.history.replaceState(null, "", toHash(views, next));
    },
    [views],
  );

  const walk = useCallback(
    (by: 1 | -1) => {
      setPlaying(false);
      goTo(move(views, place, by));
    },
    [goTo, place, views],
  );

  const showView = useCallback(
    (index: number) => {
      setPlaying(false);
      goTo({ view: index, step: 0 });
    },
    [goTo],
  );

  const press = useCallback(
    (id: string) => {
      setPlaying(false);
      notesRef.current?.scrollTo({ top: 0 });
      if (flow) {
        const info = flow.parts[id];
        if (info?.expands && scene?.group !== id && flow.scenes.some((s) => s.id === info.expands)) {
          setOverride(info.expands);
          setSelectedId(id);
          return;
        }
      }
      setSelectedId((current) => (current === id ? null : id));
    },
    [flow, scene],
  );

  const backToTour = useCallback(() => {
    setSelectedId(null);
    setOverride(null);
  }, []);

  const goUp = useCallback(() => {
    if (!scene?.parent) return;
    setPlaying(false);
    setSelectedId(null);
    setOverride(scene.parent);
  }, [scene]);

  useEffect(() => {
    const read = () => {
      const linked = fromHash(views, window.location.hash);
      if (linked) {
        setPlace(linked);
        setOverride(null);
        setSelectedId(null);
      }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [views]);

  useEffect(() => {
    if (!playing || selectedId) return;
    const timer = setTimeout(
      () => {
        const next = move(views, place, 1);
        if (next.step === place.step) setPlaying(false);
        else goTo(next);
      },
      readingTime(step.text, still ? 0 : animationLength),
    );
    return () => clearTimeout(timer);
  }, [playing, selectedId, place, step, views, goTo, still, animationLength]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (!target?.closest("[data-architecture]") && target !== document.body) return;
      if (!window.matchMedia("(min-width: 80rem)").matches) return;
      const number = Number(event.key);
      if (event.key === "ArrowRight") walk(1);
      else if (event.key === "ArrowLeft") walk(-1);
      else if (event.key === "Escape") {
        if (selectedId) setSelectedId(null);
        else if (override) goUp();
        else return;
      } else if (event.key === " " && !target?.closest("a, button, summary, [role='button']")) setPlaying((p) => !p);
      else if (Number.isInteger(number) && number >= 1 && views[number - 1]) showView(number - 1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [walk, showView, views, selectedId, override, goUp]);

  const atEnd = place.step === view.steps.length - 1;
  const togglePlay = () => {
    if (!playing && atEnd) goTo({ ...place, step: 0 });
    setPlaying(!playing);
  };
  const nextLabel = atEnd ? "End of this tour" : `Next: ${view.steps[place.step + 1].title}`;
  const animate = !still;
  const canShow = (id: string) => (flow ? !!scene?.parts.some((p) => p.id === id) : view.kind === "sequence" && view.actors.some((a) => a.id === id));
  const trail = flow && scene ? [scene, ...(scene.parent ? [sceneOf(flow, scene.parent)] : [])].reverse() : [];

  return (
    <div data-architecture className="flex flex-1 flex-col xl:h-[calc(100svh-3.5rem)] xl:min-h-[780px] xl:flex-none">
      <div className="border-b border-hairline">
        <div className="flex items-center gap-2 px-4 sm:px-6 xl:px-5">
          <h1 className="sr-only shrink-0 font-display text-display-sm leading-none xl:not-sr-only xl:mr-3 xl:border-r xl:border-hairline xl:pr-5">{title}</h1>
          <nav
            aria-label="Views"
            className="-mb-px flex min-w-0 flex-1 gap-1 overflow-x-auto py-2 [scrollbar-width:none] max-xl:pr-6 max-xl:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]"
          >
            {views.map((v, i) => {
              const current = i === place.view;
              return (
                <button
                  key={v.id}
                  type="button"
                  aria-current={current ? "page" : undefined}
                  onClick={() => showView(i)}
                  className={cn(
                    "flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors",
                    current ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <span className={cn("font-mono text-caption tabular-nums", current ? "text-background/70" : "text-muted-foreground")}>{i + 1}</span>
                  {v.title}
                </button>
              );
            })}
          </nav>
          <ThemeSwitch />
        </div>
      </div>

      <div className="xl:hidden">
        <Stepper key={view.id} view={view} activeStep={place.step} />
      </div>

      <div className="hidden min-h-0 flex-1 xl:flex">
        <section aria-label={`${view.title} diagram`} className={cn("relative min-w-0 flex-1 overflow-hidden", styles.dots)}>
          <div className="absolute top-3 right-5 left-5 flex h-8 items-center gap-1 text-ui">
            {trail.length > 1 ? (
              <nav aria-label="Zoom level" className="flex items-center gap-1">
                <Button variant="outline" size="sm" onClick={goUp}>
                  <ArrowLeft aria-hidden="true" />
                  {trail[0].title}
                </Button>
                <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span className="font-medium text-foreground" aria-current="location">
                  {trail[1].title}
                </span>
                {!onTour ? (
                  <Button variant="ghost" size="sm" className="ml-2" onClick={backToTour}>
                    Back to the tour
                  </Button>
                ) : null}
              </nav>
            ) : (
              <p className="truncate text-muted-foreground">{view.summary}</p>
            )}
          </div>
          <div className="absolute inset-x-5 top-14 bottom-12">
            <div className={cn("absolute inset-0", styles.board)}>
              <div
                className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
                style={
                  {
                    "--u": `min(calc(100cqw / ${view.width}), calc(100cqh / ${view.height}), 1.2px)`,
                    width: `calc(${view.width} * var(--u))`,
                    height: `calc(${view.height} * var(--u))`,
                  } as React.CSSProperties
                }
              >
                {flow && scene ? (
                  <FlowBoard
                    view={flow}
                    scene={scene}
                    routed={routed}
                    hops={hops}
                    lit={lit}
                    selected={selectedId}
                    runKey={runKey}
                    animate={animate}
                    motion={still ? "fade" : motion}
                    origin={origin}
                    onHop={onHop}
                    onPress={press}
                  />
                ) : view.kind === "sequence" ? (
                  <SequenceBoard
                    key={view.id}
                    view={view}
                    lit={seqLit}
                    selected={selectedId}
                    runKey={runKey}
                    animate={animate}
                    onHop={onHop}
                    onPress={press}
                  />
                ) : null}
              </div>
            </div>
          </div>
          <p className="absolute right-5 bottom-4 left-5 truncate text-caption text-muted-foreground">
            {flow ? "Select a box to read about it. Boxes with a + open into their parts." : "Read top to bottom. Select a column to read about it."}
          </p>
        </section>

        <aside className="flex min-h-0 w-80 shrink-0 flex-col border-l border-hairline bg-background 2xl:w-96">
          <div className="border-b border-hairline px-5 pt-4 pb-2">
            <p className="label-meta text-muted-foreground">Tour</p>
            <p className="mt-0.5 truncate text-sm font-medium">{view.tour}</p>
            <div className="mt-1 flex gap-1" role="group" aria-label="Steps">
              {view.steps.map((s, i) => (
                <button
                  key={s.title}
                  type="button"
                  aria-label={`Step ${i + 1}: ${s.title}`}
                  aria-current={i === place.step ? "step" : undefined}
                  onClick={() => {
                    setPlaying(false);
                    goTo({ ...place, step: i });
                  }}
                  className="group flex-1 py-2.5"
                >
                  <span
                    className={cn(
                      "block h-1 rounded-full transition-colors duration-150",
                      i < place.step ? "bg-foreground/60" : i === place.step ? "bg-foreground" : "bg-border group-hover:bg-foreground/30",
                    )}
                  />
                </button>
              ))}
            </div>
          </div>

          <div ref={notesRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-5" aria-live="polite">
            {selected ? (
              <PartNotes
                key={selected.id}
                title={selected.title}
                mono={selected.mono}
                detail={selected.detail}
                names={names}
                canShow={canShow}
                onShow={(id) => setSelectedId(id)}
                onBack={backToTour}
              />
            ) : (
              <StepNotes
                key={runKey}
                number={place.step + 1}
                total={view.steps.length}
                title={step.title}
                text={step.text}
                why={step.why}
                file={step.file}
                lines={lines}
                current={animate ? (currentHop >= 0 && currentHop < lines.length ? currentHop : null) : null}
              />
            )}
          </div>

          <div className="border-t border-hairline px-5 py-3">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="icon" aria-label="Previous step" disabled={place.step === 0} onClick={() => walk(-1)}>
                <ArrowLeft aria-hidden="true" />
              </Button>
              <Button variant="ember" size="icon" aria-label={playing ? "Pause the tour" : "Play the tour"} aria-pressed={playing} onClick={togglePlay}>
                {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Replay this step"
                title="Replay this step"
                disabled={still || lines.length === 0}
                onClick={() => {
                  setOverride(null);
                  setSelectedId(null);
                  setReplay((r) => r + 1);
                }}
              >
                <RotateCcw aria-hidden="true" />
              </Button>
              <Button variant="outline" className="min-w-0 flex-1 justify-between" disabled={atEnd} onClick={() => walk(1)}>
                <span className="truncate">{nextLabel}</span>
                <ArrowRight aria-hidden="true" />
              </Button>
            </div>
            <p className="mt-2.5 flex items-center gap-1.5 text-caption text-muted-foreground">
              <Kbd className="text-caption">←</Kbd>
              <Kbd className="text-caption">→</Kbd> step
              <Kbd className="ml-2 text-caption">Space</Kbd> play
              <Kbd className="ml-2 text-caption">Esc</Kbd> back
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
