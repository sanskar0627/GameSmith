import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Workspace, type WorkspaceGame } from "@/components/workspace/workspace";
import { pickInitialModel } from "@/lib/ai/models";
import { databaseProblem } from "@/lib/db/errors";
import { getDemoVersions } from "@/lib/games/mock";
import type { GameCard } from "@/lib/games/types";
import { listModelOptions } from "@/lib/server/ai/access";
import { activeRun } from "@/lib/server/agent/service";
import { spendableSparks } from "@/lib/server/billing/summary";
import { GameNotFoundError, requireGameAccessFor } from "@/lib/server/games/access";
import { listMessages, listVersions, toChatMessage, toGameVersion } from "@/lib/server/games/queries";
import { ensureUser } from "@/lib/server/users";
import { demoSnapshot, isDemoScenario } from "@/lib/workspace/mock";
import type { ChatMessage, WorkspaceSnapshot } from "@/lib/workspace/types";

type Props = {
  params: Promise<{ gameId: string }>;
  searchParams: Promise<{ demo?: string; panel?: string }>;
};

const isReviewRoute = (gameId: string) => gameId === "demo" && process.env.NODE_ENV !== "production";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { gameId } = await params;
  if (isReviewRoute(gameId)) return { title: "Workspace (review)" };
  const user = await ensureUser().catch((error: unknown) => {
    if (databaseProblem(error)) return null;
    throw error;
  });
  if (!user) return { title: "Workspace" };
  const game = await requireGameAccessFor(gameId, user.id, "write").catch((error: unknown) =>
    databaseProblem(error) ? { title: "Workspace" } : null,
  );
  if (!game) notFound();
  return { title: game.title };
}

export default async function GamePage({ params, searchParams }: Props) {
  const { gameId } = await params;
  const { demo, panel } = await searchParams;
  const initialPanel = panel === "versions" || panel === "share" || panel === "assets" ? panel : undefined;

  const user = await ensureUser();
  const [models, balance] = await Promise.all([listModelOptions(user.id), spendableSparks(user.id)]);

  if (isReviewRoute(gameId)) {
    const scenario = isDemoScenario(demo) ? demo : "thread";
    return (
      <Workspace
        key={`demo:${scenario}`}
        game={{
          id: "demo",
          title: "Floating Islands",
          visibility: "private",
          modelId: pickInitialModel(models),
          isDemo: true,
        }}
        models={models}
        versions={getDemoVersions(REVIEW_GAME)}
        initial={demoSnapshot(scenario)}
        resumeBuild={scenario === "building"}
        initialPanel={initialPanel}
      />
    );
  }

  const game = await requireGameAccessFor(gameId, user.id, "write").catch((error: unknown) => {
    if (error instanceof GameNotFoundError) notFound();
    throw error;
  });
  const [thread, versions, runId] = await Promise.all([
    listMessages(game.id),
    listVersions(game.id),
    activeRun(user.id, game.id),
  ]);
  const messages = thread.map(toChatMessage);

  const last = messages.at(-1);
  const pending = !runId && last?.role === "user" ? textOf(last) : undefined;
  const initial: WorkspaceSnapshot = {
    messages,
    build: game.currentVersion > 0 ? { status: "ready", version: game.currentVersion } : { status: "empty" },
    activity: { state: "idle" },
  };
  const workspaceGame: WorkspaceGame = {
    id: game.id,
    title: game.title,
    visibility: game.visibility,
    modelId: game.modelId ?? pickInitialModel(models, null, balance),
    isDemo: false,
  };

  return (
    <Workspace
      key={game.id}
      game={workspaceGame}
      versions={versions.map(toGameVersion)}
      models={models}
      balance={balance}
      initial={initial}
      autoPrompt={pending}
      activeRunId={runId}
      initialPanel={initialPanel}
    />
  );
}

function textOf(message: ChatMessage): string | undefined {
  const text = message.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join("\n")
    .trim();
  return text || undefined;
}

const REVIEW_GAME: GameCard = {
  id: "demo",
  title: "Floating Islands",
  status: "ready",
  version: 2,
  genre: "Adventure",
  pitch: "",
  createdAt: new Date(Date.UTC(2026, 9, 9, 10)).toISOString(),
  updatedAt: new Date(Date.UTC(2026, 9, 9, 11)).toISOString(),
  visibility: "private",
  coverSeed: 11,
};
