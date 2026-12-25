import "server-only";

import { clerkClient, type UserJSON } from "@clerk/nextjs/server";

import { reportError } from "@/lib/observability/report";
import { profileFromUserJSON } from "@/lib/server/users";

import { ownerEmailConfigured } from "./mailer";
import { notifyNewUser, type NotifyResult } from "./new-user";

export type SessionActivityInfo = { ipAddress?: string; city?: string; country?: string };

type Options = {
  attempts?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  lookup?: (userId: string) => Promise<SessionActivityInfo | undefined>;
};

const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function clerkSessionActivity(userId: string): Promise<SessionActivityInfo | undefined> {
  const clerk = await clerkClient();
  const { data } = await clerk.sessions.getSessionList({ userId, limit: 10 });
  const latest = [...data]
    .filter((session) => session.latestActivity)
    .sort((a, b) => b.createdAt - a.createdAt)[0]?.latestActivity;
  if (!latest) return undefined;
  return { ipAddress: latest.ipAddress, city: latest.city, country: latest.country };
}

export async function signupActivity(userId: string, options: Options = {}): Promise<SessionActivityInfo | undefined> {
  const lookup = options.lookup ?? (process.env.CLERK_SECRET_KEY?.trim() ? clerkSessionActivity : undefined);
  if (!lookup) return undefined;
  const attempts = options.attempts ?? 4;
  const sleep = options.sleep ?? sleepFor;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const activity = await lookup(userId);
      if (activity?.ipAddress) return activity;
      lastError = undefined;
    } catch (error) {
      lastError = error;
    }
    if (attempt < attempts - 1) await sleep(options.delayMs ?? 3_000);
  }
  if (lastError) await reportError(lastError, { source: "notify", tags: { kind: "session-lookup", userId } });
  return undefined;
}

export function signupProvider(data: UserJSON): string | null {
  const external = data.external_accounts?.[0]?.provider;
  if (external) return external;
  return data.email_addresses?.length ? "email" : null;
}

export async function notifyClerkSignup(data: UserJSON, options: Options = {}): Promise<NotifyResult> {
  if (!ownerEmailConfigured()) return "disabled";
  const profile = profileFromUserJSON(data);
  const activity = await signupActivity(data.id, options);
  return notifyNewUser({
    userId: data.id,
    name: profile.name,
    email: profile.email,
    provider: signupProvider(data),
    ip: activity?.ipAddress,
    city: activity?.city,
    country: activity?.country,
    source: "webhook",
  });
}
