"use client";

import { useId, useState } from "react";
import { Check, CornerDownRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AskPart } from "@/lib/workspace/types";
import { cn } from "@/lib/utils";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-keys";

export function AskCard({ part, onAnswer, disabled }: { part: AskPart; onAnswer: (value: string) => void; disabled?: boolean }) {
  const [choice, setChoice] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const groupId = useId();

  if (part.answer) {
    return (
      <div className="rounded-lg border border-hairline bg-surface/60 px-3.5 py-2.5 text-sm">
        <p className="text-muted-foreground">{part.question}</p>
        <p className="mt-1 flex items-center gap-1.5 font-medium">
          <CornerDownRight className="size-3.5 text-ember-text" /> {part.answer}
        </p>
      </div>
    );
  }

  const value = custom.trim() || part.options.find((o) => o.id === choice)?.label || "";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value) onAnswer(value);
      }}
      className="rounded-xl border border-border bg-card"
    >
      <div className="px-4 pt-4 pb-3">
        <p id={groupId} className="font-display text-display-sm">
          {part.question}
        </p>
        {part.hint && <p className="mt-1 text-ui text-muted-foreground">{part.hint}</p>}
      </div>
      <div role="radiogroup" aria-labelledby={groupId} onKeyDown={onRadioGroupKeyDown} className="flex flex-col gap-1.5 px-3 pb-3">
        {part.options.map((o, i) => {
          const selected = choice === o.id && !custom.trim();
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={radioTabIndex(selected, i, part.options.some((x) => x.id === choice) && !custom.trim())}
              disabled={disabled}
              onClick={() => {
                setChoice(o.id);
                setCustom("");
              }}
              className={cn(
                "flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                selected ? "border-foreground/40 bg-muted/60" : "border-border hover:border-foreground/25 hover:bg-muted/40",
              )}
            >
              <span
                className={cn(
                  "mt-px grid size-5 shrink-0 place-items-center rounded-full text-caption tabular-nums",
                  selected ? "bg-foreground text-background" : "text-muted-foreground",
                )}
              >
                {selected ? <Check className="size-3" /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{o.label}</span>
                {o.description && <span className="block text-ui text-muted-foreground">{o.description}</span>}
              </span>
            </button>
          );
        })}
        <Input
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          disabled={disabled}
          placeholder="Something else…"
          aria-label="Your own answer"
          className="mt-1 h-9 bg-transparent"
        />
      </div>
      <div className="flex items-center justify-end border-t border-hairline px-3 py-2.5">
        <Button type="submit" size="sm" disabled={!value || disabled}>
          Answer
        </Button>
      </div>
    </form>
  );
}
