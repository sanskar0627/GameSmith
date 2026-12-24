import type { Board, BoardEdge, BoardNode, Story, TableColumn } from "../types";

/**
 * Board 5: the Postgres schema. The tables, columns and foreign keys are
 * read from lib/db/schema.ts at build time (see ../schema.ts), so this board
 * can't drift from the code. Only the notes and stories are written by hand.
 */

export type TableInfo = {
  name: string;
  columns: TableColumn[];
  /** Foreign keys: this table's column -> referenced table. */
  refs: { column: string; table: string; onDelete?: string }[];
  /** Unique indexes, partial ones included (for notes). */
  uniques: string[];
};

export const TABLE_WIDTH = 300;
const MAX_ROWS = 8;
const ROW = 19;
const TOP = 60;
const COLUMN_GAP = 90;
const STACK_GAP = 34;
const MAX_STACK = 3;
const MARGIN = 40;

export function tableHeight(rows: number, more: boolean): number {
  return TOP + rows * ROW + (more ? ROW : 0) + 10;
}

/** Key columns first (pk, fk, unique), then the rest in schema order. */
export function visibleColumns(table: TableInfo): { shown: TableColumn[]; hidden: number } {
  const rank = (c: TableColumn) => (c.key === "pk" ? 0 : c.key === "fk" ? 1 : c.key === "uq" ? 2 : 3);
  const ordered = table.columns.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i);
  const limit = table.columns.length > MAX_ROWS ? MAX_ROWS - 1 : MAX_ROWS;
  const shown = ordered.slice(0, limit).map(({ c }) => c);
  return { shown, hidden: table.columns.length - shown.length };
}

/** Depth = longest chain of foreign keys up to a table with none. */
export function tableDepths(tables: TableInfo[]): Map<string, number> {
  const byName = new Map(tables.map((t) => [t.name, t]));
  // Does `from` reach `to` by following foreign keys?
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (byName.get(from)?.refs ?? []).some((r) => reaches(r.table, to, seen));
  };
  // An optional pointer that closes a cycle (games.published_build_id ->
  // game_builds -> games) doesn't decide the layout: the owning side does.
  const counts = (table: TableInfo, ref: TableInfo["refs"][number]) =>
    ref.table !== table.name && byName.has(ref.table) && !(ref.onDelete === "set null" && reaches(ref.table, table.name));
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const walk = (name: string): number => {
    if (depth.has(name)) return depth.get(name)!;
    if (visiting.has(name)) return 0; // any other cycle: stop
    visiting.add(name);
    const table = byName.get(name);
    const parents = (table?.refs ?? []).filter((r) => table && counts(table, r));
    const d = parents.length === 0 ? 0 : Math.max(...parents.map((r) => walk(r.table) + 1));
    visiting.delete(name);
    depth.set(name, d);
    return d;
  };
  for (const t of tables) walk(t.name);
  return depth;
}

/** Lays the tables out left to right by depth, each depth split into stacks of at most three. */
export function buildDataBoard(tables: TableInfo[], notes: Record<string, Pick<BoardNode, "about" | "facts">> = {}): Board {
  const depths = tableDepths(tables);
  const maxDepth = Math.max(0, ...depths.values());
  const nodes: BoardNode[] = [];
  const centerY = new Map<string, number>();
  let x = MARGIN;
  let tallest = 0;

  for (let d = 0; d <= maxDepth; d++) {
    const group = tables.filter((t) => depths.get(t.name) === d);
    // Order by where their parents sit, so lines cross less.
    const anchor = (t: TableInfo) => {
      const ys = t.refs.map((r) => centerY.get(r.table)).filter((y): y is number => y !== undefined);
      return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0;
    };
    // Tables that others point at go in the last stack, next to their children.
    const children = (t: TableInfo) => tables.filter((o) => o.refs.some((r) => r.table === t.name && o.name !== t.name)).length;
    group.sort((a, b) => children(a) - children(b) || anchor(a) - anchor(b) || a.name.localeCompare(b.name));
    for (let start = 0; start < group.length; start += MAX_STACK) {
      let y = MARGIN;
      for (const table of group.slice(start, start + MAX_STACK)) {
        const { shown, hidden } = visibleColumns(table);
        const h = tableHeight(shown.length, hidden > 0);
        const note = notes[table.name];
        const columns: TableColumn[] = hidden > 0 ? [...shown, { name: `+ ${hidden} more`, type: "" }] : shown;
        nodes.push({
          id: table.name,
          x,
          y,
          w: TABLE_WIDTH,
          h,
          kind: "table",
          title: table.name,
          columns,
          about: note?.about ?? "A table in lib/db/schema.ts.",
          facts: [
            ...(note?.facts ?? []),
            ...table.refs.map((r) => `${r.column} references ${r.table}${r.onDelete ? `, on delete ${r.onDelete}` : ""}`),
            ...table.uniques.map((u) => `Unique: ${u}`),
          ],
          file: "lib/db/schema.ts",
        });
        centerY.set(table.name, y + h / 2);
        y += h + STACK_GAP;
      }
      tallest = Math.max(tallest, y - STACK_GAP);
      x += TABLE_WIDTH + COLUMN_GAP;
    }
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rowAt = (node: BoardNode, column: string) => {
    const shown = node.columns ?? [];
    const index = shown.findIndex((c) => c.name === column);
    const row = index < 0 ? shown.length - 1 : index;
    return (TOP + row * ROW + ROW / 2 - 4) / node.h;
  };

  const edges: BoardEdge[] = [];
  for (const table of tables) {
    const child = byId.get(table.name);
    if (!child) continue;
    for (const ref of table.refs) {
      const parent = byId.get(ref.table);
      if (!parent || parent === child) continue;
      // Normally the parent sits to the left; a pointer that closes a cycle goes the other way.
      const forward = parent.x > child.x;
      edges.push({
        id: `fk-${table.name}-${ref.column}`,
        from: [child.id, forward ? "right" : "left", rowAt(child, ref.column)],
        to: [parent.id, forward ? "left" : "right", rowAt(parent, "id")],
        pull: 18,
      });
    }
  }

  return {
    id: "data",
    title: "Data model",
    summary: "Every Postgres table and foreign key, read from the Drizzle schema when the page is built.",
    width: x - COLUMN_GAP + MARGIN,
    height: tallest + MARGIN,
    nodes,
    edges,
  };
}

/** Hand-written notes for known tables. New tables fall back to a plain note. */
export const TABLE_NOTES: Record<string, Pick<BoardNode, "about" | "facts">> = {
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

export const dataStories: Story[] = [
  {
    id: "schema",
    title: "What lives where",
    board: "data",
    steps: [
      {
        title: "Metadata here, files elsewhere",
        text: "Postgres holds users, games, the chat, runs and money. Game source lives in sandbox volumes and snapshot tars; Postgres only points at them. Click a table to see every column.",
        focus: "all",
        file: "lib/db/schema.ts",
      },
      {
        title: "Everything hangs off a user",
        text: "A game belongs to a user. Its versions, messages, runs and sandbox row belong to the game, and all of them are deleted with it (on delete cascade).",
        hops: [
          { edge: "fk-games-owner_id", label: "owner_id" },
          { edge: "fk-game_versions-game_id", label: "game_id" },
          { edge: "fk-messages-game_id", label: "game_id", together: true },
          { edge: "fk-sandboxes-game_id", label: "game_id", together: true },
        ],
        file: "lib/db/schema.ts",
      },
      {
        title: "A run ties work to money",
        text: "agent_runs points at the game and the user. Messages point at the run that wrote them (set null if the run row goes). The ledger records the run's hold and settlement under unique idempotency keys.",
        hops: [
          { edge: "fk-agent_runs-game_id", label: "game_id" },
          { edge: "fk-agent_runs-user_id", label: "user_id", together: true },
          { edge: "fk-messages-run_id", label: "run_id" },
        ],
        active: ["spark_ledger", "wallets"],
        file: "lib/server/billing/runs.ts",
      },
      {
        title: "Money is append-only",
        text: "Every change to a wallet is a ledger row plus a wallet update in one transaction, after locking the wallet row. Purchases and subscriptions are written only by verified Polar webhooks.",
        hops: [
          { edge: "fk-wallets-user_id", label: "user_id" },
          { edge: "fk-spark_ledger-user_id", label: "user_id", together: true },
          { edge: "fk-purchases-user_id", label: "user_id" },
          { edge: "fk-subscriptions-user_id", label: "user_id", together: true },
        ],
        file: "lib/server/billing/wallet.ts",
      },
      {
        title: "Keys stay sealed",
        text: "provider_keys stores ciphertext, IV, tag and keyring version. One row per user and provider.",
        hops: [{ edge: "fk-provider_keys-user_id", label: "user_id" }],
        file: "lib/server/keys.ts",
      },
    ],
  },
];
