"use client";

import { useMemo, type CSSProperties } from "react";

import { cn } from "@/lib/utils";

import styles from "./architecture.module.css";
import { Packets, ROLE_FONT, TITLE_FONT, u, type Track } from "./flow-board";
import { arrowHead, LABEL_FONT, labelWidth } from "./geometry";
import { ICONS } from "./icons";
import { timeHops } from "./playback";
import type { Message, SequenceView } from "./types";

const FIRST_X = 172;
const ACTOR_W = 128;
const ACTOR_TOP = 16;
const ACTOR_H = 64;
const FIRST_ROW = 116;
const ROW = 27;
const PHASE_GAP = 12;

export function sequenceLayout(view: SequenceView) {
  const pitch = (view.width - 66 - FIRST_X) / Math.max(1, view.actors.length - 1);
  const centers = new Map(view.actors.map((a, i) => [a.id, FIRST_X + i * pitch]));
  const rows = new Map<string, number>();
  let y = FIRST_ROW;
  let phase = view.messages[0]?.phase;
  for (const message of view.messages) {
    if (message.phase !== phase) {
      y += PHASE_GAP;
      phase = message.phase;
    }
    rows.set(message.id, y);
    y += ROW;
  }
  const phases = view.phases.map((p) => {
    const ys = view.messages.filter((m) => m.phase === p.id).map((m) => rows.get(m.id)!);
    return { ...p, top: Math.min(...ys) - ROW + 6, bottom: Math.max(...ys) + 8 };
  });
  return { centers, rows, phases, pitch, bottom: y };
}

export function messagePoints(layout: ReturnType<typeof sequenceLayout>, message: Message) {
  const from = layout.centers.get(message.from)!;
  const to = layout.centers.get(message.to)!;
  const y = layout.rows.get(message.id)!;
  const dir = Math.sign(to - from);
  return [
    { x: from + dir * 4, y },
    { x: to - dir * 5, y },
  ];
}

export function SequenceBoard({
  view,
  lit,
  selected,
  runKey,
  animate,
  onHop,
  onPress,
}: {
  view: SequenceView;
  lit: string[];
  selected: string | null;
  runKey: string;
  animate: boolean;
  onHop: (index: number) => void;
  onPress: (id: string) => void;
}) {
  const layout = useMemo(() => sequenceLayout(view), [view]);
  const tracks: Track[] = useMemo(
    () =>
      lit.flatMap((id) => {
        const message = view.messages.find((m) => m.id === id);
        if (!message) return [];
        const points = messagePoints(layout, message);
        return [{ points, length: Math.abs(points[1].x - points[0].x), label: message.label }];
      }),
    [lit, view.messages, layout],
  );
  const timing = useMemo(() => timeHops(tracks.map((t) => t.length)).timed, [tracks]);
  const litActors = new Set(lit.flatMap((id) => view.messages.filter((m) => m.id === id).flatMap((m) => [m.from, m.to])));
  const focused = lit.length > 0;

  return (
    <div className={cn("absolute inset-0", styles.fade)}>
      {layout.phases.map((phase, i) => (
        <div
          key={phase.id}
          className={cn("absolute rounded-[10px]", i % 2 === 0 ? "bg-muted/45" : "")}
          style={{ left: u(8), top: u(phase.top), width: u(view.width - 16), height: u(phase.bottom - phase.top) }}
        >
          <span className="absolute font-medium text-muted-foreground" style={{ left: u(14), top: u(6), fontSize: u(14) }}>
            {phase.title}
          </span>
        </div>
      ))}
      <svg viewBox={`0 0 ${view.width} ${view.height}`} className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        {view.actors.map((actor) => {
          const x = layout.centers.get(actor.id)!;
          return (
            <line
              key={actor.id}
              x1={x}
              x2={x}
              y1={ACTOR_TOP + ACTOR_H + 4}
              y2={view.height - 12}
              strokeDasharray="3 5"
              strokeWidth={1.25}
              className={cn("stroke-muted-foreground/40 transition-opacity duration-300", focused && !litActors.has(actor.id) && "opacity-40")}
            />
          );
        })}
        {view.messages.map((message) => {
          const index = lit.indexOf(message.id);
          const isLit = index >= 0;
          const points = messagePoints(layout, message);
          const length = Math.abs(points[1].x - points[0].x);
          const timed = isLit ? timing[index] : undefined;
          const drawStyle =
            animate && timed
              ? ({ "--len": length, "--from": length, "--delay": `${timed.start}ms`, "--dur": `${timed.end - timed.start}ms` } as CSSProperties)
              : undefined;
          const mid = (points[0].x + points[1].x) / 2;
          const w = labelWidth(message.label);
          const d = `M${points[0].x} ${points[0].y}L${points[1].x} ${points[1].y}`;
          return (
            <g key={message.id} className={cn("transition-opacity duration-300", focused && !isLit && "opacity-30")}>
              <path d={d} strokeWidth={1.5} strokeDasharray={message.reply ? "5 4" : undefined} className="stroke-muted-foreground/60" fill="none" />
              <path d={arrowHead(points)} className="fill-muted-foreground/70" />
              {isLit ? (
                <>
                  <path key={runKey} d={d} strokeWidth={2.5} fill="none" className={cn("stroke-ember-text", drawStyle && styles.draw)} style={drawStyle} />
                  <path d={arrowHead(points)} className="fill-ember-text" />
                </>
              ) : null}
              <rect x={mid - w / 2} y={points[0].y - 22} width={w} height={19} rx={4} className="fill-background" />
              <text
                x={mid}
                y={points[0].y - 12.5}
                dominantBaseline="central"
                textAnchor="middle"
                fontSize={LABEL_FONT}
                className={cn("font-sans", isLit ? "fill-foreground font-medium" : "fill-muted-foreground")}
              >
                {message.label}
              </text>
                          </g>
          );
        })}
      </svg>
      {view.actors.map((actor) => {
        const Icon = ICONS[actor.icon];
        const x = layout.centers.get(actor.id)!;
        const isLit = litActors.has(actor.id);
        return (
          <button
            key={actor.id}
            type="button"
            aria-label={`${actor.title}: ${actor.role}. Shows details.`}
            aria-pressed={selected === actor.id}
            onClick={() => onPress(actor.id)}
            style={{ left: u(x - ACTOR_W / 2), top: u(ACTOR_TOP), width: u(ACTOR_W), height: u(ACTOR_H), padding: u(12) }}
            className={cn(
              "absolute flex flex-col justify-center rounded-[10px] border bg-card text-left transition-[opacity,border-color,box-shadow] duration-300 hover:border-foreground/45",
              actor.id === "sandbox" ? "dark bg-surface text-foreground border-border" : "border-border",
              isLit && "border-foreground/55",
              selected === actor.id && "border-foreground shadow-[inset_0_0_0_1px_var(--foreground)]",
              focused && !isLit && selected !== actor.id && "opacity-40",
            )}
          >
            <span className="flex items-center" style={{ gap: u(7) }}>
              <Icon aria-hidden="true" className={isLit ? "text-ember-text" : "text-foreground/80"} style={{ width: u(16), height: u(16) }} />
              <span className="truncate font-medium text-foreground" style={{ fontSize: u(TITLE_FONT), lineHeight: 1.25 }}>
                {actor.title}
              </span>
            </span>
            <span className="mt-[0.15em] block truncate text-muted-foreground" style={{ fontSize: u(ROLE_FONT), lineHeight: 1.3 }}>
              {actor.role}
            </span>
          </button>
        );
      })}
      {animate && tracks.length ? (
        <svg viewBox={`0 0 ${view.width} ${view.height}`} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
          <Packets tracks={tracks} runKey={runKey} width={view.width} onHop={onHop} />
        </svg>
      ) : null}
    </div>
  );
}
