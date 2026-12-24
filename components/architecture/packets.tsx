"use client";

import { useEffect, useRef } from "react";

import { type Area, placeTag, pointAlong, tagBox } from "./geometry";
import { hopProgress, restingProgress, timeHops } from "./playback";
import type { Hop, RoutedEdge } from "./types";

/**
 * Pixel sparks travelling along a step's edges. Positions come from the
 * routed polyline (pure geometry), moved in whole steps like a sprite.
 *
 * - playing: the trips loop until the step changes.
 * - paused: the trips run once, then every packet rests mid-edge with its tag.
 * - reduced motion: no travel at all, packets rest mid-edge from the start.
 */

// The 7x7 spark from components/brand/spark.tsx, centered on 0,0.
const SPARK = "M-1.5 -1.5h3v3h-3zM-2.5 -0.5h1v1h-1zM1.5 -0.5h1v1h-1zM-0.5 -2.5h1v1h-1zM-0.5 1.5h1v1h-1zM-3.5 -0.5h1v1h-1zM2.5 -0.5h1v1h-1zM-0.5 -3.5h1v1h-1zM-0.5 2.5h1v1h-1z";
function Tag({ label, tagRef }: { label: string; tagRef: (node: SVGGElement | null) => void }) {
  const { x, y, w: width } = tagBox(label, { x: 0, y: 0 });
  return (
    <g ref={tagRef} transform={`translate(${x} ${y})`}>
      <rect width={width} height={22} rx={3} className="fill-background stroke-ember" strokeWidth={1.5} />
      <text x={width / 2} y={15.5} textAnchor="middle" className="fill-foreground font-mono" fontSize={13} fontWeight={500}>
        {label}
      </text>
    </g>
  );
}

export function Packets({
  hops,
  edges,
  playing,
  still,
  speed,
  obstacles,
  onTrip,
}: {
  hops: Hop[];
  edges: Map<string, RoutedEdge>;
  playing: boolean;
  still: boolean;
  speed: number;
  /** Box areas a resting tag should avoid covering (see tagObstacles). */
  obstacles?: Area[];
  /** Which hop group is travelling (null when packets rest). Used by the phone camera. */
  onTrip?: (hop: number | null) => void;
}) {
  const refs = useRef<(SVGGElement | null)[]>([]);
  const tagRefs = useRef<(SVGGElement | null)[]>([]);

  useEffect(() => {
    const usable = hops.map((hop) => edges.get(hop.edge));
    const place = (index: number, progress: number | null, resting = false) => {
      const node = refs.current[index];
      const edge = usable[index];
      if (!node || !edge) return;
      if (progress === null) {
        node.style.opacity = "0";
        return;
      }
      const at = pointAlong(edge.points, edge.length * (hops[index].back ? 1 - progress : progress));
      node.setAttribute("transform", `translate(${at.x} ${at.y})`);
      node.style.opacity = "1";
      // A travelling tag rides above its packet; a resting one moves off any box it would cover.
      const tag = tagRefs.current[index];
      const label = hops[index].label;
      if (tag && label) {
        const box = resting && obstacles ? placeTag(label, at, obstacles) : tagBox(label, at);
        tag.setAttribute("transform", `translate(${box.x - at.x} ${box.y - at.y})`);
      }
    };
    const resting = restingProgress(hops);
    const rest = () => hops.forEach((hop, i) => place(i, hop.back ? 1 - resting[i] : resting[i], true));

    if (still || hops.length === 0) {
      rest();
      onTrip?.(null);
      return;
    }

    const { timed, total } = timeHops(hops, (id) => edges.get(id)?.length ?? 0, speed);
    const travel = total - 1; // last hop's end, without the rest pause
    let frame = 0;
    let startedAt: number | undefined;
    let trip = -2;
    const report = (next: number | null) => {
      if ((next ?? -1) === trip) return;
      trip = next ?? -1;
      onTrip?.(next);
    };
    const draw = (now: number) => {
      startedAt ??= now;
      const elapsed = now - startedAt;
      if (!playing && elapsed > travel) {
        rest();
        report(null);
        return;
      }
      const time = playing ? elapsed % total : elapsed;
      timed.forEach((hop, i) => place(i, hopProgress(hop, time)));
      const latest = timed.findLastIndex(({ start }) => start <= time);
      report(time > travel ? null : latest);
      frame = requestAnimationFrame(draw);
    };
    hops.forEach((_, i) => place(i, null));
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [hops, edges, playing, still, speed, onTrip, obstacles]);

  return (
    <g pointerEvents="none" aria-hidden="true">
      {hops.map((hop, i) => (
        <g
          key={`${hop.edge}-${i}`}
          ref={(node) => {
            refs.current[i] = node;
          }}
          style={{ opacity: 0 }}
        >
          <rect x={-9} y={-9} width={18} height={18} rx={2} className="fill-background stroke-ember" strokeWidth={1.5} />
          <path d={SPARK} transform="scale(2)" className="fill-ember" shapeRendering="crispEdges" />
          {hop.label ? (
            <Tag
              label={hop.label}
              tagRef={(node) => {
                tagRefs.current[i] = node;
              }}
            />
          ) : null}
        </g>
      ))}
    </g>
  );
}
