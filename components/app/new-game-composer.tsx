"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp, Hand } from "lucide-react";
import { ModelPicker } from "@/components/ai/model-picker";
import { PlatformPicker } from "@/components/ship/platform-picker";
import { useModKey } from "@/hooks/use-mod-key";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Textarea } from "@/components/ui/textarea";
import type { ModelOption } from "@/lib/ai/models";
import { isMobileTarget, type Orientation, type Target } from "@/lib/games/targets";
import { TOUCH_IDEAS, TOUCH_TEMPLATE_NOTE } from "@/lib/games/touch-ideas";
import { createGameAction } from "@/lib/server/games/actions";

const IDEAS = [
  "Floating islands",
  "Neon canyon racer",
  "Lighthouse vs fog",
  "Turtle-back farm",
];
const IDEA_PROMPTS: Record<string, string> = {
  "Floating islands":
    "A knight crossing floating islands, collecting crystals before sunset.",
  "Neon canyon racer": "Low-poly racing through a neon canyon at night.",
  "Lighthouse vs fog":
    "A lighthouse keeper holding the coast against fog creatures.",
  "Turtle-back farm": "A cozy farm on the back of a giant sleeping turtle.",
};

/**
 * First-prompt composer. Creates the game (the prompt becomes its first
 * message), then opens its workspace.
 */
export function NewGameComposer({
  initialPrompt = "",
  models,
  initialModel,
}: {
  initialPrompt?: string;
  models: ModelOption[];
  initialModel: string;
}) {
  const [value, setValue] = useState(initialPrompt);
  const modKey = useModKey();
  const [model, setModel] = useState(initialModel);
  const [where, setWhere] = useState<{ targets: Target[]; orientation: Orientation }>({ targets: ["web"], orientation: "landscape" });
  const router = useRouter();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const empty = value.trim().length === 0;
  const mobile = isMobileTarget(where.targets);
  const pick = (prompt: string) => {
    setValue(prompt);
    ref.current?.focus();
  };

  const submit = () => {
    if (empty || pending) return;
    setError(null);
    startTransition(async () => {
      const result = await createGameAction(value, model, where);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.push(`/g/${result.data.id}`);
    });
  };

  return (
    <div className="w-full">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="rounded-xl border border-border bg-card p-2 shadow-float transition-colors focus-within:border-ember/60"
      >
        <label htmlFor="prompt" className="sr-only">
          Describe your game
        </label>
        <Textarea
          id="prompt"
          ref={ref}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
          rows={3}
          maxLength={2000}
          autoFocus
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "prompt-error" : undefined}
          placeholder="A knight crossing floating islands, collecting crystals before the sun sets…"
          className="min-h-24 resize-none border-0 bg-transparent px-2.5 text-[15px] shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <div className="@container flex items-center justify-between gap-2 px-1 pt-1">
          <ModelPicker options={models} value={model} onChange={setModel} disabled={pending} side="bottom" />
          <span className="ml-auto hidden items-center gap-1 text-xs text-muted-foreground sm:flex">
            <Kbd>{modKey}</Kbd>
            <Kbd>Enter</Kbd>
            <span className="ml-1">to forge</span>
          </span>
          <Button
            type="submit"
            variant="ember"
            size="sm"
            disabled={empty || pending}
            className="ml-auto shrink-0 sm:ml-0"
          >
            {pending ? "Forging…" : "Forge"} <ArrowUp data-icon="inline-end" />
          </Button>
        </div>
      </form>
      {error && (
        <p id="prompt-error" role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {mobile &&
          TOUCH_IDEAS.map((idea) => (
            <button
              key={idea.label}
              type="button"
              onClick={() => pick(idea.prompt)}
              className="inline-flex items-center gap-1.5 rounded-sm border border-ember/50 bg-ember-soft/40 px-2.5 py-1 text-[13px] text-foreground transition-colors hover:border-ember"
            >
              <Hand className="size-3.5 text-ember-text" aria-hidden />
              {idea.label}
              <span className="sr-only">(touch-ready template)</span>
            </button>
          ))}
        {IDEAS.map((idea) => (
          <button
            key={idea}
            type="button"
            onClick={() => pick(IDEA_PROMPTS[idea])}
            className="rounded-sm border border-border bg-transparent px-2.5 py-1 text-[13px] text-muted-foreground transition-colors hover:border-ember/50 hover:text-foreground"
          >
            {idea}
          </button>
        ))}
      </div>

      <div className="mt-8 border-t border-hairline pt-6">
        <PlatformPicker targets={where.targets} orientation={where.orientation} onChange={setWhere} disabled={pending} compact />
        {mobile && (
          <p className="mx-auto mt-4 flex max-w-md items-start justify-center gap-1.5 text-center text-[13px] text-muted-foreground">
            <Hand className="mt-0.5 size-3.5 shrink-0 text-ember-text" aria-hidden />
            <span>{TOUCH_TEMPLATE_NOTE} Smith says so in the brief when your idea fits one.</span>
          </p>
        )}
      </div>
    </div>
  );
}
