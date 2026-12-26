"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUp, CarFront, Castle, Hand, KeyRound, TowerControl, TriangleAlert, Turtle, type LucideIcon } from "lucide-react";
import { balanceWarning, estimateText, ModelPicker } from "@/components/ai/model-picker";
import { Spark } from "@/components/brand/spark";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { PlatformPicker } from "@/components/ship/platform-picker";
import { useModKey } from "@/hooks/use-mod-key";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Textarea } from "@/components/ui/textarea";
import { cheaperFit, exceedsBalance, PROVIDER_INFO, type ModelOption } from "@/lib/ai/models";
import { isMobileTarget, type Orientation, type Target } from "@/lib/games/targets";
import { TOUCH_IDEAS, TOUCH_TEMPLATE_NOTE } from "@/lib/games/touch-ideas";
import { createGameAction } from "@/lib/server/games/actions";
import { cn } from "@/lib/utils";

const IDEAS: { label: string; tag: string; icon: LucideIcon; prompt: string }[] = [
  { label: "Floating islands", tag: "Adventure", icon: Castle, prompt: "A knight crossing floating islands, collecting crystals before sunset." },
  { label: "Neon canyon racer", tag: "Racing", icon: CarFront, prompt: "Low-poly racing through a neon canyon at night." },
  { label: "Lighthouse vs fog", tag: "Defense", icon: TowerControl, prompt: "A lighthouse keeper holding the coast against fog creatures." },
  { label: "Turtle-back farm", tag: "Cozy", icon: Turtle, prompt: "A cozy farm on the back of a giant sleeping turtle." },
];

const MAX = 2000;
const CELLS = 24;
const fmt = (n: number) => n.toLocaleString("en-US");

function SparkMeter({ option, balance }: { option: ModelOption; balance: number }) {
  const e = option.estimate.firstBuild;
  const scale = Math.max(balance, e.highSparks, 1);
  const low = Math.max(1, Math.round((e.lowSparks / scale) * CELLS));
  const high = Math.max(low, Math.round((e.highSparks / scale) * CELLS));
  const have = Math.round((balance / scale) * CELLS);
  return (
    <span aria-hidden className="flex h-2 items-stretch gap-px">
      {Array.from({ length: CELLS }, (_, i) => (
        <span
          key={i}
          className={cn(
            "w-1.5 rounded-[1px]",
            i < low ? "bg-foreground" : i < high ? (i >= have ? "bg-ember" : "bg-foreground/35") : i < have ? "bg-foreground/10" : "bg-transparent outline outline-1 -outline-offset-1 outline-foreground/10",
          )}
        />
      ))}
    </span>
  );
}

function CostStrip({ current, balance, tight }: { current: ModelOption | undefined; balance: number | null; tight: boolean }) {
  if (!current) {
    return (
      <span className="flex items-center gap-2 text-muted-foreground">
        <KeyRound className="size-3.5 shrink-0" aria-hidden />
        <span>
          Pick a model to see what a build costs.{" "}
          <Link href="/settings/keys" className="font-medium text-ember-text hover:underline">
            Add a key
          </Link>
        </span>
      </span>
    );
  }
  if (current.access.kind === "byok") {
    return (
      <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
        <KeyRound className="size-3.5 shrink-0 text-ember-text" aria-hidden />
        <span className="truncate">
          Uses your {PROVIDER_INFO[current.provider].label} key. {estimateText(current, true)} for a first build, no sparks spent.
        </span>
      </span>
    );
  }
  const e = current.estimate.firstBuild;
  const range = e.lowSparks === e.highSparks ? fmt(e.lowSparks) : `${fmt(e.lowSparks)} to ${fmt(e.highSparks)}`;
  return (
    <span className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
      <span className={cn("flex items-center gap-2 tabular-nums", tight ? "text-ember-text" : "text-foreground")}>
        {tight ? <TriangleAlert className="size-3.5 shrink-0" aria-hidden /> : <Spark size={14} />}
        <span>
          First build <span className="font-medium">~{range}</span> sparks
        </span>
      </span>
      {balance !== null && (
        <span className="ml-auto flex items-center gap-3 text-muted-foreground tabular-nums">
          <SparkMeter option={current} balance={balance} />
          <span>
            <span className="font-medium text-foreground">{fmt(balance)}</span> available
          </span>
        </span>
      )}
    </span>
  );
}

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
  const noModels = models.every((m) => m.access.kind === "locked");
  const pick = (prompt: string) => {
    setValue(prompt);
    setError(null);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(prompt.length, prompt.length);
    });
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
    <div className="w-full text-left">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        aria-busy={pending || undefined}
        className={cn(
          "group/composer relative overflow-hidden rounded-xl border border-border bg-card shadow-float transition-[border-color,box-shadow] duration-200",
          "focus-within:border-ember/70 focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--ember)_14%,transparent),var(--shadow-float)]",
          error && "border-destructive/60",
        )}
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
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
          rows={4}
          maxLength={MAX}
          autoFocus
          readOnly={pending}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "prompt-error" : "prompt-hint"}
          placeholder="A knight crossing floating islands, collecting crystals before the sun sets…"
          className="min-h-36 resize-none border-0 bg-transparent px-5 pt-5 pb-2 text-body shadow-none placeholder:text-muted-foreground/70 focus-visible:ring-0 sm:min-h-40 dark:bg-transparent"
        />
        <div className="@container flex items-center gap-2 px-3 pb-3">
          <ModelPicker options={models} value={model} onChange={setModel} disabled={pending} side="bottom" balance={balance} showEstimate={false} className="border border-border bg-background/60 text-foreground hover:bg-muted" />
          {value.length > MAX * 0.8 && (
            <span className={cn("text-caption tabular-nums", value.length >= MAX ? "text-destructive" : "text-muted-foreground")}>
              {fmt(value.length)} / {fmt(MAX)}
            </span>
          )}
          <span id="prompt-hint" className="ml-auto hidden items-center gap-1 text-caption whitespace-nowrap text-muted-foreground @lg:flex">
            <Kbd>{modKey}</Kbd>
            <Kbd>Enter</Kbd>
            <span className="ml-1">to forge</span>
          </span>
          <Button type="submit" variant="ember" disabled={empty || pending} className="ml-auto shrink-0 @lg:ml-1">
            {pending ? (
              <>
                <PixelLoader /> Forging
              </>
            ) : (
              <>
                Forge <ArrowUp data-icon="inline-end" />
              </>
            )}
          </Button>
        </div>
        <div className="flex min-h-11 items-center border-t border-hairline bg-surface/60 px-4 py-2.5 text-caption">
          <CostStrip current={current} balance={balance} tight={tight} />
        </div>
      </form>

      {tight && current && balance !== null && (
        <div role="status" className="mt-3 flex items-start gap-3 rounded-xl border border-ember/40 bg-ember-soft/40 px-4 py-3 text-ui">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-ember-text" aria-hidden />
          <div className="min-w-0">
            <p>{balanceWarning(current, balance)}</p>
            <p className="mt-2 flex flex-wrap items-center gap-2">
              {cheaper && (
                <Button type="button" size="sm" variant="outline" onClick={() => setModel(cheaper.id)} disabled={pending}>
                  Use {cheaper.label} ({estimateText(cheaper, true)})
                </Button>
              )}
              <Link href="/settings/billing" className="rounded-md px-2 py-1 font-medium text-ember-text hover:underline">
                Get sparks
              </Link>
              <Link href="/settings/keys" className="rounded-md px-2 py-1 font-medium text-ember-text hover:underline">
                Add your own key
              </Link>
            </p>
          </div>
        </div>
      )}
      {noModels && (
        <div role="status" className="mt-3 flex items-start gap-3 rounded-xl border border-border bg-card px-4 py-3 text-ui">
          <KeyRound className="mt-0.5 size-4 shrink-0 text-ember-text" aria-hidden />
          <p>
            No model is ready yet.{" "}
            <Link href="/settings/keys" className="font-medium text-ember-text hover:underline">
              Add an API key
            </Link>{" "}
            or{" "}
            <Link href="/settings/billing" className="font-medium text-ember-text hover:underline">
              get sparks
            </Link>{" "}
            to start forging.
          </p>
        </div>
      )}
      {error && (
        <p id="prompt-error" role="alert" className="mt-3 flex items-start gap-2 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}

      <section aria-labelledby="ideas-label" className="@container mt-10">
        <h2 id="ideas-label" className="label-meta text-center text-muted-foreground">
          Or start from an idea
        </h2>
        {mobile && (
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {TOUCH_IDEAS.map((idea) => (
              <button
                key={idea.label}
                type="button"
                onClick={() => pick(idea.prompt)}
                disabled={pending}
                className="inline-flex items-center gap-1.5 rounded-sm border border-ember/40 bg-ember-soft/40 px-2.5 py-1 text-ui text-foreground transition-colors hover:bg-ember-soft disabled:opacity-50"
              >
                <Hand className="size-3.5 text-ember-text" aria-hidden />
                {idea.label}
                <span className="sr-only">(touch-ready template)</span>
              </button>
            ))}
          </div>
        )}
        <div className="mt-3 grid grid-cols-1 gap-2 @md:grid-cols-2">
          {IDEAS.map((idea) => {
            const Icon = idea.icon;
            const on = value === idea.prompt;
            return (
              <button
                key={idea.label}
                type="button"
                onClick={() => pick(idea.prompt)}
                disabled={pending}
                aria-pressed={on}
                className={cn(
                  "group/idea flex items-start gap-3 rounded-xl border bg-card/70 p-3 text-left transition-[border-color,background-color,transform] duration-150 hover:-translate-y-px hover:border-foreground/25 hover:bg-card disabled:pointer-events-none disabled:opacity-50",
                  on ? "border-foreground/60 bg-card" : "border-border",
                )}
              >
                <span className={cn("relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-md transition-colors", on ? "bg-ember-soft text-ember-text" : "bg-muted text-muted-foreground group-hover/idea:text-foreground")}>
                  <span aria-hidden className="absolute inset-0 bg-dots text-foreground opacity-40 [--dots-gap:5px]" />
                  <Icon className="relative size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">{idea.label}</span>
                    <span className="shrink-0 text-caption text-muted-foreground">{idea.tag}</span>
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-ui text-muted-foreground">{idea.prompt}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="mt-10 border-t border-hairline pt-8">
        <PlatformPicker targets={where.targets} orientation={where.orientation} onChange={setWhere} disabled={pending} compact />
        {mobile && (
          <p className="mx-auto mt-4 flex max-w-md items-start justify-center gap-1.5 text-center text-ui text-muted-foreground">
            <Hand className="mt-0.5 size-3.5 shrink-0 text-ember-text" aria-hidden />
            <span>{TOUCH_TEMPLATE_NOTE} Smith says so in the brief when your idea fits one.</span>
          </p>
        )}
      </div>
    </div>
  );
}
