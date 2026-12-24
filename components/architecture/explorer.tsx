"use client";

import { ArrowLeft, ArrowRight, Maximize2, Minimize2, Moon, Pause, Play, Sun } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useTheme } from "@/components/theme/theme";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

import { BoardView } from "./board-view";
import { aimCamera, clampCamera, routeBoard } from "./geometry";
import { NodeNotes, StepNotes } from "./notes";
import {
  SPEEDS,
  findActive,
  firstStoryOf,
  focusArea,
  fromHash,
  move,
  readingTime,
  toHash,
  tripArea,
  type Place,
  type Speed,
} from "./playback";
import type { Board, Hop, RoutedEdge, Story } from "./types";

/**
 * The /architecture explorer: board tabs, the drawing, and a narration
 * panel that plays each board's stories step by step.
 *
 * Keys: Left/Right step, Space play/pause, 1-9 pick a board, Escape closes
 * a box's notes. Steps are deep-linkable (#story-step).
 */

const STILL_QUERY = "(prefers-reduced-motion: reduce)";
const NO_HOPS: Hop[] = [];
const NO_EDGES: RoutedEdge[] = [];
/** Below this scale the whole board is too small to read, so the camera follows the story. */
const READABLE_SCALE = 0.75;
/** Below this scale (phones), the camera also rides along with each packet trip. */
const TRIP_SCALE = 0.55;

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

function useViewSize() {
  const ref = useRef<HTMLElement>(null);
  const [view, setView] = useState({ width: 1000, height: 680 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setView({ width: Math.round(width), height: Math.round(height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, view };
}

function ThemeSwitch() {
  const [theme, setTheme] = useTheme();
  // "system" resolves against the media query; the class on <html> is the truth.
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

export function Explorer({ title, boards, stories }: { title: string; boards: Board[]; stories: Story[] }) {
  const [place, setPlace] = useState<Place>({ story: 0, step: 0 });
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [wholeMap, setWholeMap] = useState(false);
  const [trip, setTrip] = useState<{ key: string; hop: number | null }>({ key: "", hop: null });
  const still = useReducedMotion();
  const { ref: canvasRef, view } = useViewSize();
  const notesRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLElement>(null);

  const routed = useMemo(() => new Map(boards.map((b) => [b.id, routeBoard(b)])), [boards]);
  const story = stories[place.story];
  const step = story.steps[place.step];
  const board = boards.find((b) => b.id === story.board) ?? boards[0];
  const edges = routed.get(board.id) ?? NO_EDGES;
  const boardStories = stories.map((s, index) => ({ ...s, index })).filter((s) => s.board === board.id);
  const node = selected ? board.nodes.find((n) => n.id === selected) : undefined;

  const hops = step.hops ?? NO_HOPS;
  const lit = useMemo(() => findActive(edges, step), [edges, step]);
  const fit = Math.min((view.width - 40) / board.width, (view.height - 40) / board.height);
  const canFollow = fit < READABLE_SCALE;
  const follows = canFollow && !wholeMap;
  const stepKey = `${place.story}-${place.step}`;
  const tripHop = trip.key === stepKey ? trip.hop : null;
  const onTrip = useCallback((hop: number | null) => setTrip({ key: stepKey, hop }), [stepKey]);
  const camera = useMemo(() => {
    const aim = () => {
      if (node && follows) return aimCamera(node, view, 1);
      const area = follows ? focusArea(board, edges, step) : { x: 0, y: 0, w: board.width, h: board.height };
      // Capped below 1 so a small focus keeps its neighbours in view.
      const overview = aimCamera(area, view, follows ? 0.78 : 1);
      if (!follows || tripHop === null || overview.scale >= TRIP_SCALE) return overview;
      const ride = tripArea(board, edges, hops, tripHop);
      return ride ? aimCamera(ride, view, 0.8) : overview;
    };
    return clampCamera(aim(), board, view);
  }, [board, edges, step, view, follows, node, tripHop, hops]);

  const atStoryEnd = place.step === story.steps.length - 1;
  const nextStory = stories[place.story + 1];
  const isFirst = place.story === 0 && place.step === 0;
  const isLast = atStoryEnd && !nextStory;

  const goTo = useCallback(
    (next: Place) => {
      setPlace(next);
      setSelected(null);
      notesRef.current?.scrollTo({ top: 0 });
      window.history.replaceState(null, "", toHash(stories, next));
    },
    [stories],
  );

  const walk = useCallback(
    (by: 1 | -1) => {
      setPlaying(false);
      goTo(move(stories, place, by));
    },
    [goTo, place, stories],
  );

  const showBoard = useCallback(
    (id: string) => {
      setPlaying(false);
      goTo({ story: firstStoryOf(stories, id), step: 0 });
    },
    [goTo, stories],
  );

  // Keep the current board's tab visible when the tab row scrolls (phones).
  useEffect(() => {
    tabsRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [board.id]);

  // Deep links: #story-step.
  useEffect(() => {
    const read = () => {
      const linked = fromHash(stories, window.location.hash);
      if (linked) {
        setPlace(linked);
        setSelected(null);
      }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [stories]);

  // Auto-advance while playing; keeps going through the board's stories.
  useEffect(() => {
    if (!playing || selected) return;
    const timer = setTimeout(() => {
      const next = move(stories, place, 1);
      const sameBoard = stories[next.story].board === story.board;
      if ((next.story === place.story && next.step === place.step) || !sameBoard) setPlaying(false);
      else goTo(next);
    }, readingTime(step, speed));
    return () => clearTimeout(timer);
  }, [playing, selected, place, step, speed, stories, story.board, goTo]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (!target?.closest("[data-architecture]") && target !== document.body) return;
      const number = Number(event.key);
      if (event.key === "ArrowRight") walk(1);
      else if (event.key === "ArrowLeft") walk(-1);
      else if (event.key === "Escape") setSelected(null);
      else if (event.key === " " && !target?.closest("a, button, [role='button']")) setPlaying((p) => !p);
      else if (Number.isInteger(number) && number >= 1 && boards[number - 1]) showBoard(boards[number - 1].id);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [walk, showBoard, boards]);

  const togglePlay = () => {
    if (!playing && atStoryEnd) goTo({ ...place, step: 0 });
    setPlaying(!playing);
  };

  const cycleSpeed = () => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]);

  const nextLabel = atStoryEnd
    ? nextStory
      ? `Next: ${nextStory.title}`
      : "That was the last story"
    : `Next: ${story.steps[place.step + 1].title}`;

  return (
    <div data-architecture className="flex flex-1 flex-col lg:h-[calc(100svh-3.5rem)] lg:min-h-[620px]">
      {/* Board tabs */}
      <div className="border-b border-hairline">
        <div className="flex items-center gap-2 px-3 sm:px-5">
          <h1 className="sr-only shrink-0 font-display text-[22px] leading-none xl:not-sr-only xl:mr-4 xl:border-r xl:border-hairline xl:pr-5">
            {title}
          </h1>
          <nav ref={tabsRef} aria-label="Boards" className="-mb-px flex min-w-0 flex-1 gap-1 overflow-x-auto py-2 [scrollbar-width:none] max-lg:pr-6 max-lg:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]">
            {boards.map((b, i) => {
              const current = b.id === board.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  aria-current={current ? "page" : undefined}
                  title={b.summary}
                  onClick={() => showBoard(b.id)}
                  className={cn(
                    "flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors",
                    current ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <span className={cn("font-pixel text-[11px]", current ? "text-ember" : "text-ember-text")}>{i + 1}</span>
                  {b.title}
                </button>
              );
            })}
          </nav>
          <div className="flex shrink-0 items-center gap-1">
            {canFollow ? (
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={wholeMap}
                onClick={() => setWholeMap(!wholeMap)}
                title={wholeMap ? "Follow the story" : "Show the whole board"}
              >
                {wholeMap ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
                <span className="hidden sm:inline">{wholeMap ? "Follow" : "Whole board"}</span>
              </Button>
            ) : null}
            <ThemeSwitch />
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section
          ref={canvasRef}
          id="architecture-canvas"
          aria-label={`${board.title} board`}
          className="sticky top-14 z-10 h-[50svh] shrink-0 overflow-hidden border-b border-hairline bg-background lg:relative lg:top-0 lg:h-auto lg:min-w-0 lg:flex-1 lg:border-b-0"
        >
          {/* Out of flow on purpose: the SVG must follow the section's size, never set it,
              or a window that shrinks after growing keeps the old, taller board. */}
          <div className="absolute inset-0">
            <BoardView
              board={board}
              edges={edges}
              hops={hops}
              lit={lit}
              camera={camera}
              view={view}
              playing={playing}
              still={still}
              speed={speed}
              stepKey={stepKey}
              onTrip={onTrip}
              selected={selected}
              onSelect={(id) => {
                setPlaying(false);
                setSelected((current) => (current === id ? null : id));
                notesRef.current?.scrollTo({ top: 0 });
              }}
              label={`${board.title}: ${board.summary} Each box is a button that opens its notes.`}
              numbered={(step.moves?.length ?? 0) > 1}
            />
          </div>
          <p className="pointer-events-none absolute top-3 left-4 hidden max-w-[75%] rounded-sm bg-background/90 px-2 py-1 text-[12.5px] leading-snug text-muted-foreground sm:block">
            <span className="label-pixel mr-2 text-foreground">{board.title}</span>
            {board.summary}
          </p>
        </section>

        <aside className="flex min-h-0 flex-col border-hairline lg:w-[26rem] lg:shrink-0 lg:border-l">
          <div className="border-b border-hairline px-5 pt-4 pb-3">
            <p className="label-pixel text-ember-text">Stories on this board</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {boardStories.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-current={s.index === place.story ? "true" : undefined}
                  onClick={() => {
                    setPlaying(false);
                    goTo({ story: s.index, step: 0 });
                  }}
                  className={cn(
                    "rounded-sm border px-2 py-1 text-left text-[13px] transition-colors",
                    s.index === place.story
                      ? "border-foreground bg-foreground text-background"
                      : "border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground",
                  )}
                >
                  {s.title}
                  <span className="ml-1.5 font-pixel text-[10px] opacity-70">{s.steps.length}</span>
                </button>
              ))}
            </div>
            <div className="mt-1.5 flex gap-1" role="group" aria-label="Steps">
              {story.steps.map((s, i) => (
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
                      "block h-1.5 transition-colors",
                      i < place.step ? "bg-foreground/70" : i === place.step ? "bg-ember" : "bg-border group-hover:bg-foreground/30",
                    )}
                  />
                </button>
              ))}
            </div>
          </div>

          <div ref={notesRef} className="min-h-0 flex-1 px-5 py-5 lg:overflow-y-auto" aria-live="polite" aria-atomic="true">
            {node ? (
              <NodeNotes key={node.id} node={node} onClose={() => setSelected(null)} />
            ) : (
              <StepNotes key={`${place.story}-${place.step}`} step={step} number={place.step + 1} total={story.steps.length} />
            )}
          </div>

          <div className="sticky bottom-0 border-t border-hairline bg-background px-5 py-3">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="icon" aria-label="Previous step" disabled={isFirst} onClick={() => walk(-1)}>
                <ArrowLeft aria-hidden="true" />
              </Button>
              <Button variant="ember" size="icon" aria-label={playing ? "Pause" : "Play"} aria-pressed={playing} onClick={togglePlay}>
                {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8 w-12 font-pixel text-[11px]"
                aria-label={`Playback speed ${speed}x. Change speed`}
                onClick={cycleSpeed}
              >
                {speed}x
              </Button>
              <Button className="min-w-0 flex-1 justify-between" disabled={isLast} onClick={() => walk(1)}>
                <span className="truncate">{nextLabel}</span>
                <ArrowRight aria-hidden="true" />
              </Button>
            </div>
            <p className="mt-2.5 hidden items-center gap-1.5 text-[12px] text-muted-foreground lg:flex">
              <Kbd>←</Kbd>
              <Kbd>→</Kbd> step
              <Kbd className="ml-2">Space</Kbd> play
              <Kbd className="ml-2">1</Kbd>-<Kbd>{boards.length}</Kbd> board
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
