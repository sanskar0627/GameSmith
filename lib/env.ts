import "server-only";

import { createHash } from "node:crypto";

import { z } from "zod";

import { parseKeyring } from "@/lib/crypto/keyring";
import { devDatabaseUrl } from "@/lib/db/dev-url";

const optionalSecret = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const schema = z.object({
  DATABASE_URL: z
    .string({
      error: "DATABASE_URL is not set. Add it, or POSTGRES_PASSWORD for the local database, to .env.local (see .env.example).",
    })
    .refine((v) => /^postgres(ql)?:\/\//.test(v), "DATABASE_URL must be a postgres:// URL"),
  CLERK_WEBHOOK_SIGNING_SECRET: optionalSecret,
  KEY_ENCRYPTION_KEYS: z
    .string({ error: "KEY_ENCRYPTION_KEYS is not set. Generate one (see README) and add it to the environment." })
    .superRefine((v, ctx) => {
      try {
        parseKeyring(v);
      } catch (error) {
        ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "Invalid keyring" });
      }
    }),
  PLATFORM_ANTHROPIC_API_KEY: optionalSecret,
  PLATFORM_OPENAI_API_KEY: optionalSecret,
  PLATFORM_OPENROUTER_API_KEY: optionalSecret,
  PLATFORM_FAL_KEY: optionalSecret,
  POLAR_ACCESS_TOKEN: optionalSecret,
  POLAR_WEBHOOK_SECRET: optionalSecret,
  POLAR_SERVER: z.enum(["sandbox", "production"]).default("sandbox"),
  POLAR_PRODUCT_FORGE: optionalSecret,
  POLAR_PRODUCT_STUDIO: optionalSecret,
  POLAR_PRODUCT_PACK_5K: optionalSecret,
  POLAR_PRODUCT_PACK_25K: optionalSecret,
  NEXT_PUBLIC_APP_URL: z.url().default("http://localhost:3000"),
  SANDBOX_MANAGER_URL: z.url().optional(),
  SANDBOX_MANAGER_TOKEN: optionalSecret,
  SANDBOX_PREVIEW_ORIGIN: z.url().optional(),
  PUBLISH_STORAGE_DIR: z.string().min(1).optional(),
  PUBLISH_CONTENT_ORIGIN: z.url().optional(),
  ANDROID_BUILDER_URL: z.url().optional(),
  ANDROID_BUILDER_TOKEN: optionalSecret,
  BLENDER_WORKER_URL: z.url().optional(),
  BLENDER_WORKER_TOKEN: optionalSecret,
  PLAYTEST_CHROME_PATH: optionalSecret,
  PLAYTEST_CHROME_SANDBOX: z.enum(["off", "auto"]).optional(),
  PLAYTEST_GL: z.enum(["vulkan", "swiftshader"]).optional(),
  BUTLER_PATH: optionalSecret,
  AGENT_QUEUE: z.enum(["redis", "inline"]),
  REDIS_URL: z
    .string()
    .optional()
    .refine((v) => !v || /^rediss?:\/\//.test(v), "REDIS_URL must be a redis:// URL"),
  REDIS_KEY_PREFIX: z
    .string()
    .regex(/^[A-Za-z0-9:_-]{1,64}$/, "REDIS_KEY_PREFIX may use letters, digits, : _ and - only")
    .default("gs:"),
  AGENT_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  RATE_LIMIT_STORE: z.enum(["redis", "memory"]),
  SENTRY_DSN: optionalSecret,
  CLERK_SECRET_KEY: optionalSecret,
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: optionalSecret,
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | undefined;

export function serverEnv(): ServerEnv {
  if (cached) return cached;

  const input: Record<string, string | undefined> = { ...process.env };
  if (!input.DATABASE_URL && input.NODE_ENV !== "production") {
    const local = devDatabaseUrl("gamesmith", input);
    if (local) {
      input.DATABASE_URL = local;
      console.warn(
        "[env] DATABASE_URL is not set; using the local compose database. Add DATABASE_URL to .env.local to silence this.",
      );
    }
  }

  if (!input.DATABASE_URL) delete input.DATABASE_URL;

  if (!input.KEY_ENCRYPTION_KEYS && input.NODE_ENV !== "production") {
    input.KEY_ENCRYPTION_KEYS = DEV_KEYRING;
    console.warn(
      "[env] KEY_ENCRYPTION_KEYS is not set; using a fixed development key. Saved API keys are NOT protected. Set it in .env.local.",
    );
  }

  input.AGENT_QUEUE ||= input.NODE_ENV === "production" ? "redis" : "inline";
  input.RATE_LIMIT_STORE ||= input.NODE_ENV === "production" ? "redis" : "memory";
  if (!input.REDIS_URL && input.NODE_ENV !== "production" && input.REDIS_PASSWORD) {
    input.REDIS_URL = `redis://:${encodeURIComponent(input.REDIS_PASSWORD)}@127.0.0.1:6379`;
  }
  if (!input.REDIS_URL) delete input.REDIS_URL;
  if (!input.REDIS_KEY_PREFIX) delete input.REDIS_KEY_PREFIX;
  for (const name of ["SANDBOX_MANAGER_URL", "SANDBOX_PREVIEW_ORIGIN", "NEXT_PUBLIC_APP_URL", "PUBLISH_STORAGE_DIR", "PUBLISH_CONTENT_ORIGIN", "ANDROID_BUILDER_URL", "BLENDER_WORKER_URL", "PLAYTEST_CHROME_SANDBOX", "PLAYTEST_GL"]) {
    if (!input[name]) delete input[name];
  }

  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid server environment:\n${issues}`);
  }
  const problems = parsed.data.NODE_ENV === "production" ? productionProblems(parsed.data, input) : [];
  if (parsed.data.AGENT_QUEUE === "redis" && !parsed.data.REDIS_URL && !problems.some((p) => p.startsWith("REDIS_URL"))) {
    problems.push("REDIS_URL: required when AGENT_QUEUE=redis");
  }
  if (problems.length) {
    throw new Error(`Invalid server environment:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  if (parsed.data.NODE_ENV === "production") {
    for (const warning of productionWarnings(parsed.data, input.NEXT_PUBLIC_APP_URL)) console.warn(`[env] ${warning}`);
  }
  cached = parsed.data;
  return cached;
}

function isLoopback(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\./.test(host);
}

export function siteOf(hostname: string): string {
  const labels = hostname.toLowerCase().replace(/\.$/, "").split(".");
  const n = labels.at(-1)?.length === 2 && (labels.at(-2)?.length ?? 9) <= 3 && labels.length > 2 ? 3 : 2;
  return labels.slice(-n).join(".");
}

function secureOrigin(name: string, value: string | undefined, problems: string[]): URL | undefined {
  if (!value) {
    problems.push(`${name}: required in production`);
    return undefined;
  }
  const url = new URL(value);
  if (url.protocol !== "https:" && !isLoopback(url)) problems.push(`${name}: must be an https:// URL in production (got ${url.origin})`);
  return url;
}

function productionProblems(env: ServerEnv, input: Record<string, string | undefined>): string[] {
  const problems: string[] = [];

  if (env.KEY_ENCRYPTION_KEYS.split(",").some((entry) => entry.trim() === DEV_KEYRING)) {
    problems.push("KEY_ENCRYPTION_KEYS: contains the public development key; generate a real one (see .env.example)");
  }
  if (env.AGENT_QUEUE === "inline") problems.push("AGENT_QUEUE: inline runs are for development; use redis in production");
  if (!env.REDIS_URL) problems.push("REDIS_URL: required in production (agent queue, live run events, rate limits)");
  if (env.RATE_LIMIT_STORE !== "redis") problems.push("RATE_LIMIT_STORE: must be redis in production so limits hold across instances");

  const sk = env.CLERK_SECRET_KEY;
  const pk = env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (!sk) problems.push("CLERK_SECRET_KEY: required in production");
  else if (!/^sk_(live|test)_/.test(sk)) problems.push("CLERK_SECRET_KEY: does not look like a Clerk secret key (sk_live_...)");
  if (!pk) problems.push("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: required in production (and at build time)");
  else if (!/^pk_(live|test)_/.test(pk)) problems.push("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: does not look like a Clerk publishable key (pk_live_...)");
  if (sk && pk && /^sk_(live|test)_/.test(sk) && /^pk_(live|test)_/.test(pk)) {
    const live = sk.startsWith("sk_live_");
    if (live !== pk.startsWith("pk_live_")) {
      problems.push("CLERK_SECRET_KEY / NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: one is a live key and the other a test key");
    } else if (!live && input.CLERK_ALLOW_DEVELOPMENT_KEYS !== "true") {
      problems.push(
        "CLERK_SECRET_KEY: development (sk_test_) keys in production; use the live instance, or set CLERK_ALLOW_DEVELOPMENT_KEYS=true for a staging server",
      );
    }
  }

  const app = secureOrigin("NEXT_PUBLIC_APP_URL", input.NEXT_PUBLIC_APP_URL, problems);

  if (!env.SANDBOX_MANAGER_URL) problems.push("SANDBOX_MANAGER_URL: required in production");
  if (!env.SANDBOX_MANAGER_TOKEN) problems.push("SANDBOX_MANAGER_TOKEN: required in production");
  else if (env.SANDBOX_MANAGER_TOKEN.length < 32) problems.push("SANDBOX_MANAGER_TOKEN: must be at least 32 characters (openssl rand -hex 32)");
  const preview = secureOrigin("SANDBOX_PREVIEW_ORIGIN", env.SANDBOX_PREVIEW_ORIGIN, problems);
  if (app && preview && !isLoopback(preview)) {
    const a = app.hostname.toLowerCase();
    const p = preview.hostname.toLowerCase();
    if (p === a) {
      problems.push(`SANDBOX_PREVIEW_ORIGIN: must be a different host from the app (${p}); cookies ignore ports`);
    } else if (p.endsWith(`.${a}`)) {
      problems.push(`SANDBOX_PREVIEW_ORIGIN: must not be a subdomain of the app (${p} is under ${a}); use a sibling like play-${a.split(".")[0]}.<domain> or another domain`);
    }
  }
  return problems;
}

export function productionWarnings(env: Pick<ServerEnv, "SANDBOX_PREVIEW_ORIGIN">, appUrl: string | undefined): string[] {
  const warnings: string[] = [];
  if (!appUrl || !env.SANDBOX_PREVIEW_ORIGIN) return warnings;
  const a = new URL(appUrl);
  const p = new URL(env.SANDBOX_PREVIEW_ORIGIN);
  if (isLoopback(p) || p.hostname === a.hostname) return warnings;
  if (siteOf(p.hostname) === siteOf(a.hostname)) {
    warnings.push(
      `SANDBOX_PREVIEW_ORIGIN: ${p.hostname} is on the same site as the app (${siteOf(a.hostname)}). Game code is isolated by origin only; a separate domain isolates it from every app on ${siteOf(a.hostname)}.`,
    );
  }
  return warnings;
}

const DEV_KEYRING = `0:${createHash("sha256").update("gamesmith-development-keyring").digest("base64")}`;
