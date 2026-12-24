/**
 * Applies pending database migrations (./drizzle) and exits.
 *
 *   node dist/migrate.mjs            (production image, DATABASE_URL set)
 *   npm run db:migrate               (development, uses drizzle-kit instead)
 *
 * Holds a Postgres advisory lock while migrating, so two deploys started at
 * once can't apply the same migration twice.
 */
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const LOCK_ID = 727_001; // arbitrary, constant: "gamesmith migrations"

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("[migrate] DATABASE_URL is not set");
  process.exit(1);
}
const folder = process.env.MIGRATIONS_DIR ?? "./drizzle";

const client = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 10 });
const started = performance.now();
try {
  await client`select pg_advisory_lock(${LOCK_ID})`;
  await migrate(drizzle(client), { migrationsFolder: folder });
  const [{ count }] = await client<{ count: number }[]>`select count(*)::int as count from drizzle.__drizzle_migrations`;
  console.log(`[migrate] up to date: ${count} migration(s) applied in total (${Math.round(performance.now() - started)} ms)`);
  await client`select pg_advisory_unlock(${LOCK_ID})`;
  await client.end();
} catch (error) {
  console.error("[migrate] failed:", error instanceof Error ? error.message : error);
  await client.end({ timeout: 1 }).catch(() => {});
  process.exit(1);
}
