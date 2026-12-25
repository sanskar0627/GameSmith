"use client";

import { Plus } from "lucide-react";
import { useEffect, useMemo, useRef, type CSSProperties } from "react";

import { cn } from "@/lib/utils";

import styles from "./architecture.module.css";
import { findWire, labelWidth, LABEL_FONT, LABEL_HEIGHT, pointAlong } from "./geometry";
import { ICONS } from "./icons";
import { steppedProgress, timeHops } from "./playback";
import type { FlowView, Hop, PartInfo, Placement, Point, RoutedWire, Scene } from "./types";

export const u = (n: number) => `calc(${n} * var(--u))`;

export const TITLE_FONT = 15;
export const ROLE_FONT = 14;
export const NOTE_FONT = 14;

export type Track = { points: Point[]; length: number; label: string };

export function useTracks(routed: RoutedWire[], hops: Hop[]): (Track & { wire: string; reverse: boolean })[] {
  return useMemo(
    () =>
      hops.flatMap((hop) => {
        const found = findWire(routed, hop.from, hop.to);
        if (!found) return [];
        const points = found.reverse ? [...found.wire.points].reverse() : found.wire.points;
        return [{ points, length: found.wire.length, label: hop.label, wire: found.wire.id, reverse: found.reverse }];
      }),
    [routed, hops],
  );
}

export function Packets({ tracks, runKey, width, onHop }: { tracks: Track[]; runKey: string; width: number; onHop: (index: number) => void }) {
  const refs = useRef<(SVGGElement | null)[]>([]);
  const hopRef = useRef(onHop);
  useEffect(() => {
    hopRef.current = onHop;
  }, [onHop]);
  useEffect(() => {
    const { timed, total } = timeHops(tracks.map((t) => t.length));
    const began = performance.now();
    let frame = 0;
    let reported = -1;
    const tick = (time: number) => {
      const now = time - began;
      let moving: number | null = null;
      tracks.forEach((track, i) => {
        const group = refs.current[i];
        if (!group) return;
        const progress = steppedProgress(timed[i], now);
        if (progress === null) {
          group.style.opacity = "0";
          return;
        }
        moving = i;
        const point = pointAlong(track.points, track.length * progress);
        group.setAttribute("transform", `translate(${point.x} ${point.y})`);
        const tag = group.querySelector<SVGGElement>("[data-tag]");
        if (tag) {
          const w = labelWidth(track.label);
          const dx = point.x + 12 + w > width - 4 ? -12 - w : 12;
          tag.setAttribute("transform", `translate(${dx} ${-LABEL_HEIGHT - 6})`);
        }
        group.style.opacity = "1";
      });
      const next = moving ?? (now > total ? tracks.length : reported);
      if (next !== reported) {
        reported = next;
        hopRef.current(next);
      }
      if (now <= total + 60) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [runKey, tracks, width]);

  return (
    <g aria-hidden="true">
      {tracks.map((track, i) => (
        <g key={`${runKey}-${i}`} ref={(el) => void (refs.current[i] = el)} style={{ opacity: 0 }}>
          <rect x={-5} y={-5} width={10} height={10} className="fill-ember" />
          <g data-tag="">
            <rect width={labelWidth(track.label)} height={LABEL_HEIGHT} rx={4} className="fill-foreground" />
            <text x={labelWidth(track.label) / 2} y={LABEL_HEIGHT / 2} dominantBaseline="central" textAnchor="middle" fontSize={LABEL_FONT} className="fill-background font-sans">
              {track.label}
            </text>
          </g>
        </g>
      ))}
    </g>
  );
}

const BAND_TONE = {
  plain: "bg-muted/45",
  frame: "border border-border bg-card/40",
  night: "dark border border-border bg-surface",
};

function PartButton({
  place,
  info,
  inside,
  selected,
  lit,
  dim,
  onPress,
}: {
  place: Placement;
  info: PartInfo;
  inside: number;
  selected: boolean;
  lit: boolean;
  dim: boolean;
  onPress: () => void;
}) {
  const Icon = ICONS[info.icon];
  const compact = place.h < 80;
  const stacked = !compact && place.w < 170;
  const context = place.tone === "context";
  const opens = info.expands && inside > 0;
  const label = `${info.title}: ${info.role}.${opens ? ` Opens ${inside} parts.` : " Shows details."}`;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      onClick={onPress}
      style={{ left: u(place.x), top: u(place.y), width: u(place.w), height: u(place.h), padding: u(compact ? 10 : 12) }}
      className={cn(
        "group absolute flex flex-col justify-center rounded-[10px] border text-left transition-[opacity,border-color,background-color,box-shadow] duration-300",
        place.tone === "night" ? "dark border-border bg-surface text-foreground" : context ? "border-hairline bg-background/70" : "border-border bg-card",
        lit && "border-foreground/55",
        selected && "border-foreground shadow-[inset_0_0_0_1px_var(--foreground)]",
        dim && "opacity-40",
        "hover:border-foreground/45",
      )}
    >
      <span className={cn("flex min-w-0", stacked ? "flex-col items-start" : "items-center")} style={{ gap: u(stacked ? 6 : 8) }}>
        <Icon
          aria-hidden="true"
          className={cn("shrink-0", context ? "text-muted-foreground" : lit || selected ? "text-ember-text" : "text-foreground/80")}
          style={{ width: u(compact ? 16 : 18), height: u(compact ? 16 : 18) }}
        />
        <span
          className={cn("block min-w-0 truncate font-medium", info.mono && "font-mono", context ? "text-muted-foreground" : "text-foreground")}
          style={{ fontSize: u(info.mono ? TITLE_FONT - 1 : TITLE_FONT), lineHeight: 1.25 }}
        >
          {info.title}
        </span>
      </span>
      {!context || place.h >= 80 ? (
        <span className="mt-[0.15em] block truncate text-muted-foreground" style={{ fontSize: u(ROLE_FONT), lineHeight: 1.3 }}>
          {info.role}
        </span>
      ) : null}
      {opens ? (
        <span
          aria-hidden="true"
          className="absolute grid place-items-center rounded-sm border border-border text-muted-foreground transition-colors group-hover:border-foreground/45 group-hover:text-foreground"
          style={{ top: u(8), right: u(8), width: u(20), height: u(20) }}
        >
          <Plus style={{ width: u(13), height: u(13) }} />
        </span>
      ) : null}
    </button>
  );
}

export function FlowBoard({
  view,
  scene,
  routed,
  hops,
  lit,
  selected,
  runKey,
  animate,
  motion,
  origin,
  onHop,
  onPress,
}: {
  view: FlowView;
  scene: Scene;
  routed: RoutedWire[];
  hops: Hop[];
  lit: Set<string>;
  selected: string | null;
  runKey: string;
  animate: boolean;
  motion: "in" | "out" | "fade";
  origin: string;
  onHop: (index: number) => void;
  onPress: (id: string) => void;
}) {
  const tracks = useTracks(routed, hops);
  const timing = useMemo(() => timeHops(tracks.map((t) => t.length)).timed, [tracks]);
  const firstUse = new Map<string, number>();
  tracks.forEach((t, i) => {
    if (!firstUse.has(t.wire)) firstUse.set(t.wire, i);
  });
  const focused = lit.size > 0;
  const childCount = (info: PartInfo) => view.scenes.find((s) => s.id === info.expands)?.parts.filter((p) => p.tone !== "context").length ?? 0;
  const groupInfo = scene.group ? view.parts[scene.group] : undefined;

  return (
    <div
      key={scene.id}
      className={cn("absolute inset-0", motion === "in" ? styles.zoomIn : motion === "out" ? styles.zoomOut : styles.fade)}
      style={{ transformOrigin: origin }}
    >
      {scene.bands.map((band) => {
        const isGroup = band.tone === "frame" || band.tone === "night";
        return (
          <div
            key={band.id}
            className={cn("absolute rounded-[10px]", BAND_TONE[band.tone ?? "plain"])}
            style={{ left: u(band.x), top: u(band.y), width: u(band.w), height: u(band.h) }}
          >
            {band.label ? (
              isGroup && groupInfo && scene.group ? (
                <button
                  type="button"
                  onClick={() => onPress(scene.group!)}
                  className="absolute font-medium text-muted-foreground transition-colors hover:text-foreground"
                  style={{ left: u(14), top: u(8), fontSize: u(NOTE_FONT) }}
                >
                  {band.label}
                </button>
              ) : (
                <span className="absolute font-medium text-muted-foreground" style={{ left: u(14), top: u(8), fontSize: u(NOTE_FONT) }}>
                  {band.label}
                </span>
              )
            ) : null}
          </div>
        );
      })}
      {(scene.notes ?? []).map((note) => (
        <span
          key={note.text}
          aria-hidden="true"
          className="absolute font-medium whitespace-nowrap text-muted-foreground"
          style={{ left: u(note.x), top: u(note.y - 16), fontSize: u(NOTE_FONT), lineHeight: u(20) }}
        >
          {note.text}
        </span>
      ))}
      <svg viewBox={`0 0 ${view.width} ${view.height}`} className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        {routed.map((wire) => {
          const hopIndex = firstUse.get(wire.id);
          const isLit = hopIndex !== undefined;
          const track = isLit ? tracks[hopIndex] : undefined;
          const timed = isLit ? timing[hopIndex] : undefined;
          const drawStyle =
            animate && track && timed
              ? ({
                  "--len": wire.length,
                  "--from": track.reverse ? -wire.length : wire.length,
                  "--delay": `${timed.start}ms`,
                  "--dur": `${timed.end - timed.start}ms`,
                } as CSSProperties)
              : undefined;
          return (
            <g key={wire.id} className={cn("transition-opacity duration-300", focused && !isLit && "opacity-30")}>
              <path d={wire.path} fill="none" strokeWidth={1.5} className="stroke-muted-foreground/45" />
              <path d={wire.head} className="fill-muted-foreground/60" />
              {wire.tail ? <path d={wire.tail} className="fill-muted-foreground/60" /> : null}
              {isLit ? (
                <>
                  <path
                    key={runKey}
                    d={wire.path}
                    fill="none"
                    strokeWidth={2.5}
                    className={cn("stroke-ember-text", drawStyle && styles.draw)}
                    style={drawStyle}
                  />
                  <path d={track?.reverse && wire.tail ? wire.tail : wire.head} className="fill-ember-text" />
                </>
              ) : null}
              {wire.label && wire.labelBox ? (
                <g>
                  <rect x={wire.labelBox.x} y={wire.labelBox.y} width={wire.labelBox.w} height={wire.labelBox.h} rx={4} className="fill-background" />
                  <text
                    x={wire.labelBox.x + wire.labelBox.w / 2}
                    y={wire.labelBox.y + wire.labelBox.h / 2}
                    dominantBaseline="central"
                    textAnchor="middle"
                    fontSize={LABEL_FONT}
                    className="fill-muted-foreground font-sans"
                  >
                    {wire.label}
                  </text>
                </g>
              ) : null}
            </g>
          );
        })}
      </svg>
      {scene.parts.map((place) => {
        const info = view.parts[place.id];
        return (
          <PartButton
            key={place.id}
            place={place}
            info={info}
            inside={childCount(info)}
            selected={selected === place.id}
            lit={lit.has(place.id)}
            dim={focused && !lit.has(place.id) && selected !== place.id}
            onPress={() => onPress(place.id)}
          />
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
