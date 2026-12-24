"use client";

import { useState } from "react";
import { Check, ChevronRight, CircleDashed, ExternalLink, FilePen, FilePlus, FileSearch, FileX, FolderTree, Gamepad2, ListChecks, TriangleAlert, X } from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { Spark } from "@/components/brand/spark";
import type { CheckpointPart, ErrorPart, NoticePart, PlanPart, PlaytestPart, ReasoningPart, TextPart, ToolPart } from "@/lib/workspace/types";
import { cn } from "@/lib/utils";

/* --- Text ---------------------------------------------------------------- */

export function TextBlock({ part }: { part: TextPart }) {
  return (
    <p className="text-[15px] leading-relaxed whitespace-pre-wrap text-foreground">
      {part.text}
      {part.streaming && (
        <span aria-hidden className="ml-0.5 inline-block h-[1em] w-[0.5em] translate-y-[0.15em] animate-caret bg-ember" />
      )}
    </p>
  );
}

/* --- Reasoning ----------------------------------------------------------- */

export function ReasoningBlock({ part }: { part: ReasoningPart }) {
  const [open, setOpen] = useState(false);
  if (part.streaming) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Spark size={14} twinkle />
        <span>Thinking</span>
      </div>
    );
  }
  return (
    <div className="text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="group flex min-h-6 items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        Thought for {part.seconds ?? 1}s
      </button>
      {open && (
        <p className="mt-1.5 border-l border-border pl-3 text-[13px] leading-relaxed text-muted-foreground italic">{part.text}</p>
      )}
    </div>
  );
}

/* --- Tool log ------------------------------------------------------------ */

const TOOL = {
  list_files: { icon: FolderTree, label: "List" },
  read_file: { icon: FileSearch, label: "Read" },
  write_file: { icon: FilePlus, label: "Write" },
  replace_text: { icon: FilePen, label: "Edit" },
  edit_file: { icon: FilePen, label: "Edit" },
  delete_file: { icon: FileX, label: "Delete" },
} as const;

function summarize(all: ToolPart[]) {
  const parts = all.filter((p) => p.state === "done");
  const changed = new Set(parts.filter((p) => p.tool !== "read_file" && p.tool !== "list_files").map((p) => p.path)).size;
  const read = new Set(parts.filter((p) => p.tool === "read_file").map((p) => p.path)).size;
  const bits = [];
  if (changed) bits.push(`changed ${changed} file${changed > 1 ? "s" : ""}`);
  if (read) bits.push(`read ${read}`);
  const s = bits.join(", ") || "looked around";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A run of file operations, shown as one compact, collapsible work log. */
export function ToolLog({ parts }: { parts: ToolPart[] }) {
  const running = parts.some((p) => p.state === "running");
  const failed = parts.some((p) => p.state === "error");
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const open = openOverride ?? running;
  // Only completed operations count toward totals.
  const added = parts.reduce((n, p) => n + (p.state === "done" ? (p.added ?? 0) : 0), 0);
  const removed = parts.reduce((n, p) => n + (p.state === "done" ? (p.removed ?? 0) : 0), 0);

  return (
    <div className="overflow-hidden rounded-lg border border-hairline bg-surface/60">
      <button
        type="button"
        onClick={() => setOpenOverride(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] transition-colors hover:bg-muted/60"
      >
        {running ? (
          <PixelLoader size="sm" label="Working" />
        ) : failed ? (
          <X className="size-3.5 text-destructive" />
        ) : (
          <Check className="size-3.5 text-muted-foreground" />
        )}
        <span className="font-medium">{running ? "Working in the sandbox" : summarize(parts)}</span>
        {(added > 0 || removed > 0) && (
          <span className="font-mono text-[11px] text-muted-foreground">
            {added > 0 && <span className="text-ember-text">+{added}</span>}
            {added > 0 && removed > 0 && " "}
            {removed > 0 && <span>−{removed}</span>}
          </span>
        )}
        <ChevronRight className={cn("ml-auto size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <ul className="border-t border-hairline px-1.5 py-1.5">
          {parts.map((p) => {
            const { icon: Icon, label } = TOOL[p.tool];
            return (
              <li
                key={p.id}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-1.5 py-1 text-[12.5px]",
                  p.state === "running" && "bg-ember-soft/60",
                )}
              >
                <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="label-pixel w-10 shrink-0 text-muted-foreground">{label}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-foreground">{p.path}</span>
                {p.state === "done" && (p.added || p.removed) ? (
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {p.added ? <span className="text-ember-text">+{p.added}</span> : null}
                    {p.added && p.removed ? " " : null}
                    {p.removed ? <span>−{p.removed}</span> : null}
                  </span>
                ) : null}
                {p.state === "running" && <PixelLoader size="sm" label="Running" />}
                {p.state === "error" && <span className="shrink-0 text-[11px] text-destructive">{p.error ?? "Failed"}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* --- Checkpoint ---------------------------------------------------------- */

export function Checkpoint({ part }: { part: CheckpointPart }) {
  return (
    <div className="flex items-center gap-3 py-1" role="note">
      <span className="h-px flex-1 bg-border" />
      <span className="flex items-center gap-2 rounded-sm border border-border bg-background px-2 py-1">
        <Spark size={7} />
        <span className="label-pixel text-ember-text">v{part.version}</span>
        <span className="text-[12px] text-muted-foreground">{part.label}</span>
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/* --- Error / notice ------------------------------------------------------ */

export function ErrorBlock({ part, onRetry }: { part: ErrorPart; onRetry?: () => void }) {
  return (
    <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3.5">
      <p className="flex items-center gap-2 text-sm font-medium text-destructive">
        <TriangleAlert className="size-4" /> {part.message}
      </p>
      {part.detail && (
        <pre className="mt-2 overflow-x-auto rounded-sm bg-background/70 p-2.5 font-mono text-[12px] text-muted-foreground">{part.detail}</pre>
      )}
      {part.action && (
        <a
          href={part.action.href}
          {...(part.action.external ? { target: "_blank", rel: "noreferrer" } : {})}
          className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-ember-text hover:underline"
        >
          {part.action.label}
          {part.action.external && <ExternalLink className="size-3" />}
        </a>
      )}
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-2 block text-[13px] font-medium text-ember-text hover:underline">
          Try again
        </button>
      )}
    </div>
  );
}

export function Notice({ part }: { part: NoticePart }) {
  return <p className="text-[13px] text-muted-foreground italic">{part.text}</p>;
}

/* --- Build plan ------------------------------------------------------------ */

/** The plan Smith builds from: collapsed to one line, expandable. */
export function PlanBlock({ part }: { part: PlanPart }) {
  const [open, setOpen] = useState(false);
  const { plan } = part;
  return (
    <div className="overflow-hidden rounded-lg border border-hairline bg-surface/60">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] transition-colors hover:bg-muted/60"
      >
        <ListChecks className="size-3.5 text-muted-foreground" />
        <span className="font-medium">Build plan</span>
        <span className="min-w-0 truncate text-muted-foreground">
          {plan.genre.replace(/-/g, " ")} · {plan.style.replace(/-/g, " ")} · {plan.files.length} {plan.files.length === 1 ? "file" : "files"}
        </span>
        <ChevronRight className={cn("ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <div className="space-y-2.5 border-t border-hairline px-3 py-2.5 text-[12.5px] leading-relaxed">
          <p>{plan.coreLoop}</p>
          <div>
            <p className="label-pixel mb-1 text-muted-foreground">Checks before saving</p>
            <ul className="space-y-0.5">
              {plan.acceptance.map((a) => (
                <li key={a} className="flex gap-2">
                  <CircleDashed className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                  <span>{a}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="label-pixel mb-1 text-muted-foreground">Files</p>
            <ul className="space-y-0.5 font-mono text-[11.5px] text-muted-foreground">
              {plan.files.map((f) => (
                <li key={f.path} className="truncate">
                  <span className="text-foreground">{f.path}</span> {f.purpose}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

/* --- Playtest -------------------------------------------------------------- */

const PLAYTEST_TITLE: Record<PlaytestPart["state"], string> = {
  running: "Playtesting",
  passed: "Playtest passed",
  warned: "Playtest passed with notes",
  failed: "Playtest found problems",
  skipped: "Playtest skipped",
};

/** Automatic check before saving: type check, real browser run, input test. */
export function PlaytestBlock({ part }: { part: PlaytestPart }) {
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const open = openOverride ?? part.state === "failed";
  const running = part.state === "running";
  return (
    <div className="overflow-hidden rounded-lg border border-hairline bg-surface/60" role="status" aria-live="polite">
      <button
        type="button"
        onClick={() => setOpenOverride(!open)}
        aria-expanded={open}
        disabled={running}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] transition-colors enabled:hover:bg-muted/60"
      >
        {running ? (
          <PixelLoader size="sm" label="Playtesting" />
        ) : part.state === "failed" ? (
          <X className="size-3.5 text-destructive" />
        ) : part.state === "skipped" ? (
          <Gamepad2 className="size-3.5 text-muted-foreground" />
        ) : (
          <Check className="size-3.5 text-muted-foreground" />
        )}
        <span className="font-medium">
          {PLAYTEST_TITLE[part.state]}
          {part.attempt > 1 && !running ? ` (check ${part.attempt})` : ""}
        </span>
        {!running && part.durationMs ? (
          <span className="font-mono text-[11px] text-muted-foreground">{(part.durationMs / 1000).toFixed(1)}s</span>
        ) : null}
        {!running && <ChevronRight className={cn("ml-auto size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} />}
      </button>
      {open && !running && (
        <div className="flex gap-3 border-t border-hairline px-3 py-2.5">
          {part.thumbnail && (
            // eslint-disable-next-line @next/next/no-img-element -- small data URL screenshot from the playtest
            <img src={part.thumbnail} alt="The game during the playtest" className="h-[100px] w-[160px] shrink-0 rounded-sm border border-hairline object-cover" />
          )}
          <ul className="min-w-0 flex-1 space-y-1 text-[12.5px]">
            {part.checks.map((c) => (
              <li key={c.id} className="flex items-start gap-2">
                {c.state === "pass" ? (
                  <Check className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                ) : c.state === "fail" ? (
                  <X className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                ) : c.state === "warn" ? (
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-ember-text" />
                ) : (
                  <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0">
                  <span className={cn(c.state === "skip" && "text-muted-foreground")}>{c.label}</span>
                  {c.detail && <span className="block truncate text-[11.5px] text-muted-foreground">{c.detail}</span>}
                </span>
              </li>
            ))}
            {part.review && part.review.issues.length > 0 && (
              <li className="pt-1 text-[11.5px] text-muted-foreground">
                Look review {part.review.score}/10: {part.review.issues.slice(0, 2).join(" ")}
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
