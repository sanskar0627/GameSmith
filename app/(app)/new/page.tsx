import type { Metadata } from "next";
import { NewGameComposer } from "@/components/app/new-game-composer";
import { PageHeader } from "@/components/app/page-header";
import { Spark } from "@/components/brand/spark";
import { OutageNotice } from "@/components/system/outage-notice";
import { pickInitialModel } from "@/lib/ai/models";
import { listModelOptions } from "@/lib/server/ai/access";
import { spendableSparks } from "@/lib/server/billing/summary";
import { agentReadiness, blockingOutage } from "@/lib/server/dependencies";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { title: "New game" };

export default async function NewGamePage({ searchParams }: { searchParams: Promise<{ prompt?: string | string[] }> }) {
  const { prompt } = await searchParams;
  const initial = typeof prompt === "string" ? prompt.slice(0, 2000) : "";
  const user = await ensureUser();
  const [models, balance, readiness] = await Promise.all([listModelOptions(user.id), spendableSparks(user.id), agentReadiness()]);
  const outage = blockingOutage(readiness);

  return (
    <>
      <PageHeader title="New game" />
      <div className="spanned-right relative isolate flex flex-1 items-start justify-center overflow-hidden px-4 pt-[9vh] pb-16 sm:px-6">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[34rem] bg-dots-fade text-foreground [--dots-gap:18px]" />
        <div aria-hidden className="pointer-events-none absolute top-24 left-1/2 -z-10 h-64 w-[36rem] max-w-full -translate-x-1/2 rounded-full bg-ember/10 blur-3xl dark:bg-ember/[0.07]" />
        <div className="flex w-full max-w-2xl flex-col items-center text-center">
          <p className="label-pixel flex items-center gap-2 rounded-sm border border-border bg-card/80 px-2.5 py-1 text-muted-foreground backdrop-blur-sm">
            <Spark size={14} twinkle /> New game
          </p>
          <h2 className="mt-5 font-display text-display-md text-balance sm:text-display-lg">
            What should we <em className="text-ember-text">forge?</em>
          </h2>
          <p className="mt-3 mb-8 max-w-md text-body text-balance text-muted-foreground">
            Describe the world, the goal, and what makes it hard. Smith plans it with you, and you can change anything after.
          </p>
          {outage && <OutageNotice service={outage} className="mb-4" />}
          <NewGameComposer initialPrompt={initial} models={models} initialModel={pickInitialModel(models, null, balance)} balance={balance} />
        </div>
      </div>
    </>
  );
}
