import type { Detail, FlowStep, FlowView, PartInfo, Placement, Scene, Wire } from "../types";

export type TableColumn = { name: string; type: string; key?: "pk" | "fk" | "uq" };

export type TableInfo = {
  name: string;
  columns: TableColumn[];
  refs: { column: string; table: string; onDelete?: string }[];
  uniques: string[];
};

type Note = { about: string; facts?: string[] };

export const TABLE_NOTES: Record<string, Note> = {
  users: {
    about: "One row per Clerk user; the primary key is the Clerk user id. Deleting the account clears personal fields and deletes saved keys.",
    facts: ["Created by the Clerk webhook, or lazily on the first visit"],
  },
  webhook_events: {
    about: "One row per processed webhook delivery (Clerk's svix id, or polar:<id>). Inserted in the same transaction as the change, so retries are no-ops.",
  },
  games: {
    about: "A game's metadata. Its files are not here: they live in the sandbox volume and snapshots. Soft deleted so the library can offer undo.",
    facts: ["current_version is the latest playable version (0 = nothing built)", "visibility link makes /play readable by anyone with the URL"],
  },
  game_versions: {
    about: "One row per playable version. snapshot_key names the tar the manager saved (v1, v2, ...), which is what restore and download use.",
  },
  messages: {
    about: "The chat thread. parts is JSONB shaped like AI SDK message parts (text, tool, ask, brief, checkpoint, error, notice), the same shapes the live stream uses.",
  },
  agent_runs: {
    about: "One agent turn and its billing record: who pays, what was held, what was charged, tokens and cost. The heartbeat lets dead runs be found.",
    facts: ["Only one running run per game (partial unique index)", "sparks_charged can never exceed the hold (check constraint)"],
  },
  sandboxes: {
    about: "The last known state of a game's sandbox, as seen by the app. The manager is the source of truth; this row is for the UI and the reaper.",
  },
  provider_keys: {
    about: "Saved BYOK keys, encrypted with AES-256-GCM and bound to user and provider. Only last4 is ever shown.",
  },
  wallets: {
    about: "Spendable sparks in two buckets: granted (this period's allowance, expires) and purchased (packs, never expire). Both have >= 0 checks.",
  },
  spark_ledger: {
    about: "Append-only record of every wallet change, with a unique idempotency key. Per user it always sums to the wallet.",
  },
  purchases: {
    about: "Polar orders (packs and subscription payments), unique per provider order id.",
  },
  game_memory: {
    about: "Project memory for the agent, one row per game: the build plan, a file map, decisions, preferences, known issues and a summary of old turns. Loaded when a run starts, saved when it ends.",
  },
  run_usage: {
    about: "Token usage per run and model: input, output, cache reads and writes, list-price cost, sparks charged, and why a run failed. Feeds the usage page and cost estimates.",
  },
  custom_models: {
    about: "OpenRouter models a user added themselves, with their context window and prices, so cost estimates work for models outside the built-in catalog.",
  },
  game_builds: {
    about: "Static builds made for publishing. The content key in the URL is random; /play serves the game's published build from build storage, with no sandbox running.",
  },
  subscriptions: {
    about: "Mirror of the user's Polar subscription, kept current by webhooks. The primary key is Polar's subscription id.",
  },
};

type Cluster = { id: string; title: string; role: string; icon: PartInfo["icon"]; tables: string[]; what: string; why: string };

export const CLUSTERS: Cluster[] = [
  {
    id: "accounts",
    title: "Accounts",
    role: "Users and their keys",
    icon: "user",
    tables: ["users", "provider_keys", "custom_models", "webhook_events"],
    what: "One row per Clerk user, their sealed API keys, their own OpenRouter models, and every webhook delivery already handled.",
    why: "Everything else hangs off a user, so deleting an account reaches every table that belongs to it.",
  },
  {
    id: "games",
    title: "Games",
    role: "Games and their history",
    icon: "play",
    tables: ["games", "game_versions", "game_memory", "messages", "sandboxes", "game_assets", "game_services", "game_builds"],
    what: "A game's metadata, its playable versions, the chat, the agent's project memory, generated assets and published builds.",
    why: "The game's files are not here. They live in the sandbox volume and snapshots, and these rows point at them.",
  },
  {
    id: "runs",
    title: "Agent runs",
    role: "Work and its cost",
    icon: "worker",
    tables: ["agent_runs", "run_usage"],
    what: "One row per agent turn with who pays, what was held and charged, and token usage per model.",
    why: "A partial unique index allows only one running run per game, and the charge can never exceed the hold.",
  },
  {
    id: "sparks",
    title: "Sparks",
    role: "Wallet and ledger",
    icon: "money",
    tables: ["wallets", "spark_ledger", "purchases", "subscriptions"],
    what: "Spendable sparks in two buckets, an append-only ledger of every change, Polar orders and subscriptions.",
    why: "Every wallet change is a ledger row in the same transaction, under a unique idempotency key.",
  },
  {
    id: "players",
    title: "Players",
    role: "Scores, saves, sessions",
    icon: "user",
    tables: ["play_players", "play_sessions", "play_scores", "play_best", "play_saves", "play_achievements", "play_player_days"],
    what: "What published games remember about their players: sessions, scores and best scores, saves and achievements.",
    why: "Players are anonymous per game, so a game can keep scores without knowing who anyone is.",
  },
  {
    id: "stats",
    title: "Play stats",
    role: "Daily rollups",
    icon: "chart",
    tables: ["play_batches", "play_daily", "play_level_daily", "play_event_daily"],
    what: "Per-game daily counts of plays, levels and events, written in batches.",
    why: "Rollups keep the stats page fast without scanning every session.",
  },
  {
    id: "shipping",
    title: "Shipping",
    role: "Stores and portals",
    icon: "ship",
    tables: ["app_projects", "native_builds", "store_connections", "store_releases", "portal_connections", "portal_settings", "portal_releases"],
    what: "App store projects, native Android and iOS builds, store and portal connections, and releases.",
    why: "A release always points at the exact build it shipped.",
  },
];

const OVERVIEW_LINKS: (Wire & { a: string; b: string })[] = [
  { a: "c-accounts", b: "c-games", label: "owner_id" },
  { a: "c-games", b: "c-runs", label: "game_id" },
  { a: "c-games", b: "c-shipping", label: "game_id" },
  { a: "c-games", b: "c-players", label: "game_id" },
  { a: "c-games", b: "c-stats", from: "right", to: "left", at: 0.8 },
  { a: "c-accounts", b: "c-sparks", from: "top", to: "top", via: [{ x: 204, y: 48 }, { x: 860, y: 48 }], label: "user_id" },
];

const CLUSTER_PLACES: Record<string, { x: number; y: number }> = {
  accounts: { x: 96, y: 260 },
  runs: { x: 424, y: 104 },
  games: { x: 424, y: 260 },
  shipping: { x: 424, y: 416 },
  sparks: { x: 752, y: 104 },
  players: { x: 752, y: 260 },
  stats: { x: 752, y: 416 },
};

const TABLE_W = 216;
const TABLE_H = 60;
const ROW_PITCH = 76;
const MAX_PITCH = 296;

export function clusterOf(table: string): Cluster | undefined {
  return CLUSTERS.find((c) => c.tables.includes(table));
}

export function mainParent(table: TableInfo, cluster: Cluster, tables: TableInfo[]): string | null {
  const byName = new Map(tables.map((t) => [t.name, t]));
  const depth = (name: string, seen: Set<string>): number => {
    if (seen.has(name)) return 0;
    const next = new Set(seen).add(name);
    const parents = (byName.get(name)?.refs ?? []).filter(
      (r) => r.table !== name && cluster.tables.includes(r.table) && !(r.onDelete === "set null" && (byName.get(r.table)?.refs ?? []).some((back) => back.table === name)),
    );
    return parents.length ? 1 + Math.max(...parents.map((r) => depth(r.table, next))) : 0;
  };
  const closesCycle = (r: TableInfo["refs"][number]) => r.onDelete === "set null" && (byName.get(r.table)?.refs ?? []).some((back) => back.table === table.name);
  const refs = table.refs.filter((r) => r.table !== table.name && !closesCycle(r));
  const inside = refs
    .filter((r) => cluster.tables.includes(r.table))
    .sort((a, b) => depth(b.table, new Set([table.name])) - depth(a.table, new Set([table.name])))[0];
  return (inside ?? refs[0])?.table ?? null;
}

function tableDetail(table: TableInfo, tables: TableInfo[], cluster: Cluster | undefined): Detail {
  const note = TABLE_NOTES[table.name];
  const parent = cluster ? mainParent(table, cluster, tables) : null;
  const parentRef = table.refs.find((r) => r.table === parent);
  const children = tables.filter((t) => t.name !== table.name && t.refs.some((r) => r.table === table.name)).map((t) => t.name);
  return {
    kind: "Postgres table",
    what: note?.about ?? `One of the ${cluster?.title.toLowerCase() ?? "other"} tables, with ${table.columns.length} columns. Its columns are listed below.`,
    why:
      parentRef?.onDelete === "cascade"
        ? `Deleted together with its ${parent} row.`
        : parent
          ? `Points at ${parent}.`
          : "A root table: other tables point at it.",
    talks: [...new Set([...table.refs.map((r) => r.table).filter((t) => t !== table.name), ...children])],
    facts: [
      ...(note?.facts ?? []),
      ...table.refs.map((r) => `${r.column} references ${r.table}${r.onDelete ? `, on delete ${r.onDelete}` : ""}`),
      ...table.uniques.map((u) => `Unique: ${u}`),
    ],
    file: "lib/db/schema.ts",
    columns: table.columns,
  };
}

function clusterScene(cluster: Cluster, tables: TableInfo[], height: number): Scene {
  const byName = new Map(tables.map((t) => [t.name, t]));
  const members = cluster.tables.filter((name) => byName.has(name));
  const parentOf = new Map(members.map((name) => [name, mainParent(byName.get(name)!, cluster, tables)]));
  const contexts = [...new Set(members.map((name) => parentOf.get(name)).filter((p): p is string => !!p && !members.includes(p)))];
  const childrenOf = (name: string) => members.filter((m) => parentOf.get(m) === name);
  const roots = [...contexts, ...members.filter((m) => !parentOf.get(m))];
  const parts: Placement[] = [];
  const wires: Wire[] = [];
  let row = 0;
  let deepest = 0;
  const depthOf = (name: string): number => {
    const parent = parentOf.get(name);
    return parent && members.includes(parent) ? 1 + depthOf(parent) : contexts.length ? 1 : 0;
  };
  const maxDepth = Math.max(0, ...members.map(depthOf));
  const COLUMN_PITCH = maxDepth ? Math.min(MAX_PITCH, Math.floor((1000 - TABLE_W) / maxDepth)) : MAX_PITCH;
  const place = (name: string, depth: number) => {
    deepest = Math.max(deepest, depth);
    const myRow = row;
    const kids = childrenOf(name);
    parts.push({ id: name, x: depth * COLUMN_PITCH, y: myRow * ROW_PITCH, w: TABLE_W, h: TABLE_H, tone: contexts.includes(name) ? "context" : undefined });
    if (kids.length === 0) row += 1;
    kids.forEach((kid) => {
      wires.push({ a: name, b: kid, from: "right", to: "left", at: 0.5, bt: 0.5, mid: depth * COLUMN_PITCH + TABLE_W + Math.round((COLUMN_PITCH - TABLE_W) / 2) });
      place(kid, depth + 1);
    });
  };
  for (const root of roots) place(root, 0);
  const usedWidth = deepest * COLUMN_PITCH + TABLE_W;
  const usedHeight = (row - 1) * ROW_PITCH + TABLE_H;
  const offsetX = Math.round((1040 - usedWidth) / 2);
  const offsetY = Math.max(72, Math.round((height - usedHeight) / 2) + 16);
  for (const part of parts) {
    part.x += offsetX;
    part.y += offsetY;
  }
  for (const wire of wires) wire.mid = (wire.mid ?? 0) + offsetX;
  return {
    id: `cluster-${cluster.id}`,
    title: cluster.title,
    parent: "clusters",
    group: `c-${cluster.id}`,
    bands: [],
    parts,
    wires,
  };
}

export function buildDataView(tables: TableInfo[]): FlowView {
  const height = 600;
  const parts: Record<string, PartInfo> = {};
  for (const table of tables) {
    const cluster = clusterOf(table.name);
    parts[table.name] = {
      title: table.name,
      role: `${table.columns.length} columns`,
      icon: "table",
      mono: true,
      detail: tableDetail(table, tables, cluster),
    };
  }
  for (const cluster of CLUSTERS) {
    parts[`c-${cluster.id}`] = {
      title: cluster.title,
      role: cluster.role,
      icon: cluster.icon,
      expands: `cluster-${cluster.id}`,
      detail: {
        kind: `${cluster.tables.length} tables`,
        what: cluster.what,
        why: cluster.why,
        talks: cluster.tables,
        file: "lib/db/schema.ts",
      },
    };
  }
  const overview: Scene = {
    id: "clusters",
    title: "Data model",
    bands: [],
    parts: CLUSTERS.map((c) => ({ id: `c-${c.id}`, ...CLUSTER_PLACES[c.id], w: 216, h: 80 })),
    wires: OVERVIEW_LINKS,
  };
  const steps: FlowStep[] = [
    {
      title: "Metadata here, files elsewhere",
      text: "Postgres holds users, games, the chat, runs, money and what players do in published games. Game source lives in sandbox volumes and snapshots; Postgres only points at it. Open a group to see its tables.",
      scene: "clusters",
      file: "lib/db/schema.ts",
    },
    {
      title: "Everything hangs off a user",
      text: "A user owns games and a wallet. A game owns its runs, its players and its store releases. Lines show the main links; each table lists all of its foreign keys.",
      scene: "clusters",
      hops: [
        { from: "c-accounts", to: "c-games", label: "owner_id" },
        { from: "c-games", to: "c-runs", label: "game_id" },
        { from: "c-accounts", to: "c-sparks", label: "user_id" },
      ],
    },
    {
      title: "A game and its parts",
      text: "Versions, messages, project memory and the sandbox row all belong to the game and are deleted with it.",
      scene: "cluster-games",
      file: "lib/db/schema.ts",
      hops: [
        { from: "users", to: "games", label: "owner_id" },
        { from: "games", to: "game_versions", label: "game_id" },
        { from: "games", to: "messages", label: "game_id" },
        { from: "games", to: "game_memory", label: "game_id" },
      ],
    },
    {
      title: "A run ties work to money",
      text: "agent_runs points at the game and the user, and run_usage records tokens and cost per model. The ledger records each run's hold and settlement under unique keys.",
      scene: "cluster-runs",
      file: "lib/server/billing/runs.ts",
      hops: [
        { from: "games", to: "agent_runs", label: "game_id" },
        { from: "agent_runs", to: "run_usage", label: "run_id" },
      ],
    },
    {
      title: "Money is append-only",
      text: "Every wallet change is a ledger row plus a wallet update in one transaction. Purchases and subscriptions are written only by verified Polar webhooks.",
      scene: "cluster-sparks",
      file: "lib/server/billing/wallet.ts",
      hops: [
        { from: "users", to: "wallets", label: "user_id" },
        { from: "users", to: "spark_ledger", label: "user_id" },
        { from: "users", to: "purchases", label: "user_id" },
      ],
    },
    {
      title: "What players leave behind",
      text: "Published games can keep anonymous players, their sessions, scores and saves, all scoped to one game.",
      scene: "cluster-players",
      file: "lib/server/play/service.ts",
      hops: [
        { from: "games", to: "play_players", label: "game_id" },
        { from: "play_players", to: "play_sessions", label: "player_id" },
        { from: "play_sessions", to: "play_scores", label: "session_id" },
      ],
    },
  ];
  return {
    kind: "flow",
    id: "data",
    title: "Data model",
    summary: "Every Postgres table, grouped, read from the Drizzle schema when the page is built.",
    tour: "What lives where",
    width: 1040,
    height,
    root: "clusters",
    parts,
    scenes: [overview, ...CLUSTERS.map((c) => clusterScene(c, tables, height))],
    steps,
  };
}
