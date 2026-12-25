"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, RotateCcw, Search, SlidersHorizontal, Undo2, X } from "lucide-react";

import { PixelLoader } from "@/components/brand/pixel-loader";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { snapToStep } from "@/lib/tweaks/bridge";
import type { Tunable, TunableValue } from "@/lib/tweaks/types";
import { cn } from "@/lib/utils";

import { sameTunableValue, type Tweaks } from "./use-tweaks";

const fileLabel = (path: string) => path.replace(/^src\//, "");

function decimals(step: number | undefined): number {
  if (!step || step >= 1) return 0;
  return Math.min(4, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));
}

export function tunableName(tunable: Pick<Tunable, "group" | "label">): string {
  const group = tunable.group.trim();
  if (!group || tunable.label.toLowerCase().startsWith(group.toLowerCase())) return tunable.label;
  return `${group} ${tunable.label.toLowerCase()}`;
}

function groupTunables(tunables: Tunable[]) {
  const groups = new Map<string, Tunable[]>();
  for (const t of tunables) groups.set(t.group, [...(groups.get(t.group) ?? []), t]);
  return [...groups.entries()];
}

export function TweakPanel({
  tweaks,
  live,
  busy,
  onSave,
  onClose,
  className,
}: {
  tweaks: Tweaks;
  live: boolean;
  busy: boolean;
  onSave: () => void;
  onClose: () => void;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const { status, files, load } = tweaks;
  useEffect(() => {
    if (status === "idle") void load();
  }, [load, status]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files
      .map((f) => ({
        path: f.path,
        groups: groupTunables(q ? f.tunables.filter((t) => `${t.group} ${t.label}`.toLowerCase().includes(q)) : f.tunables),
      }))
      .filter((f) => f.groups.length > 0);
  }, [files, query]);

  const toggle = (key: string) =>
    setClosed((c) => {
      const next = new Set(c);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <aside aria-label="Tweak panel" className={cn("flex min-h-0 flex-col bg-night text-foreground", className)}>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-hairline pr-1.5 pl-3">
        <SlidersHorizontal className="size-3.5 text-muted-foreground" />
        <span className="text-ui font-medium">Tweak</span>
        {tweaks.dirty > 0 && (
          <span className="rounded-sm bg-ember/15 px-1.5 py-0.5 text-caption font-medium text-ember-text">{tweaks.dirty} unsaved</span>
        )}
        <Button variant="ghost" size="icon-sm" aria-label="Close tweak panel" className="ml-auto text-muted-foreground" onClick={onClose}>
          <X />
        </Button>
      </div>
      {status === "ready" && files.length > 0 && (
        <div className="shrink-0 border-b border-hairline px-3 py-2">
          <label className="flex h-8 items-center gap-2 rounded-md border border-border bg-background/40 px-2 text-sm focus-within:border-ember/60">
            <Search className="size-3.5 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a setting"
              aria-label="Find a setting"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/70"
            />
          </label>
          {!live && <p className="mt-2 text-caption text-muted-foreground">The preview isn’t listening yet. Changes show after you save.</p>}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {status === "loading" && (
          <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
            <PixelLoader size="sm" /> Reading the game’s settings…
          </div>
        )}
        {status === "error" && (
          <div className="p-4 text-sm">
            <p className="text-destructive">{tweaks.error}</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        )}
        {status === "ready" && files.length === 0 && (
          <div className="p-4 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">No settings found yet.</p>
            <p className="mt-1.5">Ask Smith to move the game’s numbers and colors into src/game/tunables.ts and they show up here.</p>
          </div>
        )}
        {filtered.map((file) => (
          <section key={file.path} className="border-b border-hairline last:border-b-0">
            <p className="px-3 pt-3 pb-1 font-mono text-[11px] text-muted-foreground/80">{fileLabel(file.path)}</p>
            {file.groups.map(([group, items]) => {
              const key = `${file.path}:${group}`;
              const open = !closed.has(key) || query.trim().length > 0;
              const changedHere = items.filter((t) => !sameTunableValue(tweaks.values[t.id], tweaks.baseline[t.id])).length;
              return (
                <div key={key} className="px-1.5 pb-1">
                  <button
                    type="button"
                    onClick={() => toggle(key)}
                    aria-expanded={open}
                    className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-ui font-medium hover:bg-muted/50"
                  >
                    <ChevronDown className={cn("size-3.5 text-muted-foreground transition-transform", !open && "-rotate-90")} />
                    {group}
                    {changedHere > 0 && <span role="img" className="size-1.5 rounded-[1px] bg-ember" aria-label={`${changedHere} changed`} />}
                    <span className="ml-auto text-caption font-normal text-muted-foreground/70">{items.length}</span>
                  </button>
                  {open && (
                    <div className="flex flex-col gap-3 px-1.5 pt-1 pb-3">
                      {items.map((t) => (
                        <Control
                          key={t.id}
                          tunable={t}
                          value={tweaks.values[t.id] ?? t.value}
                          changed={!sameTunableValue(tweaks.values[t.id], tweaks.baseline[t.id])}
                          onChange={(v) => tweaks.set(t.id, v)}
                          onReset={() => tweaks.reset([t.id])}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-t border-hairline p-3">
        {tweaks.objectCount > 0 && (
          <p className="text-caption text-muted-foreground">
            Plus changes to {tweaks.objectCount} {tweaks.objectCount === 1 ? "object" : "objects"} from the inspector.
          </p>
        )}
        <div className="flex items-center gap-1.5">
          <Button variant="ghost" size="sm" disabled={!tweaks.canUndo} onClick={tweaks.undo} aria-label="Undo last change">
            <Undo2 data-icon="inline-start" /> Undo
          </Button>
          <Button variant="ghost" size="sm" disabled={tweaks.changed.length === 0} onClick={() => tweaks.reset()}>
            <RotateCcw data-icon="inline-start" /> Reset
          </Button>
          <Button variant="ember" size="sm" className="ml-auto" disabled={tweaks.dirty === 0 || tweaks.saving || busy} onClick={onSave}>
            {tweaks.saving ? <PixelLoader size="sm" /> : null} Save
          </Button>
        </div>
        <p className="text-caption text-muted-foreground/80">
          {busy ? "Smith is working. Save when it’s done." : "Saving writes the code and makes a version. No sparks used."}
        </p>
      </div>
    </aside>
  );
}

function Row({ tunable, changed, onReset, children, inline }: { tunable: Tunable; changed: boolean; onReset: () => void; children: ReactNode; inline?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-5 items-center gap-1.5">
        <span className="truncate text-ui text-foreground/90" title={tunable.path.join(".")}>
          {tunable.label}
        </span>
        {changed && (
          <button
            type="button"
            onClick={onReset}
            title="Reset to saved value"
            aria-label={`Reset ${tunableName(tunable)}`}
            className="grid size-4 place-items-center rounded-[3px] text-ember-text hover:bg-ember/15"
          >
            <span className="size-1.5 rounded-[1px] bg-ember" />
          </button>
        )}
        <div className="ml-auto flex items-center">{inline}</div>
      </div>
      {children}
    </div>
  );
}

function Control({
  tunable,
  value,
  changed,
  onChange,
  onReset,
}: {
  tunable: Tunable;
  value: TunableValue;
  changed: boolean;
  onChange: (value: TunableValue) => void;
  onReset: () => void;
}) {
  switch (tunable.kind) {
    case "number":
      return <NumberControl tunable={tunable} value={value as number} changed={changed} onChange={onChange} onReset={onReset} />;
    case "boolean":
      return (
        <Row
          tunable={tunable}
          changed={changed}
          onReset={onReset}
          inline={<Switch size="sm" checked={value as boolean} onCheckedChange={(c) => onChange(Boolean(c))} aria-label={tunableName(tunable)} />}
        >
          {null}
        </Row>
      );
    case "color":
      return (
        <Row tunable={tunable} changed={changed} onReset={onReset} inline={<ColorSwatch label={tunableName(tunable)} value={value as string} onChange={onChange} withHex />}>
          {null}
        </Row>
      );
    case "palette":
      return (
        <Row tunable={tunable} changed={changed} onReset={onReset}>
          <div className="flex flex-wrap gap-1.5">
            {(value as string[]).map((c, i) => (
              <ColorSwatch
                key={i}
                label={`${tunableName(tunable)} ${i + 1}`}
                value={c}
                onChange={(next) => onChange((value as string[]).map((old, j) => (j === i ? (next as string) : old)))}
              />
            ))}
          </div>
        </Row>
      );
    case "enum":
      return (
        <Row tunable={tunable} changed={changed} onReset={onReset}>
          <EnumField label={tunableName(tunable)} options={tunable.options ?? []} value={value as string} onChange={onChange} />
        </Row>
      );
    case "text":
      return (
        <Row tunable={tunable} changed={changed} onReset={onReset}>
          <TextField value={value as string} label={tunableName(tunable)} onCommit={onChange} />
        </Row>
      );
  }
}

export const SEGMENTED_ENUM_LIMIT = 4;

export function EnumField({ label, options, value, onChange }: { label: string; options: string[]; value: string; onChange: (v: string) => void }) {
  if (options.length > SEGMENTED_ENUM_LIMIT) {
    return (
      <NativeSelect size="sm" className="w-full" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((option) => (
          <NativeSelectOption key={option} value={option}>
            {option}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    );
  }
  const move = (button: HTMLButtonElement, from: number, delta: number) => {
    const to = (from + delta + options.length) % options.length;
    const next = options[to];
    if (next === undefined) return;
    onChange(next);
    const sibling = button.parentElement?.children[to];
    if (sibling instanceof HTMLElement) sibling.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className="flex w-full rounded-md border border-border bg-background/40 p-0.5">
      {options.map((option, index) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          tabIndex={value === option || (!options.includes(value) && index === 0) ? 0 : -1}
          onClick={() => onChange(option)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowDown") {
              e.preventDefault();
              move(e.currentTarget, index, 1);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
              e.preventDefault();
              move(e.currentTarget, index, -1);
            }
          }}
          className={cn(
            "h-7 flex-1 truncate rounded-[5px] px-2 text-caption font-medium transition-colors",
            value === option ? "bg-ember text-ink" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

function NumberControl({ tunable, value, changed, onChange, onReset }: { tunable: Tunable; value: number; changed: boolean; onChange: (v: number) => void; onReset: () => void }) {
  const min = Math.min(tunable.min ?? 0, value);
  const max = Math.max(tunable.max ?? 1, value);
  const step = tunable.step ?? 0.01;
  const places = decimals(step);
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    if (draft.trim() !== "" && Number.isFinite(n)) onChange(snapToStep(n, step));
    setDraft(null);
  };
  return (
    <Row
      tunable={tunable}
      changed={changed}
      onReset={onReset}
      inline={
        <input
          inputMode="decimal"
          aria-label={`${tunableName(tunable)} value`}
          value={draft ?? value.toFixed(places)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setDraft(null);
          }}
          className="h-6 w-16 rounded-[5px] border border-transparent bg-background/40 px-1.5 text-right font-mono text-caption tabular-nums outline-none hover:border-border focus:border-ember/60"
        />
      }
    >
      <Slider
        min={min}
        max={max}
        step={step}
        value={[value]}
        aria-label={tunableName(tunable)}
        onValueChange={(v) => {
          const next = Array.isArray(v) ? v[0] : v;
          if (typeof next === "number") onChange(Number(next.toFixed(Math.max(places, 0) + 2)));
        }}
        className="[&_[data-slot=slider-range]]:bg-ember [&_[data-slot=slider-thumb]]:border-ember"
      />
    </Row>
  );
}

function ColorSwatch({ label, value, onChange, withHex }: { label: string; value: string; onChange: (v: TunableValue) => void; withHex?: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      {withHex && <span className="font-mono text-caption text-muted-foreground uppercase">{value}</span>}
      <label
        className="relative size-6 cursor-pointer overflow-hidden rounded-[5px] ring-1 ring-border focus-within:ring-ember"
        style={{ background: value }}
        title={label}
      >
        <input
          type="color"
          aria-label={label}
          value={value.length === 4 ? `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}` : value}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </label>
    </span>
  );
}

function TextField({ value, label, onCommit }: { value: string; label: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft.slice(0, 200));
    setDraft(null);
  };
  return (
    <input
      aria-label={label}
      value={draft ?? value}
      maxLength={200}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setDraft(null);
      }}
      className="h-8 w-full rounded-md border border-border bg-background/40 px-2 text-ui outline-none focus:border-ember/60"
    />
  );
}
