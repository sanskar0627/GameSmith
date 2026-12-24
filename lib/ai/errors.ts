import { PROVIDER_INFO, type ChatProviderId } from "./models";

/**
 * Maps a failed model call to a short, plain message plus the one thing the
 * user can do about it. Safe on the client. Never echoes the provider's raw
 * response (it can quote the key's last characters or request ids).
 */

export type ProviderErrorCode =
  | "invalid-key"
  | "no-access"
  | "quota"
  | "rate-limit"
  | "outage"
  | "model-not-found"
  | "content-policy"
  | "context-length"
  | "network"
  | "unknown";

export type ErrorAction = { label: string; href: string; external?: boolean };

export type ProviderErrorInfo = {
  code: ProviderErrorCode;
  message: string;
  action?: ErrorAction;
  /** Trying the same thing again later may work. */
  retryable: boolean;
};

type Context = {
  provider: ChatProviderId;
  modelLabel: string;
  /** Who paid: the user's key, or the platform (sparks). Changes the advice. */
  mode: "byok" | "credits";
};

type Shape = { status?: number; text: string; name: string };

/** Pulls status and a lowercase text blob out of AI SDK errors (APICallError, RetryError, ...). */
function shape(error: unknown, depth = 0): Shape {
  if (!error || typeof error !== "object" || depth > 3) {
    return { text: String(error ?? "").toLowerCase(), name: "" };
  }
  const e = error as {
    name?: string;
    message?: string;
    statusCode?: number;
    status?: number;
    responseBody?: string;
    lastError?: unknown;
    cause?: unknown;
    data?: unknown;
  };
  // RetryError wraps the last attempt; that is the one that explains it.
  if (e.name === "AI_RetryError" && e.lastError) return shape(e.lastError, depth + 1);
  const status = e.statusCode ?? e.status;
  let data = "";
  try {
    data = e.data ? JSON.stringify(e.data) : "";
  } catch {
    data = "";
  }
  const text = [e.message, e.responseBody, data].filter(Boolean).join(" ").toLowerCase();
  if (status === undefined && e.cause) {
    const inner = shape(e.cause, depth + 1);
    return { status: inner.status, text: `${text} ${inner.text}`, name: e.name ?? inner.name };
  }
  return { status: typeof status === "number" ? status : undefined, text, name: e.name ?? "" };
}

const has = (text: string, ...needles: string[]) => needles.some((n) => text.includes(n));

export function classifyProviderError(error: unknown): ProviderErrorCode {
  const { status, text, name } = shape(error);

  if (has(text, "context_length_exceeded", "prompt is too long", "maximum context length", "context window", "too many tokens"))
    return "context-length";
  if (has(text, "content_policy", "content policy", "safety system", "flagged", "moderation", "refusal"))
    return "content-policy";
  if (has(text, "insufficient_quota", "credit balance is too low", "insufficient credits", "exceeded your current quota", "spending limit"))
    return "quota";
  if (status === 402) return "quota";
  if (status === 401) return "invalid-key";
  if (status === 403) {
    return has(text, "invalid", "authentication", "api key", "unauthorized") ? "invalid-key" : "no-access";
  }
  if (status === 404 || name === "AI_NoSuchModelError") return "model-not-found";
  if (status === 400 && has(text, "model") && has(text, "not found", "does not exist", "invalid model", "not a valid model", "unknown model"))
    return "model-not-found";
  if (status === 429) return "rate-limit";
  if (status !== undefined && status >= 500) return "outage";
  if (
    status === undefined &&
    has(text, "fetch failed", "econnreset", "econnrefused", "enotfound", "etimedout", "timeout", "network", "socket")
  )
    return "network";
  if (has(name.toLowerCase(), "timeout")) return "network";
  return "unknown";
}

const KEYS: ErrorAction = { label: "Open API keys", href: "/settings/keys" };

export function describeProviderError(error: unknown, ctx: Context): ProviderErrorInfo {
  return describeProviderErrorCode(classifyProviderError(error), ctx);
}

export function describeProviderErrorCode(code: ProviderErrorCode, ctx: Context): ProviderErrorInfo {
  const info = PROVIDER_INFO[ctx.provider];
  const p = info.label;
  const own = ctx.mode === "byok";
  switch (code) {
    case "invalid-key":
      return own
        ? {
            code,
            message: `${p} rejected your API key, so it was switched off. Add a working key, or pick a model that runs on sparks.`,
            action: { label: `Update your ${p} key`, href: "/settings/keys" },
            retryable: false,
          }
        : { code, message: `GameSmith couldn't sign in to ${p} just now. Pick another model and try again.`, retryable: true };
    case "no-access":
      return own
        ? {
            code,
            message: `Your ${p} key isn't allowed to use ${ctx.modelLabel}. Pick another model, or check the key's permissions at ${p}.`,
            action: KEYS,
            retryable: false,
          }
        : { code, message: `${ctx.modelLabel} isn't available right now. Pick another model.`, retryable: false };
    case "quota":
      return own
        ? {
            code,
            message: `Your ${p} account is out of credit or over its spending limit. Add credit at ${p}, or switch your key off to use sparks.`,
            action: { label: `Add credit at ${p}`, href: info.billingUrl, external: true },
            retryable: false,
          }
        : { code, message: `${ctx.modelLabel} is over capacity on our side. Pick another model and try again.`, retryable: true };
    case "rate-limit":
      return {
        code,
        message: own
          ? `${p} is rate limiting your key. Wait a minute and try again, or raise the limit at ${p}.`
          : `${p} is busy right now. Wait a minute and try again.`,
        retryable: true,
      };
    case "outage":
      return { code, message: `${p} is having trouble answering. Try again in a minute, or pick another model.`, retryable: true };
    case "model-not-found":
      return {
        code,
        message: `${p} couldn't find ${ctx.modelLabel}${own ? " for your key" : ""}. Pick another model.`,
        action: own ? KEYS : undefined,
        retryable: false,
      };
    case "content-policy":
      return {
        code,
        message: `${ctx.modelLabel} declined this request under ${p}'s content rules. Rephrase it and try again.`,
        retryable: false,
      };
    case "context-length":
      return {
        code,
        message: `This conversation is too long for ${ctx.modelLabel}. Pick a model with a bigger context, or start a new game from this one.`,
        retryable: false,
      };
    case "network":
      return { code, message: `Couldn't reach ${p}. Check back in a minute and try again.`, retryable: true };
    case "unknown":
      return { code, message: "The model call failed. Try again.", retryable: true };
  }
}
