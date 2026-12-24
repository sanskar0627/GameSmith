import { APICallError, RetryError } from "ai";
import { describe, expect, it } from "vitest";

import { classifyProviderError, describeProviderError, describeProviderErrorCode, type ProviderErrorCode } from "@/lib/ai/errors";

function apiError(statusCode: number, responseBody = "{}") {
  return new APICallError({
    message: "call failed",
    url: "https://api.example.com/v1/messages",
    requestBodyValues: {},
    statusCode,
    responseBody,
  });
}

const ctx = { provider: "anthropic" as const, modelLabel: "Claude Sonnet 5.6", mode: "byok" as const };

describe("classifyProviderError", () => {
  const cases: [unknown, ProviderErrorCode][] = [
    [apiError(401, '{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}'), "invalid-key"],
    [apiError(403, '{"error":{"message":"Invalid API key"}}'), "invalid-key"],
    [apiError(403, '{"error":{"message":"Your organization does not have access to this model"}}'), "no-access"],
    [apiError(429, '{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}'), "quota"],
    [apiError(400, '{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}'), "quota"],
    [apiError(402, '{"error":{"message":"Insufficient credits"}}'), "quota"],
    [apiError(429, '{"error":{"type":"rate_limit_error"}}'), "rate-limit"],
    [apiError(529, '{"error":{"type":"overloaded_error"}}'), "outage"],
    [apiError(503), "outage"],
    [apiError(404, '{"error":{"message":"model: claude-nope"}}'), "model-not-found"],
    [apiError(400, '{"error":{"message":"The model `gpt-x` does not exist"}}'), "model-not-found"],
    [apiError(400, '{"error":{"code":"content_policy_violation"}}'), "content-policy"],
    [apiError(403, '{"error":{"message":"Input was flagged by moderation"}}'), "content-policy"],
    [apiError(400, '{"error":{"message":"prompt is too long: 1200000 tokens > 1000000 maximum"}}'), "context-length"],
    [new TypeError("fetch failed"), "network"],
    [Object.assign(new Error("connect ECONNREFUSED"), {}), "network"],
    [new Error("something odd"), "unknown"],
    [null, "unknown"],
  ];
  it.each(cases)("maps %#", (error, code) => {
    expect(classifyProviderError(error)).toBe(code);
  });

  it("looks through RetryError to the last attempt", () => {
    const error = new RetryError({ message: "failed after 3 attempts", reason: "maxRetriesExceeded", errors: [apiError(500), apiError(429)] });
    expect(classifyProviderError(error)).toBe("rate-limit");
  });

  it("reads plain objects with statusCode (as the runner's tests throw)", () => {
    expect(classifyProviderError(Object.assign(new Error("bad key"), { statusCode: 401 }))).toBe("invalid-key");
  });
});

describe("describeProviderError", () => {
  it("sends a rejected BYOK key to Settings > API keys", () => {
    const info = describeProviderError(apiError(401), ctx);
    expect(info).toMatchObject({ code: "invalid-key", retryable: false, action: { href: "/settings/keys" } });
    expect(info.message).toContain("Anthropic rejected your API key");
  });

  it("points an empty BYOK account at the provider's billing page", () => {
    const info = describeProviderError(apiError(402), { ...ctx, provider: "openrouter", modelLabel: "Grok 4.7" });
    expect(info.action).toEqual({ label: "Add credit at OpenRouter", href: "https://openrouter.ai/settings/credits", external: true });
  });

  it("never blames the user's key on a platform (sparks) run", () => {
    const info = describeProviderError(apiError(401), { ...ctx, mode: "credits" });
    expect(info.message).not.toContain("your API key");
    expect(info.action).toBeUndefined();
  });

  it("has a short message for every code, without em dashes or raw provider text", () => {
    const codes: ProviderErrorCode[] = [
      "invalid-key",
      "no-access",
      "quota",
      "rate-limit",
      "outage",
      "model-not-found",
      "content-policy",
      "context-length",
      "network",
      "unknown",
    ];
    for (const mode of ["byok", "credits"] as const) {
      for (const code of codes) {
        const info = describeProviderErrorCode(code, { ...ctx, mode });
        expect(info.code).toBe(code);
        expect(info.message.length).toBeLessThan(200);
        expect(info.message).not.toMatch(/\u2014/);
      }
    }
    expect(describeProviderError(apiError(400, '{"error":"sk-ant-secret-1234"}'), ctx).message).not.toContain("sk-ant");
  });
});
