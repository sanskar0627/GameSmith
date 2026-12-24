import "server-only";

import { createHash } from "node:crypto";

import { z } from "zod";

import { parseKeyring } from "@/lib/crypto/keyring";
import { devDatabaseUrl } from "@/lib/db/dev-url";

/**
 * Server environment, validated on first use (not at import time, so
 * `next build` works without production secrets present).
 *
 * Outside production, a missing DATABASE_URL falls back to the local
 * compose database (built from POSTGRES_PASSWORD), and a missing KEY_ENCRYPTION_KEYS to a fixed dev key,
 * each with a warning. In production both are hard errors.
 *
 * Platform AI keys use PLATFORM_* names on purpose: the AI SDK reads
 * ANTHROPIC_API_KEY etc. implicitly when no key is passed, and a BYOK run
 * must never fall back to the platform's key by accident.
 */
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
  // Payments (Polar). All optional: without them the billing page works but
  // checkout says payments aren't set up.
  POLAR_ACCESS_TOKEN: optionalSecret,
  POLAR_WEBHOOK_SECRET: optionalSecret,
  POLAR_SERVER: z.enum(["sandbox", "production"]).default("sandbox"),
  POLAR_PRODUCT_FORGE: optionalSecret,
  POLAR_PRODUCT_STUDIO: optionalSecret,
  POLAR_PRODUCT_PACK_5K: optionalSecret,
  POLAR_PRODUCT_PACK_25K: optionalSecret,
  NEXT_PUBLIC_APP_URL: z.url().default("http://localhost:3000"),
  // Game sandboxes (sandbox/manager). Optional: without them, sandbox
  // endpoints answer 503 "not set up".
  SANDBOX_MANAGER_URL: z.url().optional(),
  SANDBOX_MANAGER_TOKEN: optionalSecret,
  SANDBOX_PREVIEW_ORIGIN: z.url().optional(),
  // Published games (Phase 11). Builds are stored on this disk folder (a
  // volume in production) and served from PUBLISH_CONTENT_ORIGIN, a separate
  // domain that points at this app, so game code never shares an origin with
  // GameSmith. Without it, builds are served from this origin under /play,
  // still sandboxed by CSP and the iframe.
  PUBLISH_STORAGE_DIR: z.string().min(1).optional(),
  PUBLISH_CONTENT_ORIGIN: z.url().optional(),
  // App store shipping. The Android builder service (builders/android) makes
  // signed AAB/APK files; without it the ship page still offers the Android
  // Studio and Xcode project downloads. Chrome runs the mobile playtest and
  // captures store screenshots; without it those steps say they're unavailable.
  ANDROID_BUILDER_URL: z.url().optional(),
  ANDROID_BUILDER_TOKEN: optionalSecret,
  // Generated assets: the Blender worker (builders/blender) cleans, decimates
  // and compresses every 3D model before it reaches a game. Without it, 3D
  // model generation is off (images and audio still work with a Fal key).
  BLENDER_WORKER_URL: z.url().optional(),
  BLENDER_WORKER_TOKEN: optionalSecret,
  PLAYTEST_CHROME_PATH: optionalSecret,
  PLAYTEST_CHROME_SANDBOX: z.enum(["off", "auto"]).optional(),
  BUTLER_PATH: optionalSecret,
  // Agent runs (Phase 9). "redis": BullMQ queue + worker + Redis Streams.
  // "inline": the run executes in this process (development only).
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
  // Where rate-limit hits are counted. "redis" is shared by every instance
  // (production default); "memory" is per process (development default).
  RATE_LIMIT_STORE: z.enum(["redis", "memory"]),
  // Error reporting (optional). Without a DSN nothing is sent anywhere.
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

  // An empty value means "not set", so the error says what to add.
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
    // The compose Redis (npm run redis:up), like the database fallback above.
    input.REDIS_URL = `redis://:${encodeURIComponent(input.REDIS_PASSWORD)}@127.0.0.1:6379`;
  }
  if (!input.REDIS_URL) delete input.REDIS_URL;
  if (!input.REDIS_KEY_PREFIX) delete input.REDIS_KEY_PREFIX;
  // An empty line in an env file (KEY=) means "not set", not an invalid value.
  for (const name of ["SANDBOX_MANAGER_URL", "SANDBOX_PREVIEW_ORIGIN", "NEXT_PUBLIC_APP_URL", "PUBLISH_STORAGE_DIR", "PUBLISH_CONTENT_ORIGIN", "ANDROID_BUILDER_URL", "BLENDER_WORKER_URL", "PLAYTEST_CHROME_SANDBOX"]) {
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

/**
 * Approximate registrable domain ("site"): the last two labels, or three for
 * two-letter country domains with a short second level (example.co.uk).
 * Cookies can be shared by every host under one site.
 */
export function siteOf(hostname: string): string {
  const labels = hostname.toLowerCase().replace(/\.$/, "").split(".");
  const n = labels.at(-1)?.length === 2 && (labels.at(-2)?.length ?? 9) <= 3 && labels.length > 2 ? 3 : 2;
  return labels.slice(-n).join(".");
}

/** https, except on a loopback host (a production build tried out on one machine). */
function secureOrigin(name: string, value: string | undefined, problems: string[]): URL | undefined {
  if (!value) {
    problems.push(`${name}: required in production`);
    return undefined;
  }
  const url = new URL(value);
  if (url.protocol !== "https:" && !isLoopback(url)) problems.push(`${name}: must be an https:// URL in production (got ${url.origin})`);
  return url;
}

/**
 * Everything production refuses to start without. Collected, not thrown one
 * by one, so a deploy shows the whole list at once. Messages name the
 * variable and never echo a secret.
 */
function productionProblems(env: ServerEnv, input: Record<string, string | undefined>): string[] {
  const problems: string[] = [];

  if (env.KEY_ENCRYPTION_KEYS.split(",").some((entry) => entry.trim() === DEV_KEYRING)) {
    problems.push("KEY_ENCRYPTION_KEYS: contains the public development key; generate a real one (see .env.example)");
  }
  if (env.AGENT_QUEUE === "inline") problems.push("AGENT_QUEUE: inline runs are for development; use redis in production");
  if (!env.REDIS_URL) problems.push("REDIS_URL: required in production (agent queue, live run events, rate limits)");
  if (env.RATE_LIMIT_STORE !== "redis") problems.push("RATE_LIMIT_STORE: must be redis in production so limits hold across instances");

  // Clerk: both keys, from the same instance; development instances only when explicitly allowed (staging).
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

  // Sandboxes are the product: production without them is a broken deploy, not a feature flag.
  if (!env.SANDBOX_MANAGER_URL) problems.push("SANDBOX_MANAGER_URL: required in production");
  if (!env.SANDBOX_MANAGER_TOKEN) problems.push("SANDBOX_MANAGER_TOKEN: required in production");
  else if (env.SANDBOX_MANAGER_TOKEN.length < 32) problems.push("SANDBOX_MANAGER_TOKEN: must be at least 32 characters (openssl rand -hex 32)");
  const preview = secureOrigin("SANDBOX_PREVIEW_ORIGIN", env.SANDBOX_PREVIEW_ORIGIN, problems);
  if (app && preview && !isLoopback(preview)) {
    const a = app.hostname.toLowerCase();
    const p = preview.hostname.toLowerCase();
    // Previews run untrusted game code. Cookies ignore ports, so the same host
    // on another port would share every app cookie.
    if (p === a) {
      problems.push(`SANDBOX_PREVIEW_ORIGIN: must be a different host from the app (${p}); cookies ignore ports`);
    } else if (p.endsWith(`.${a}`)) {
      // Under the app's host, game code would receive cookies scoped to it, and
      // Clerk's Frontend API accepts requests from any subdomain of the app.
      problems.push(`SANDBOX_PREVIEW_ORIGIN: must not be a subdomain of the app (${p} is under ${a}); use a sibling like play-${a.split(".")[0]}.<domain> or another domain`);
    }
  }
  return problems;
}

/**
 * Production settings that are allowed but weaker than they could be. Printed
 * once at boot, never fatal.
 */
export function productionWarnings(env: Pick<ServerEnv, "SANDBOX_PREVIEW_ORIGIN">, appUrl: string | undefined): string[] {
  const warnings: string[] = [];
  if (!appUrl || !env.SANDBOX_PREVIEW_ORIGIN) return warnings;
  const a = new URL(appUrl);
  const p = new URL(env.SANDBOX_PREVIEW_ORIGIN);
  if (isLoopback(p) || p.hostname === a.hostname) return warnings;
  // A sibling subdomain (play-gamesmith.example.com next to gamesmith.example.com)
  // is a different ORIGIN, so game code cannot read the app's host-only cookies
  // (Clerk's __session is host-only; __client lives on clerk.<app host>) or its
  // pages. It is still the same SITE: SameSite=Lax cookies of every app on the
  // domain ride along with requests game code sends to them (CSRF against
  // sibling apps that rely on SameSite), and game code can set cookies on the
  // parent domain (cookie tossing). A separate registrable domain closes both.
  if (siteOf(p.hostname) === siteOf(a.hostname)) {
    warnings.push(
      `SANDBOX_PREVIEW_ORIGIN: ${p.hostname} is on the same site as the app (${siteOf(a.hostname)}). Game code is isolated by origin only; a separate domain isolates it from every app on ${siteOf(a.hostname)}.`,
    );
  }
  return warnings;
}

/** Deterministic, public, development-only keyring. Never accepted in production. */
const DEV_KEYRING = `0:${createHash("sha256").update("gamesmith-development-keyring").digest("base64")}`;
