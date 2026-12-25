import { ArrowRight, ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

import { FileChip } from "./panel";
import { ICONS } from "./icons";
import type { Detail, IconName, View } from "./types";

type Item = { id: string; title: string; role: string; icon: IconName; mono?: boolean; detail: Detail; inside: { title: string; role: string; mono?: boolean }[] };

function itemsOf(view: View): Item[] {
  if (view.kind === "sequence") return view.actors.map((a) => ({ ...a, inside: [] }));
  const root = view.scenes.find((s) => s.id === view.root)!;
  return root.parts.map((place) => {
    const info = view.parts[place.id];
    const scene = info.expands ? view.scenes.find((s) => s.id === info.expands) : undefined;
    const inside = (scene?.parts ?? []).filter((p) => p.tone !== "context").map((p) => view.parts[p.id]);
    return { id: place.id, title: info.title, role: info.role, icon: info.icon, mono: info.mono, detail: info.detail, inside };
  });
}

function stepsOf(view: View) {
  if (view.kind === "sequence") {
    const names = Object.fromEntries(view.actors.map((a) => [a.id, a.title]));
    return view.steps.map((step) => ({
      ...step,
      lines: step.messages.map((id) => {
        const m = view.messages.find((message) => message.id === id)!;
        return { from: names[m.from], to: names[m.to], label: m.label };
      }),
    }));
  }
  return view.steps.map((step) => ({
    ...step,
    lines: (step.hops ?? []).map((hop) => ({ from: view.parts[hop.from].title, to: view.parts[hop.to].title, label: hop.label })),
  }));
}

export function Stepper({ view, activeStep }: { view: View; activeStep: number }) {
  const items = itemsOf(view);
  const steps = stepsOf(view);
  return (
    <div className="mx-auto w-full max-w-2xl px-4 pt-6 pb-16 sm:px-6">
      <p className="text-body text-muted-foreground text-pretty">{view.summary}</p>

      <section aria-labelledby={`${view.id}-tour`} className="mt-8">
        <h2 id={`${view.id}-tour`} className="font-display text-display-sm">
          {view.tour}
        </h2>
        <ol className="mt-5">
          {steps.map((step, i) => (
            <li key={step.title} id={`${view.id}-step-${i + 1}`} className="relative flex gap-4 pb-8 last:pb-0">
              <span aria-hidden="true" className={cn("absolute top-8 bottom-0 left-[13px] w-px bg-border", i === steps.length - 1 && "hidden")} />
              <span
                aria-hidden="true"
                className={cn(
                  "relative grid size-7 shrink-0 place-items-center rounded-sm font-mono text-caption tabular-nums",
                  i === activeStep ? "bg-foreground text-background" : "border border-border bg-background text-muted-foreground",
                )}
              >
                {i + 1}
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <h3 className="text-base font-medium text-balance">
                  <span className="sr-only">Step {i + 1}: </span>
                  {step.title}
                </h3>
                <p className="mt-1.5 text-body text-pretty">{step.text}</p>
                {step.why ? <p className="mt-2 border-l-2 border-ember pl-3 text-sm leading-relaxed text-muted-foreground">{step.why}</p> : null}
                {step.lines.length ? (
                  <ol className="mt-3 space-y-1 rounded-md bg-muted/60 px-3 py-2.5" aria-label="The path">
                    {step.lines.map((line, j) => (
                      <li key={`${line.from}-${line.to}-${j}`} className="flex gap-2.5 text-ui">
                        <span className="w-4 shrink-0 font-mono text-caption leading-5 text-muted-foreground tabular-nums">{j + 1}</span>
                        <span className="min-w-0">
                          <span className="font-medium">
                            {line.from}
                            <ArrowRight className="mx-1 inline size-3 align-[-1px]" aria-label="to" />
                            {line.to}
                          </span>
                          <span className="text-muted-foreground">, {line.label}</span>
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {step.file ? <FileChip file={step.file} /> : null}
              </div>
            </li>
          ))}
        </ol>
      </section>
      <section aria-labelledby={`${view.id}-parts`} className="mt-12">
        <h2 id={`${view.id}-parts`} className="font-display text-display-sm">
          The parts
        </h2>
        <ul className="mt-4 space-y-2">
          {items.map((item) => {
            const Icon = ICONS[item.icon];
            return (
              <li key={item.id}>
                <details className="group rounded-[10px] border border-border bg-card">
                  <summary className="flex cursor-pointer list-none items-center gap-3 rounded-[10px] px-4 py-3 [&::-webkit-details-marker]:hidden">
                    <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
                      <Icon className="size-4 text-foreground/80" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-sm font-medium", item.mono && "font-mono")}>{item.title}</span>
                      <span className="block truncate text-ui text-muted-foreground">{item.role}</span>
                    </span>
                    {item.inside.length ? <span className="shrink-0 text-caption text-muted-foreground">{item.inside.length} parts</span> : null}
                    <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <div className="border-t border-hairline px-4 pt-3 pb-4">
                    <p className="text-body text-pretty">{item.detail.what}</p>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground text-pretty">{item.detail.why}</p>
                    {item.inside.length ? (
                      <ul className="mt-3 space-y-1.5">
                        {item.inside.map((part) => (
                          <li key={part.title} className="flex items-baseline justify-between gap-3 text-ui">
                            <span className={cn("font-medium", part.mono && "font-mono")}>{part.title}</span>
                            <span className="text-right text-muted-foreground">{part.role}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      </section>

    </div>
  );
}
