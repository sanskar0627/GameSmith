"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { Board } from "./board";
import { Canvas } from "./canvas";
import { Panel } from "./panel";
import type { Sketch } from "./sketch";
import { addedAt, cameraTarget, clampStep, focusIds, parseHash, readingTime, START, toHash, visibleAt, type Place } from "./story";
import { useCamera } from "./use-camera";

const CHANGED = "arch-hash";

function listen(tell: () => void) {
  window.addEventListener("hashchange", tell);
  window.addEventListener(CHANGED, tell);
  return () => {
    window.removeEventListener("hashchange", tell);
    window.removeEventListener(CHANGED, tell);
  };
}

function writeHash(place: Place) {
  window.history.replaceState(window.history.state, "", toHash(place));
  window.dispatchEvent(new Event(CHANGED));
}

type Props = { boards: Board[]; sketches: Record<string, Sketch> };

export function Architecture({ boards, sketches }: Props) {
  const hash = useSyncExternalStore(listen, () => window.location.hash, () => "");
  const place = useMemo(() => (hash ? parseHash(hash, boards) : START), [hash, boards]);
  const board = boards.find((b) => b.id === place.board) ?? boards[0];
  const step = place.step;
  const whole = step < 0;
  const [openId, setOpenId] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [full, setFull] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);

  const visible = useMemo(() => visibleAt(board, step), [board, step]);
  const added = useMemo(() => addedAt(board, step), [board, step]);
  const focus = useMemo(() => focusIds(board, step), [board, step]);
  const path = whole ? [] : board.steps[step].path;
  const target = useMemo(() => cameraTarget(board, step), [board, step]);
  const pick = useCallback((width: number, height: number) => cameraTarget(board, step, width, height), [board, step]);
  const { box, handlers, world, zoom, fit, wasDrag } = useCamera(target, pick);

  const go = useCallback(
    (next: number, id = board.id) => {
      const target = boards.find((b) => b.id === id) ?? board;
      const to = clampStep(target, next);
      setOpenId(null);
      if (to === -1 && next > target.steps.length - 1) setAuto(false);
      writeHash({ board: target.id, step: to });
    },
    [board, boards],
  );

  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });

  useEffect(() => {
    if (!auto || whole || openId) return;
    const timer = window.setTimeout(() => {
      if (step >= board.steps.length - 1) setAuto(false);
      else goRef.current(step + 1);
    }, readingTime(board, step));
    return () => window.clearTimeout(timer);
  }, [auto, whole, openId, step, board]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el.closest("select, input, textarea, summary")) return;
      if (e.key === "Escape") {
        if (openId) setOpenId(null);
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        goRef.current(step + 1 > board.steps.length - 1 ? -1 : step + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (step >= 0) goRef.current(step - 1);
      } else if (/^[1-9]$/.test(e.key) && board.steps[Number(e.key) - 1]) {
        goRef.current(Number(e.key) - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, step, board]);

  useEffect(() => {
    const strip = tabs.current;
    const tab = strip?.querySelector<HTMLElement>(`[data-board="${board.id}"]`);
    if (!strip || !tab) return;
    const left = tab.offsetLeft - 8;
    const right = tab.offsetLeft + tab.offsetWidth + 32 - strip.clientWidth;
    if (strip.scrollLeft > left) strip.scrollLeft = left;
    else if (strip.scrollLeft < right) strip.scrollLeft = right;
  }, [board.id]);

  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void root.current?.requestFullscreen?.();
  };

  const open = (id: string) => {
    if (wasDrag()) return;
    setAuto(false);
    setOpenId((current) => (current === id ? null : id));
  };
  const node = openId ? (board.nodes.find((n) => n.id === openId) ?? null) : null;

  return (
    <div ref={root} className={`arch ${full ? "is-full" : ""}`}>
      <h1 className="sr-only">{boards[0].title}</h1>
      <div className="arch-stage">
        <div ref={tabs} className="arch-tabs" role="tablist" aria-label="Maps">
          {boards.map((b) => (
            <button
              key={b.id}
              type="button"
              role="tab"
              data-board={b.id}
              aria-selected={b.id === board.id}
              onClick={() => {
                if (b.id !== board.id) go(0, b.id);
              }}
            >
              {b.tab}
            </button>
          ))}
        </div>

        <div className="arch-zoom">
          <button type="button" onClick={() => zoom(1 / 1.25)} aria-label="Zoom out">
            <svg viewBox="0 0 20 20" aria-hidden="true" className="arch-icon">
              <path d="M4 10 H16" />
            </svg>
          </button>
          <button type="button" onClick={fit}>
            Fit
          </button>
          <button type="button" onClick={() => zoom(1.25)} aria-label="Zoom in">
            <svg viewBox="0 0 20 20" aria-hidden="true" className="arch-icon">
              <path d="M4 10 H16 M10 4 V16" />
            </svg>
          </button>
        </div>

        <div className="arch-actions">
          <button type="button" aria-pressed={whole} onClick={() => go(whole ? 0 : -1)}>
            Whole map
          </button>
          <button type="button" className="arch-full" onClick={toggleFull} aria-pressed={full} title={full ? "Exit full screen" : "Full screen"}>
            <svg viewBox="0 0 20 20" aria-hidden="true" className="arch-icon">
              <path d={full ? "M8 3 V8 H3 M12 3 V8 H17 M8 17 V12 H3 M12 17 V12 H17" : "M3 8 V3 H8 M12 3 H17 V8 M3 12 V17 H8 M17 12 V17 H12"} />
            </svg>
            <span className="sr-only">{full ? "Exit full screen" : "Full screen"}</span>
          </button>
        </div>
        <div ref={box} className="arch-canvas" {...handlers}>
          <svg className="arch-svg" role="group" aria-label={`${board.tab}: ${whole ? "the whole map" : board.steps[step].title}`}>
            <Canvas
              board={board}
              sketch={sketches[board.id]}
              visible={visible}
              added={added}
              path={path}
              focus={focus}
              open={openId}
              whole={whole}
              world={world}
              stepKey={`${board.id}-${step}`}
              onOpen={open}
            />
          </svg>
        </div>

      </div>

      <Panel board={board} step={step} node={node} auto={auto} onGo={(s) => go(s)} onAuto={() => setAuto((a) => !a)} onCloseNode={() => setOpenId(null)} />

      <div className="sr-only">
        {boards.map((b) => (
          <section key={b.id}>
            <h2>{b.tab}</h2>
            <p>{b.summary}</p>
            <ol>
              {b.steps.map((s) => (
                <li key={s.id}>
                  <h3>{s.title}</h3>
                  <p>{s.text.join(" ")}</p>
                  <p>
                    {s.whyNot.q} {s.whyNot.a}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </div>
  );
}
