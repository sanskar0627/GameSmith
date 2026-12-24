import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ShipWizard } from "@/components/ship/ship-wizard";
import { GameNotFoundError } from "@/lib/server/games/access";
import { shipState } from "@/lib/server/ship/state";
import { ensureUser } from "@/lib/server/users";
import { WIZARD_STEPS, type WizardStep } from "@/lib/ship/types";

type Props = {
  params: Promise<{ gameId: string }>;
  searchParams: Promise<{ step?: string }>;
};

export const metadata: Metadata = { title: "Ship to app stores" };

/** Ship wizard: package the published game for Google Play and the App Store. Owner only (404 otherwise). */
export default async function ShipPage({ params, searchParams }: Props) {
  const { gameId } = await params;
  const { step } = await searchParams;
  const user = await ensureUser();
  const state = await shipState(user.id, gameId).catch((error: unknown) => {
    if (error instanceof GameNotFoundError) notFound();
    throw error;
  });
  const initialStep = WIZARD_STEPS.includes(step as WizardStep) ? (step as WizardStep) : undefined;
  return <ShipWizard initial={state} initialStep={initialStep} />;
}
