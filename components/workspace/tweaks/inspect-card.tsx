"use client";

import { useState } from "react";
import { ArrowUp, Copy, EyeOff, Maximize2, Minimize2, X } from "lucide-react";

import { Spark } from "@/components/brand/spark";
import { Button } from "@/components/ui/button";
import { objectEditsSaveable } from "@/lib/tweaks/bridge";
import type { SelectedObject } from "@/lib/tweaks/types";
import { cn } from "@/lib/utils";

const fmt = (v: [number, number, number]) => v.map((n) => (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(2))).join("  ");

export function InspectCard({
  object,
  busy,
  onScale,
  onColor,
  onHide,
  onDuplicate,
  onAsk,
  onClose,
  className,
}: {
  object: SelectedObject;
  busy: boolean;
  onScale: (factor: number) => void;
  onColor: (hex: string) => void;
  onHide: () => void;
  onDuplicate: () => void;
  onAsk: (text: string) => void;
  onClose: () => void;
  className?: string;
}) {
  const [question, setQuestion] = useState("");
  const instanced = object.type === "Instanced mesh";
  const unsaveable = !objectEditsSaveable(object);
  const ask = () => {
    const text = question.trim();
    if (!text || busy) return;
    onAsk(text);
    setQuestion("");
  };
  return (
    <div
      role="dialog"
      aria-label={`Selected: ${object.name}`}
      className={cn("w-[min(320px,calc(100%-1.5rem))] rounded-xl border border-border bg-night/95 p-3 shadow-float backdrop-blur", className)}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium" title={object.name}>
            {object.name}
          </p>
          <p className="mt-0.5 truncate text-caption text-muted-foreground">
            {object.type}
            {object.count > 1 ? ` · ${object.count} in the scene` : ""}
            {object.file ? (
              <>
                {" · "}
                <span className="font-mono">
                  {object.file.replace(/^src\//, "")}
                  {object.line ? `:${object.line}` : ""}
                </span>
              </>
            ) : null}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Clear selection" className="-mt-1 -mr-1 text-muted-foreground" onClick={onClose}>
          <X />
        </Button>
      </div>
      <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-caption">
        <dt className="text-muted-foreground">pos</dt>
        <dd className="truncate tabular-nums">{fmt(object.position)}</dd>
        <dt className="text-muted-foreground">scale</dt>
        <dd className="truncate tabular-nums">{fmt(object.scale)}</dd>
        {object.color && (
          <>
            <dt className="text-muted-foreground">color</dt>
            <dd className="flex items-center gap-1.5 uppercase">
              <span className="size-3 rounded-[3px] ring-1 ring-border" style={{ background: object.color }} />
              {object.color}
            </dd>
          </>
        )}
      </dl>
      <div className="mt-3 grid grid-cols-5 gap-1">
        <CardAction label="Bigger" disabled={instanced || unsaveable} onClick={() => onScale(1.15)}>
          <Maximize2 />
        </CardAction>
        <CardAction label="Smaller" disabled={instanced || unsaveable} onClick={() => onScale(1 / 1.15)}>
          <Minimize2 />
        </CardAction>
        <label
          title="Recolor"
          aria-disabled={unsaveable || undefined}
          className="relative flex h-12 aria-disabled:pointer-events-none aria-disabled:opacity-35 cursor-pointer flex-col items-center justify-center gap-1 rounded-md text-caption text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-within:ring-1 focus-within:ring-ember"
        >
          <span className="size-4 rounded-[4px] ring-1 ring-border" style={{ background: object.color ?? "#e4663a" }} />
          Color
          <input
            type="color"
            aria-label="Recolor"
            defaultValue={object.color ?? "#e4663a"}
            disabled={unsaveable}
            onChange={(e) => onColor(e.target.value)}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
        <CardAction label="Copy" disabled={instanced || unsaveable} onClick={onDuplicate}>
          <Copy />
        </CardAction>
        <CardAction label="Hide" disabled={unsaveable} onClick={onHide}>
          <EyeOff />
        </CardAction>
      </div>
      {unsaveable ? (
        <p className="mt-1.5 text-caption text-muted-foreground/80">This part has no name in the code, so edits here can’t be saved. Ask Smith to change it.</p>
      ) : instanced ? (
        <p className="mt-1.5 text-caption text-muted-foreground/80">Drawn as one batch: change its size in Tweak or ask Smith.</p>
      ) : (
        object.count > 1 && <p className="mt-1.5 text-caption text-muted-foreground/80">Size, color and hide apply to every {object.name}.</p>
      )}
      <form
        className="mt-3 flex items-center gap-1.5 rounded-lg border border-border bg-background/40 py-1 pr-1 pl-2.5 focus-within:border-ember/60"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <Spark size={9} className="shrink-0 text-ember" />
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={busy ? "Smith is working…" : "Ask Smith about this"}
          aria-label="Ask Smith about this object"
          maxLength={2000}
          disabled={busy}
          className="min-w-0 flex-1 bg-transparent text-ui outline-none placeholder:text-muted-foreground/70"
        />
        <Button type="submit" variant="ember" size="icon-sm" aria-label="Send to Smith" disabled={busy || !question.trim()}>
          <ArrowUp />
        </Button>
      </form>
    </div>
  );
}

function CardAction({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-12 disabled:pointer-events-none disabled:opacity-35 flex-col items-center justify-center gap-1 rounded-md text-caption text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ember focus-visible:outline-none [&_svg]:size-4"
    >
      {children}
      {label}
    </button>
  );
}
