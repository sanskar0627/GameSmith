"use client";

import { memo, useMemo, type KeyboardEvent } from "react";

import { cn } from "@/lib/utils";

import { pointAlong, tagObstacles, type Camera } from "./geometry";
import { numberHops } from "./playback";
import { Packets } from "./packets";
import type { Board, BoardNode, BoardZone, Hop, RoutedEdge } from "./types";

/**
 * Draws one board as SVG in the Ember on Bone style: card boxes with a
 * pixel kind tag, hairline edges, ember dither on whatever the current step
 * lights, and pixel-spark packets travelling the lit edges. Colors are theme
 * tokens, so Paper and Night both work without extra code.
 */

const KIND_LABEL: Record<BoardNode["kind"], string> = {
  client: "browser",
  service: "service",
  worker: "worker",
  store: "store",
  external: "outside",
  container: "sandbox",
  step: "step",
  table: "table",
};

const STRIP = 26;

export function DitherDefs() {
  return (
    <defs>
      {/* 25% ordered dither in ember: the brand texture for "lit". */}
      <pattern id="arch-dither-25" width="4" height="4" patternUnits="userSpaceOnUse">
        <rect width="1" height="1" className="fill-ember" />
        <rect x="2" y="2" width="1" height="1" className="fill-ember" />
        <rect x="2" y="0" width="1" height="1" className="fill-ember" />
        <rect x="0" y="2" width="1" height="1" className="fill-ember" />
      </pattern>
      <pattern id="arch-dither-12" width="6" height="6" patternUnits="userSpaceOnUse">
        <rect width="1.5" height="1.5" className="fill-foreground/25" />
        <rect x="3" y="3" width="1.5" height="1.5" className="fill-foreground/25" />
      </pattern>
      <pattern id="arch-grid" width="24" height="24" patternUnits="userSpaceOnUse">
        <rect width="1.4" height="1.4" className="fill-foreground/15" />
      </pattern>
    </defs>
  );
}

function Zone({ zone }: { zone: BoardZone }) {
  const night = zone.tone === "night";
  return (
    <g>
      <rect
        x={zone.x}
        y={zone.y}
        width={zone.w}
        height={zone.h}
        rx={10}
        className={cn(night ? "fill-bone-900 stroke-bone-700 dark:fill-black/60" : "fill-foreground/[0.025] stroke-border")}
        strokeWidth={1.25}
        strokeDasharray={zone.dashed ? "7 6" : undefined}
      />
      {night ? <rect x={zone.x} y={zone.y} width={zone.w} height={zone.h} rx={10} fill="url(#arch-dither-12)" opacity={0.6} /> : null}
      <text
        x={zone.x + 16}
        y={zone.y + 24}
        className={cn("font-pixel uppercase", night ? "fill-bone-400" : "fill-muted-foreground")}
        fontSize={13}
        letterSpacing="0.08em"
      >
        {zone.label}
      </text>
    </g>
  );
}

type NodeProps = {
  node: BoardNode;
  lit: boolean;
  dim: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
};

const NodeBox = memo(function NodeBox({ node, lit, dim, selected, onSelect }: NodeProps) {
  const { x, y, w, h } = node;
  const select = () => onSelect(node.id);
  const onKey = (event: KeyboardEvent<SVGGElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      select();
    }
  };
  // The name comes from the box's own text (kind, title, lines), so what a
  // screen reader says matches what is on screen; the longer note is the description.
  const descId = `node-about-${node.id}`;
  return (
    <g
      role="button"
      tabIndex={0}
      aria-describedby={descId}
      aria-pressed={selected}
      data-node={node.id}
      onClick={select}
      onKeyDown={onKey}
      className={cn(
        "group cursor-pointer outline-none transition-opacity duration-300 motion-reduce:transition-none",
        dim && "opacity-35",
      )}
    >
      <desc id={descId}>{node.about}</desc>
      {/* Focus and selection ring */}
      <rect
        x={x - 5}
        y={y - 5}
        width={w + 10}
        height={h + 10}
        rx={10}
        fill="none"
        strokeWidth={2.5}
        className={cn("stroke-ring opacity-0 group-focus-visible:opacity-100", selected && "opacity-100")}
      />
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={6}
        className={cn("fill-card", lit && !dim ? "stroke-foreground" : "stroke-border", "group-hover:stroke-foreground")}
        strokeWidth={lit && !dim ? 1.6 : 1.25}
        strokeDasharray={node.planned ? "7 5" : undefined}
      />
      {lit && !dim ? (
        <rect x={x + 1} y={y + 1} width={w - 2} height={STRIP} rx={5} fill="url(#arch-dither-25)" className="pointer-events-none" />
      ) : null}
      <line x1={x} x2={x + w} y1={y + STRIP} y2={y + STRIP} className="stroke-hairline" strokeWidth={1} />
      <text
        x={x + 12}
        y={y + 17.5}
        className={cn("font-pixel uppercase", lit && !dim ? "fill-ember-text" : "fill-muted-foreground")}
        fontSize={12}
        letterSpacing="0.08em"
      >
        {node.kind === "table" ? "table" : KIND_LABEL[node.kind]}
      </text>
      {node.planned ? (
        <g>
          <rect x={x + w - 74} y={y + 6} width={64} height={15} rx={2} className="fill-ember-soft stroke-ember-text/40" strokeWidth={1} />
          <text x={x + w - 42} y={y + 17} textAnchor="middle" className="fill-ember-text font-pixel uppercase" fontSize={10} letterSpacing="0.06em">
            planned
          </text>
        </g>
      ) : null}
      {node.columns ? <TableBody node={node} /> : <NodeText node={node} />}
    </g>
  );
});

function NodeText({ node }: { node: BoardNode }) {
  const { x, y } = node;
  return (
    <>
      <text x={x + 14} y={y + STRIP + 27} className="fill-foreground font-sans" fontSize={20} fontWeight={600}>
        {node.title}
      </text>
      {(node.lines ?? []).map((line, i) => (
        <text key={line} x={x + 14} y={y + STRIP + 51 + i * 20} className="fill-muted-foreground font-sans" fontSize={15}>
          {line}
        </text>
      ))}
    </>
  );
}

export const TABLE_ROW = 19;
export const TABLE_TOP = STRIP + 34;

function TableBody({ node }: { node: BoardNode }) {
  const { x, y, w } = node;
  return (
    <>
      <text x={x + 12} y={y + STRIP + 22} className="fill-foreground font-mono" fontSize={17} fontWeight={600}>
        {node.title}
      </text>
      {(node.columns ?? []).map((column, i) => {
        const rowY = y + TABLE_TOP + i * TABLE_ROW + 13;
        return (
          <g key={column.name}>
            {column.key ? (
              <text x={x + 12} y={rowY} className="fill-ember-text font-pixel uppercase" fontSize={9.5} letterSpacing="0.04em">
                {column.key}
              </text>
            ) : null}
            <text x={x + 36} y={rowY} className="fill-foreground font-mono" fontSize={13.5}>
              {column.name}
            </text>
            <text x={x + w - 12} y={rowY} textAnchor="end" className="fill-muted-foreground font-mono" fontSize={12.5}>
              {column.type}
            </text>
          </g>
        );
      })}
    </>
  );
}

const LABEL_CHAR = 7.9;

function EdgeLine({ edge, active, faded, hideLabel }: { edge: RoutedEdge; active: boolean; faded: boolean; hideLabel: boolean }) {
  return (
    <g className="transition-opacity duration-300 motion-reduce:transition-none" opacity={active ? 1 : faded ? 0.28 : 1}>
      <path
        d={edge.path}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={active ? "stroke-ember" : "stroke-muted-foreground/70"}
        strokeWidth={active ? 2.4 : 1.3}
      />
      <path
        d={edge.head}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={active ? "stroke-ember" : "stroke-muted-foreground/70"}
        strokeWidth={active ? 2.4 : 1.3}
      />
      {edge.label && !hideLabel ? (
        <g transform={`translate(${edge.labelPoint.x} ${edge.labelPoint.y})`}>
          <rect
            x={-(edge.label.length * LABEL_CHAR + 12) / 2}
            y={-11}
            width={edge.label.length * LABEL_CHAR + 12}
            height={21}
            rx={3}
            className={active ? "fill-background stroke-ember" : "fill-background stroke-border"}
            strokeWidth={1}
          />
          <text y={4.5} textAnchor="middle" className={cn("font-mono", active ? "fill-ember-text" : "fill-muted-foreground")} fontSize={13}>
            {edge.label}
          </text>
        </g>
      ) : null}
    </g>
  );
}

export type BoardViewProps = {
  board: Board;
  edges: RoutedEdge[];
  hops: Hop[];
  lit: { edges: Set<string>; nodes: Set<string>; isLit: (id: string) => boolean };
  camera: Camera;
  view: { width: number; height: number };
  playing: boolean;
  still: boolean;
  speed: number;
  /** Changes whenever the step changes, to restart packets. */
  stepKey: string;
  selected: string | null;
  onSelect: (id: string) => void;
  label: string;
  /** Number the trips (when the narration lists matching moves). */
  numbered: boolean;
  onTrip?: (hop: number | null) => void;
};

export function BoardView({ board, edges, hops, lit, camera, view, playing, still, speed, stepKey, selected, onSelect, label, numbered, onTrip }: BoardViewProps) {
  const focused = lit.nodes.size > 0;
  const numbers = numberHops(hops);
  const showNumbers = numbered && numbers.at(-1)! > 1;
  // A packet's tag says more than the edge's own label; show one, not both.
  const tagged = new Set(hops.filter((h) => h.label).map((h) => h.edge));
  const byId = useMemo(() => new Map(edges.map((edge) => [edge.id, edge])), [edges]);
  const obstacles = useMemo(() => tagObstacles(board.nodes), [board.nodes]);
  return (
    <svg
      viewBox={`0 0 ${view.width} ${view.height}`}
      className="block size-full touch-pan-y select-none"
      role="group"
      aria-label={label}
    >
      <DitherDefs />
      <rect width={view.width} height={view.height} fill="url(#arch-grid)" />
      <g
        className="transition-transform duration-700 ease-[var(--ease-forge)] motion-reduce:transition-none"
        style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})` }}
      >
        <g key={board.id}>
          {(board.zones ?? []).map((zone) => (
            <Zone key={zone.id} zone={zone} />
          ))}
          {edges.map((edge) =>
            edge.quiet && !lit.edges.has(edge.id) ? null : (
              <EdgeLine
                key={edge.id}
                edge={edge}
                active={lit.edges.has(edge.id)}
                faded={focused && !lit.edges.has(edge.id)}
                hideLabel={tagged.has(edge.id)}
              />
            ),
          )}
          {board.nodes.map((node) => (
            <NodeBox
              key={node.id}
              node={node}
              lit={focused && lit.isLit(node.id)}
              dim={focused && !lit.isLit(node.id)}
              selected={selected === node.id}
              onSelect={onSelect}
            />
          ))}
          {showNumbers
            ? hops.map(({ edge }, i) => {
                const routed = byId.get(edge);
                if (!routed || (i > 0 && hops[i].together)) return null;
                const lead = Math.min(26, routed.length / 3);
                const at = pointAlong(routed.points, hops[i].back ? routed.length - lead : lead);
                return (
                  <g key={`${edge}-${i}`} transform={`translate(${at.x - 9} ${at.y - 9})`} aria-hidden="true">
                    <rect width={18} height={18} rx={2} className="fill-foreground" />
                    <text x={9} y={13} textAnchor="middle" className="fill-background font-pixel" fontSize={12}>
                      {numbers[i]}
                    </text>
                  </g>
                );
              })
            : null}
          <Packets key={stepKey} hops={hops} edges={byId} playing={playing} still={still} speed={speed} obstacles={obstacles} onTrip={onTrip} />
        </g>
      </g>
    </svg>
  );
}
