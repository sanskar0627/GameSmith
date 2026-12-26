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
      <div className="spanned-right flex flex-1 items-start justify-center px-4 pt-[14vh] pb-16">
        <div className="flex w-full max-w-2xl flex-col items-center text-center">
          <Spark size={28} />
          <h2 className="mt-5 font-display text-display-md sm:text-display-lg">
            What should we <em className="text-ember-text">forge?</em>
          </h2>
          <p className="mt-3 mb-8 max-w-md text-body text-muted-foreground">
            Describe the world, the goal, and what makes it hard. You can change anything after.
          </p>
          {outage && <OutageNotice service={outage} className="mb-4" />}
          <NewGameComposer initialPrompt={initial} models={models} initialModel={pickInitialModel(models, null, balance)} balance={balance} />
        </div>
      </div>
    </>
  );
}
