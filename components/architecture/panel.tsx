import { ArrowLeft, ArrowRight, FileCode2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { Detail } from "./types";

export type PathLine = { from: string; to: string; label: string };

export function FileChip({ file }: { file: string }) {
  return (
    <p className="mt-6 flex items-start gap-2 text-ui text-muted-foreground">
      <FileCode2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>
        <span className="sr-only">Code: </span>
        <code className="font-mono break-all text-foreground">{file}</code>
      </span>
    </p>
  );
}

export function PathList({ lines, current }: { lines: PathLine[]; current: number | null }) {
  if (!lines.length) return null;
  return (
    <div className="mt-6">
      <p className="label-meta text-muted-foreground">The path</p>
      <ol className="mt-2.5 space-y-1">
        {lines.map((line, i) => {
          const active = current === i;
          const done = current !== null && current > i;
          return (
            <li
              key={`${line.from}-${line.to}-${i}`}
              aria-current={active ? "step" : undefined}
              className={cn(
                "relative flex gap-3 rounded-md py-1.5 pr-2 pl-3 text-ui transition-colors duration-150",
                active ? "bg-muted text-foreground" : done ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <span aria-hidden="true" className={cn("absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full", active ? "bg-ember" : "bg-transparent")} />
              <span className="w-4 shrink-0 font-mono text-caption leading-5 tabular-nums">{i + 1}</span>
              <span className="min-w-0">
                <span className="font-medium">
                  {line.from}
                  <ArrowRight className="mx-1 inline size-3 align-[-1px]" aria-label="to" />
                  {line.to}
                </span>
                <span className="block text-muted-foreground">{line.label}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function StepNotes({
  number,
  total,
  title,
  text,
  why,
  file,
  lines,
  current,
}: {
  number: number;
  total: number;
  title: string;
  text: string;
  why?: string;
  file?: string;
  lines: PathLine[];
  current: number | null;
}) {
  return (
    <article>
      <p className="label-meta text-muted-foreground">
        Step {number} of {total}
      </p>
      <h2 className="mt-2.5 font-display text-display-sm text-balance">{title}</h2>
      <p className="mt-3 text-body text-pretty">{text}</p>
      {why ? (
        <div className="mt-5 border-l-2 border-ember pl-3">
          <p className="label-meta text-muted-foreground">Why</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{why}</p>
        </div>
      ) : null}
      <PathList lines={lines} current={current} />
      {file ? <FileChip file={file} /> : null}
    </article>
  );
}

export function PartNotes({
  title,
  mono,
  detail,
  names,
  canShow,
  onShow,
  onBack,
}: {
  title: string;
  mono?: boolean;
  detail: Detail;
  names: Record<string, string>;
  canShow: (id: string) => boolean;
  onShow: (id: string) => void;
  onBack: () => void;
}) {
  return (
    <article>
      <Button variant="ghost" size="sm" className="-ml-2.5" onClick={onBack}>
        <ArrowLeft aria-hidden="true" />
        Back to the tour
      </Button>
      <p className="label-meta mt-4 text-muted-foreground">{detail.kind}</p>
      <h2 className={mono ? "mt-2.5 font-mono text-xl font-semibold break-all" : "mt-2.5 font-display text-display-sm"}>{title}</h2>
      <section className="mt-4">
        <h3 className="label-meta text-muted-foreground">What it is</h3>
        <p className="mt-1 text-body text-pretty">{detail.what}</p>
      </section>
      <section className="mt-4">
        <h3 className="label-meta text-muted-foreground">Why it exists</h3>
        <p className="mt-1 text-body text-pretty">{detail.why}</p>
      </section>
      {detail.talks.length ? (
        <section className="mt-4">
          <h3 className="label-meta text-muted-foreground">Talks to</h3>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {detail.talks.map((id) => (
              <li key={id}>
                {canShow(id) ? (
                  <button
                    type="button"
                    onClick={() => onShow(id)}
                    className={cn("rounded-sm border border-border px-2 py-1 text-ui transition-colors hover:border-foreground/45", mono && "font-mono")}
                  >
                    {names[id] ?? id}
                  </button>
                ) : (
                  <span className={cn("inline-block rounded-sm border border-hairline px-2 py-1 text-ui text-muted-foreground", mono && "font-mono")}>
                    {names[id] ?? id}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {detail.columns?.length ? (
        <section className="mt-5">
          <h3 className="label-meta text-muted-foreground">Columns</h3>
          <ul className="mt-2 divide-y divide-hairline rounded-md border border-border">
            {detail.columns.map((column) => (
              <li key={column.name} className="flex items-baseline justify-between gap-3 px-2.5 py-1.5 font-mono text-caption">
                <span className="min-w-0 truncate text-foreground">
                  {column.name}
                  {column.key ? <span className="ml-1.5 text-ember-text uppercase">{column.key}</span> : null}
                </span>
                <span className="shrink-0 text-muted-foreground">{column.type}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {detail.facts?.length ? (
        <section className="mt-5">
          <h3 className="label-meta text-muted-foreground">Good to know</h3>
          <ul className="mt-2 space-y-1.5">
            {detail.facts.map((fact) => (
              <li key={fact} className="flex gap-2.5 text-ui text-muted-foreground">
                <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 bg-foreground/40" />
                <span>{fact}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {detail.file ? <FileChip file={detail.file} /> : null}
    </article>
  );
}
