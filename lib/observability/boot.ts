import { serverEnv } from "@/lib/env";
import { sentryDsn } from "@/lib/observability/report";

export function optionalServiceWarnings(env: NodeJS.ProcessEnv = process.env): string[] {
  const warnings: string[] = [];
  if (!sentryDsn(env)) warnings.push("SENTRY_DSN is disabled: errors are only logged, not sent to Sentry.");
  if (!env.RESEND_API_KEY?.trim()) warnings.push("RESEND_API_KEY is not set: new-user emails to the owner are off.");
  return warnings;
}

export function validateEnvironmentAtBoot() {
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;
  try {
    serverEnv();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  for (const warning of optionalServiceWarnings()) console.warn(`[boot] ${warning}`);
}
