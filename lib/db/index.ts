import "server-only";

import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { serverEnv } from "@/lib/env";

import * as schema from "./schema";
import { STORABLE_SERIALIZERS } from "./storable";

export type Database = PostgresJsDatabase<typeof schema> & { $client: postgres.Sql };

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type Executor = Database | Transaction;

export function createDb(url: string, options: { max?: number } = {}): Database {
  const client = postgres(url, {
    max: options.max ?? 10,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  });
  const database = drizzle(client, { schema });
  Object.assign(client.options.serializers, STORABLE_SERIALIZERS);
  return database;
}

const globalForDb = globalThis as unknown as { __gamesmithDb?: Database; __gamesmithLockDb?: Database };

export function db(): Database {
  if (!globalForDb.__gamesmithDb) {
    globalForDb.__gamesmithDb = createDb(serverEnv().DATABASE_URL);
  }
  return globalForDb.__gamesmithDb;
}

export function gameLockConnections(): number {
  const n = Number(process.env.GAME_LOCK_CONNECTIONS);
  return Number.isInteger(n) && n > 0 ? n : 3;
}

export function gameLockDb(): Database {
  if (!globalForDb.__gamesmithLockDb) {
    globalForDb.__gamesmithLockDb = createDb(serverEnv().DATABASE_URL, { max: gameLockConnections() });
  }
  return globalForDb.__gamesmithLockDb;
}

export async function closeGameLockDb() {
  const lock = globalForDb.__gamesmithLockDb;
  globalForDb.__gamesmithLockDb = undefined;
  await lock?.$client.end();
}

export { schema };
