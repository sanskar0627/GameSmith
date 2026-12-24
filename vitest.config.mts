import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import nextEnv from "@next/env";
import { defineConfig } from "vitest/config";

// Loads .env.test / .env.test.local (Next.js rules: .env.local is skipped in test).
nextEnv.loadEnvConfig(process.cwd());

// The local database password lives in .env.local (shared with `npm run db:up`).
function localPostgresPassword(): string | undefined {
  if (process.env.POSTGRES_PASSWORD) return process.env.POSTGRES_PASSWORD;
  if (!existsSync(".env.local")) return undefined;
  const line = readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("POSTGRES_PASSWORD="));
  return line?.slice("POSTGRES_PASSWORD=".length).trim().replace(/^["']|["']$/g, "") || undefined;
}

// Same shape as lib/db/dev-url.ts (not imported: config files load before the TS toolchain).
const password = localPostgresPassword();
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  (password ? `postgres://gamesmith:${encodeURIComponent(password)}@localhost:5432/gamesmith_test` : undefined);
if (!TEST_DATABASE_URL) {
  throw new Error("Set POSTGRES_PASSWORD (or TEST_DATABASE_URL) in .env.local before running tests.");
}
// Visible to globalSetup (main process) as well as to the test workers below.
process.env.TEST_DATABASE_URL = TEST_DATABASE_URL;
process.env.REDIS_KEY_PREFIX ||= `gs:test:${process.pid}-${Date.now().toString(36)}:`;
const REDIS_KEY_PREFIX = process.env.REDIS_KEY_PREFIX;

const DEVELOPER_ENV_BLANKED = [
  "REDIS_URL",
  "REDIS_PASSWORD",
  "RATE_LIMIT_STORE",
  "AGENT_QUEUE",
  "SANDBOX_MANAGER_URL",
  "SANDBOX_MANAGER_TOKEN",
  "SANDBOX_PREVIEW_ORIGIN",
  "PLAYTEST",
  "PLAYTEST_CHROME_PATH",
  "PLAYTEST_CHROME_SANDBOX",
  "PLAYTEST_PREVIEW_ORIGIN",
  "PLAYTEST_TEMPLATE_DIR",
  "PLAYTEST_SHOTS_DIR",
  "PUBLISH_STORAGE_DIR",
  "PUBLISH_CONTENT_ORIGIN",
  "ANDROID_BUILDER_URL",
  "ANDROID_BUILDER_TOKEN",
  "BLENDER_WORKER_URL",
  "BLENDER_WORKER_TOKEN",
  "CLERK_SECRET_KEY",
];

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      // `server-only` throws outside React Server Components; tests run in plain Node.
      "server-only": fileURLToPath(new URL("./tests/support/empty.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    globalSetup: ["./tests/support/global-setup.ts"],
    setupFiles: ["./tests/support/setup.ts"],
    // Tests share one database, so run files one at a time.
    fileParallelism: false,
    env: {
      ...Object.fromEntries(DEVELOPER_ENV_BLANKED.map((name) => [name, ""])),
      REDIS_KEY_PREFIX,
      DATABASE_URL: TEST_DATABASE_URL,
      TEST_DATABASE_URL,
      // Test-only keyring (two versions, so rotation is exercised). Not a secret.
      KEY_ENCRYPTION_KEYS: `2:${Buffer.alloc(32, 2).toString("base64")},1:${Buffer.alloc(32, 1).toString("base64")}`,
      // Platform keys are opted into per test with vi.stubEnv.
      PLATFORM_ANTHROPIC_API_KEY: "",
      PLATFORM_OPENAI_API_KEY: "",
      PLATFORM_OPENROUTER_API_KEY: "",
      PLATFORM_FAL_KEY: "",
      // Polar: fake product ids and a real-format webhook secret for signed test deliveries.
      POLAR_ACCESS_TOKEN: "",
      POLAR_WEBHOOK_SECRET: `whsec_${Buffer.alloc(24, 7).toString("base64")}`,
      POLAR_PRODUCT_FORGE: "prod_forge",
      POLAR_PRODUCT_STUDIO: "prod_studio",
      POLAR_PRODUCT_PACK_5K: "prod_pack_5k",
      POLAR_PRODUCT_PACK_25K: "prod_pack_25k",
    },
  },
});
