import { serverEnv } from "@/lib/env";

/**
 * Production boot check (instrumentation.ts, Node.js runtime only): validate
 * the whole environment before taking traffic, so a bad deploy fails at boot
 * (the container exits and its healthcheck never goes green) with the full
 * list of problems, instead of on the first request.
 */
export function validateEnvironmentAtBoot() {
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;
  try {
    serverEnv();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
