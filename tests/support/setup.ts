import { sql } from "drizzle-orm";
import { afterAll, beforeEach } from "vitest";

import { closeGameLockDb, db } from "@/lib/db";

// Every test starts from empty tables.
beforeEach(async () => {
  await db().execute(sql`truncate table users, games, game_versions, messages, webhook_events, provider_keys, wallets, spark_ledger, purchases, subscriptions, agent_runs, sandboxes, run_usage, custom_models cascade`);
});

afterAll(async () => {
  await closeGameLockDb();
  await db().$client.end();
});
