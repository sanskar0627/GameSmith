"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUp, Hand, TriangleAlert } from "lucide-react";
import { balanceWarning, estimateText, ModelPicker } from "@/components/ai/model-picker";
import { PlatformPicker } from "@/components/ship/platform-picker";
import { useModKey } from "@/hooks/use-mod-key";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Textarea } from "@/components/ui/textarea";
import { cheaperFit, exceedsBalance, type ModelOption } from "@/lib/ai/models";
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

export function NewGameComposer({
  initialPrompt = "",
  models,
  initialModel,
  balance = null,
}: {
  initialPrompt?: string;
  models: ModelOption[];
  initialModel: string;
  balance?: number | null;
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
  const current = models.find((m) => m.id === model);
  const tight = !!current && balance !== null && exceedsBalance(current, balance);
  const cheaper = tight && balance !== null ? cheaperFit(models, balance) : null;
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
          <ModelPicker options={models} value={model} onChange={setModel} disabled={pending} side="bottom" balance={balance} />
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
      {tight && current && balance !== null && (
        <div role="status" className="mt-2 flex items-start gap-2 rounded-lg border border-ember/40 bg-ember-soft/40 px-3 py-2.5 text-left text-[13px]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-ember-text" aria-hidden />
          <div className="min-w-0">
            <p>{balanceWarning(current, balance)}</p>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
              {cheaper && (
                <button type="button" onClick={() => setModel(cheaper.id)} disabled={pending} className="font-medium text-ember-text hover:underline">
                  Use {cheaper.label} ({estimateText(cheaper, true)})
                </button>
              )}
              <Link href="/settings/keys" className="font-medium text-ember-text hover:underline">
                Add your own key
              </Link>
              <Link href="/settings/billing" className="font-medium text-ember-text hover:underline">
                Get sparks
              </Link>
            </p>
          </div>
        </div>
      )}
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
