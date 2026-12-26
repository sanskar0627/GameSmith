import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, eq, ne } from "drizzle-orm";
import { Workspace, type RunCost, type WorkspaceGame } from "@/components/workspace/workspace";
import { db } from "@/lib/db";
import { agentRuns } from "@/lib/db/schema";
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
    const snapshot = demoSnapshot(scenario);
    const demoCosts: Record<string, RunCost> = {};
    snapshot.messages.forEach((m, i) => {
      if (m.role === "assistant" && m.parts.some((p) => p.type === "checkpoint")) {
        demoCosts[m.id] = { sparks: 180 + i * 37, byok: false, seconds: 40 + i * 9 };
      }
    });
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
        initial={snapshot}
        runCosts={demoCosts}
        resumeBuild={scenario === "building"}
        initialPanel={initialPanel}
      />
    );
  }

  const game = await requireGameAccessFor(gameId, user.id, "write").catch((error: unknown) => {
    if (error instanceof GameNotFoundError) notFound();
    throw error;
  });
  const [thread, versions, runId, runs] = await Promise.all([
    listMessages(game.id),
    listVersions(game.id),
    activeRun(user.id, game.id),
    listRunCosts(game.id),
  ]);
  const messages = thread.map(toChatMessage);
  const runCosts: Record<string, RunCost> = {};
  for (const row of thread) {
    const run = row.role === "assistant" && row.runId ? runs.get(row.runId) : undefined;
    if (run) runCosts[row.id] = run;
  }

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
      runCosts={runCosts}
    />
  );
}

async function listRunCosts(gameId: string): Promise<Map<string, RunCost>> {
  const rows = await db()
    .select({
      id: agentRuns.id,
      sparks: agentRuns.sparksCharged,
      mode: agentRuns.billingMode,
      createdAt: agentRuns.createdAt,
      settledAt: agentRuns.settledAt,
    })
    .from(agentRuns)
    .where(and(eq(agentRuns.gameId, gameId), ne(agentRuns.status, "running")));
  return new Map(
    rows.map((r) => [
      r.id,
      {
        sparks: r.sparks,
        byok: r.mode === "byok",
        seconds: r.settledAt ? Math.max(1, Math.round((r.settledAt.getTime() - r.createdAt.getTime()) / 1000)) : null,
      },
    ]),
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
