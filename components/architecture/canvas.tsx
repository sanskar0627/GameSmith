"use client";

import type { CSSProperties, KeyboardEvent } from "react";

import { BAR_LABEL_AT, badgePoint, labelPoint, NUMBERS_LINE, NUMBERS_TOP, SUB_SIZE, type Board, type BoardNode } from "./board";
import type { Sketch } from "./sketch";

type Props = {
  board: Board;
  sketch: Sketch;
  visible: Set<string>;
  added: Set<string>;
  path: string[];
  focus: Set<string>;
  open: string | null;
  whole: boolean;
  world: CSSProperties;
  stepKey: string;
  onOpen: (id: string) => void;
};

function NodeText({ node }: { node: BoardNode }) {
  if (node.shape === "person") {
    return (
      <text className="arch-name" x={node.x + 92} y={node.y + 40}>
        {node.title}
      </text>
    );
  }
  if (node.shape === "bar") {
    const cx = node.x + node.w / 2;
    const cy = node.y + BAR_LABEL_AT;
    return (
      <text className="arch-name" textAnchor="middle" x={cx} y={cy + 9} transform={`rotate(-90 ${cx} ${cy})`}>
        {node.title}
      </text>
    );
  }
  const cx = node.x + node.w / 2;
  const lift = node.shape === "cylinder" ? 8 : 0;
  const cy = node.y + node.h / 2 + lift;
  if (!node.sub) {
    return (
      <text className="arch-name" textAnchor="middle" x={cx} y={cy + 9}>
        {node.title}
      </text>
    );
  }
  return (
    <>
      <text className="arch-name" textAnchor="middle" x={cx} y={cy - 2}>
        {node.title}
      </text>
      <text className="arch-sub" textAnchor="middle" x={cx} y={cy + SUB_SIZE + 6}>
        {node.sub}
      </text>
    </>
  );
}

export function Canvas({ board, sketch, visible, added, path, focus, open, whole, world, stepKey, onOpen }: Props) {
  const nodes = new Map(board.nodes.map((n) => [n.id, n]));
  const hot = new Set(path);
  const order = new Map([...added].map((id, i) => [id, i]));
  const press = (id: string) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      onOpen(id);
    }
  };

  return (
    <g className="arch-world" style={world}>
      {whole && (
        <g className="arch-note" aria-hidden="true">
          <path className="arch-note-fill" d={sketch.note.area} />
          {sketch.note.lines.map((d) => (
            <path key={d} className="arch-note-line" d={d} />
          ))}
          <text className="arch-note-title" x={board.note.x + 22} y={board.note.y + 42}>
            Three ideas behind it
          </text>
          {board.ideas.map((idea, i) => {
            const [first, second] = idea.split("|");
            return (
              <text key={idea} className="arch-note-text" x={board.note.x + 22} y={board.note.y + 90 + i * 62}>
                <tspan>{first}</tspan>
                <tspan x={board.note.x + 22} dy={25}>
                  {second}
                </tspan>
              </text>
            );
          })}
        </g>
      )}

      {whole && board.numbers && sketch.numbers && (
        <g className="arch-note is-numbers" aria-hidden="true">
          <path className="arch-note-fill" d={sketch.numbers.area} />
          {sketch.numbers.lines.map((d) => (
            <path key={d} className="arch-note-line" d={d} />
          ))}
          <text className="arch-note-title" x={board.numbers.at.x + 22} y={board.numbers.at.y + 42}>
            {board.numbers.title}
          </text>
          {board.numbers.lines.map((line, i) => (
            <text key={line} className="arch-note-text" x={board.numbers!.at.x + 22} y={board.numbers!.at.y + NUMBERS_TOP + i * NUMBERS_LINE}>
              {line}
            </text>
          ))}
        </g>
      )}

      {board.frames
        .filter((f) => visible.has(f.id))
        .map((f) => {
          const left = f.corner.endsWith("left");
          const top = f.corner.startsWith("top");
          return (
            <g key={f.id} className={`arch-frame ${added.has(f.id) ? "is-new" : ""}`} aria-hidden="true">
              <path d={sketch.frames[f.id]} pathLength={1} />
              <text x={left ? f.x + 18 : f.x + f.w - 18} y={top ? f.y + 32 : f.y + f.h - 16} textAnchor={left ? "start" : "end"}>
                {f.title}
              </text>
            </g>
          );
        })}

      {board.edges
        .filter((e) => visible.has(e.id))
        .map((e) => {
          const [lx, ly] = labelPoint(e, nodes);
          return (
            <g key={e.id} className={`arch-edge ${hot.has(e.id) ? "is-hot" : whole ? "" : "is-quiet"} ${added.has(e.id) ? "is-new" : ""}`} aria-hidden="true">
              {sketch.edges[e.id].line.map((d) => (
                <path key={d} className="arch-stroke" pathLength={1} d={d} />
              ))}
              {sketch.edges[e.id].heads.map((d) => (
                <path key={d} className="arch-head" d={d} />
              ))}
              {e.label && (
                <text className="arch-label" textAnchor="middle" x={lx} y={ly}>
                  {e.label}
                </text>
              )}
            </g>
          );
        })}

      {path.map((id, i) => {
        const edge = board.edges.find((e) => e.id === id);
        if (!edge || !visible.has(id)) return null;
        const [bx, by] = badgePoint(edge, nodes);
        const delay = { "--i": i } as CSSProperties;
        return (
          <g key={`${stepKey}-${id}`} className="arch-trip" style={delay} aria-hidden="true">
            <path className="arch-trip-line" pathLength={1} d={sketch.edges[id].motion} />
            <circle className="arch-trip-dot" r={7}>
              <animateMotion dur="1.6s" begin={`${0.5 + i * 0.6}s`} repeatCount="indefinite" path={sketch.edges[id].motion} />
            </circle>
            <g className="arch-badge">
              <circle cx={bx} cy={by} r={15} />
              <text x={bx} y={by + 6} textAnchor="middle">
                {i + 1}
              </text>
            </g>
          </g>
        );
      })}

      {board.nodes
        .filter((n) => visible.has(n.id))
        .map((n) => {
          const isNew = added.has(n.id);
          const style = { "--i": order.get(n.id) ?? 0 } as CSSProperties;
          const label = n.sub ? `${n.title}: ${n.sub}` : n.title;
          return (
            <g
              key={n.id}
              role="button"
              tabIndex={0}
              aria-label={`${label}. Read about it`}
              aria-pressed={open === n.id}
              className={`arch-node tone-${n.tone} shape-${n.shape} ${isNew ? "is-new" : ""} ${!whole && !focus.has(n.id) ? "is-back" : ""} ${open === n.id ? "is-open" : ""}`}
              style={style}
              onClick={() => onOpen(n.id)}
              onKeyDown={press(n.id)}
            >
              <rect className="arch-halo" x={n.x - 10} y={n.y - 10} width={n.w + 20} height={n.h + 20} rx={22} />
              <path className="arch-fill" d={sketch.nodes[n.id].area} />
              {sketch.nodes[n.id].hatch && <path className="arch-hatch" d={sketch.nodes[n.id].hatch} />}
              {sketch.nodes[n.id].lines.map((d) => (
                <path key={d} className="arch-stroke" pathLength={1} d={d} />
              ))}
              <g className="arch-words">
                <NodeText node={n} />
              </g>
            </g>
          );
        })}
    </g>
  );
}
