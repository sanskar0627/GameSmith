import "server-only";

import { reportError } from "@/lib/observability/report";

export const RESEND_ENDPOINT = "https://api.resend.com/emails";
export const DEFAULT_OWNER_ALERT_EMAIL = "sanskar0627@gmail.com";
export const DEFAULT_ALERT_EMAIL_FROM = "GameSmith <alerts@sanskarshukla.com>";

export type OwnerEmail = { subject: string; text: string; html: string };

let warnedMissingKey = false;

export function ownerEmailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.RESEND_API_KEY?.trim());
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function resendRequest(message: OwnerEmail, env: NodeJS.ProcessEnv = process.env): { url: string; init: RequestInit } {
  return {
    url: RESEND_ENDPOINT,
    init: {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY?.trim() ?? ""}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: env.ALERT_EMAIL_FROM?.trim() || DEFAULT_ALERT_EMAIL_FROM,
        to: [env.OWNER_ALERT_EMAIL?.trim() || DEFAULT_OWNER_ALERT_EMAIL],
        subject: message.subject.replace(/[\r\n]+/g, " ").slice(0, 200),
        text: message.text,
        html: message.html,
      }),
      signal: AbortSignal.timeout(8_000),
    },
  };
}

export async function sendOwnerEmail(message: OwnerEmail, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!ownerEmailConfigured(env)) {
    if (!warnedMissingKey) {
      warnedMissingKey = true;
      console.warn("[notify] RESEND_API_KEY is not set: owner emails are off");
    }
    return false;
  }
  try {
    const { url, init } = resendRequest(message, env);
    const response = await fetch(url, init);
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 300);
      throw new Error(`Resend answered ${response.status}: ${detail}`);
    }
    return true;
  } catch (error) {
    await reportError(error, { source: "notify", tags: { channel: "email" } }, env);
    return false;
  }
}
