import { ArrowLeft, FileCode2 } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { BoardNode, StoryStep } from "./types";

/** Narration for the current step, and notes for a clicked box. */

function FileChip({ file }: { file: string }) {
  return (
    <p className="mt-5 flex items-start gap-2 text-[13px] text-muted-foreground">
      <FileCode2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>
        <span className="sr-only">Code: </span>
        <code className="font-mono break-all text-foreground">{file}</code>
      </span>
    </p>
  );
}

function PlannedChip() {
  return (
    <span className="label-pixel inline-flex items-center rounded-sm border border-ember-text/30 bg-ember-soft px-1.5 py-1 text-ember-text">
      Planned
    </span>
  );
}

export function StepNotes({ step, number, total }: { step: StoryStep; number: number; total: number }) {
  return (
    <article>
      <p className="label-pixel flex items-center gap-2 text-muted-foreground">
        Step {number} of {total}
        {step.planned ? <PlannedChip /> : null}
      </p>
      <h2 className="mt-3 font-display text-display-sm text-balance">{step.title}</h2>
      <p className="mt-3 text-[15px] leading-relaxed text-pretty">{step.text}</p>
      {step.moves?.length ? (
        <ol className="mt-4 space-y-2">
          {step.moves.map((move, i) => (
            <li key={move} className="flex gap-3 text-sm leading-relaxed">
              <span
                aria-hidden="true"
                className="mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-[2px] bg-foreground font-pixel text-[11px] text-background"
              >
                {i + 1}
              </span>
              <span>{move}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {step.why ? (
        <div className="mt-5 border-l-2 border-ember pl-3">
          <p className="label-pixel text-ember-text">Why</p>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{step.why}</p>
        </div>
      ) : null}
      {step.file ? <FileChip file={step.file} /> : null}
    </article>
  );
}

const KIND: Record<BoardNode["kind"], string> = {
  client: "Runs in the browser",
  service: "Service",
  worker: "Background worker",
  store: "Storage",
  external: "Outside service",
  container: "Sandbox container",
  step: "Step",
  table: "Postgres table",
};

export function NodeNotes({ node, onClose }: { node: BoardNode; onClose: () => void }) {
  return (
    <article>
      <Button variant="ghost" size="sm" className="-ml-2.5" onClick={onClose}>
        <ArrowLeft aria-hidden="true" />
        Back to the story
      </Button>
      <p className="label-pixel mt-4 flex items-center gap-2 text-muted-foreground">
        {KIND[node.kind]}
        {node.planned ? <PlannedChip /> : null}
      </p>
      <h2 className={node.kind === "table" ? "mt-3 font-mono text-xl font-semibold" : "mt-3 font-display text-display-sm"}>{node.title}</h2>
      <p className="mt-3 text-[15px] leading-relaxed text-pretty">{node.about}</p>
      {node.facts?.length ? (
        <ul className="mt-4 space-y-2">
          {node.facts.map((fact) => (
            <li key={fact} className="flex gap-2.5 text-sm leading-relaxed text-muted-foreground">
              <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 bg-ember" />
              <span>{fact}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {node.columns?.length ? (
        <div className="mt-5 overflow-hidden rounded-md border border-border">
          <table className="w-full text-left text-[13px]">
            <caption className="sr-only">Columns of {node.title}</caption>
            <thead className="bg-muted/60">
              <tr>
                <th scope="col" className="label-pixel px-3 py-2 font-normal text-muted-foreground">
                  Column
                </th>
                <th scope="col" className="label-pixel px-3 py-2 font-normal text-muted-foreground">
                  Type
                </th>
              </tr>
            </thead>
            <tbody>
              {node.columns.map((column) => (
                <tr key={column.name} className="border-t border-hairline">
                  <td className="px-3 py-1.5 font-mono">
                    {column.name}
                    {column.key ? <span className="label-pixel ml-2 text-ember-text">{column.key}</span> : null}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-muted-foreground">{column.type}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {node.file ? <FileChip file={node.file} /> : null}
    </article>
  );
}
