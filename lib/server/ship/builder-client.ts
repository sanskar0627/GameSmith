import "server-only";

import { serverEnv } from "@/lib/env";

/**
 * Talks to the Android builder service (builders/android/server.mjs) over
 * its internal network. Bearer token auth; NDJSON progress for builds.
 */

export class BuilderUnavailableError extends Error {
  constructor(message = "Android builds aren't set up on this server yet. Download the Android Studio project instead.") {
    super(message);
    this.name = "BuilderUnavailableError";
  }
}

export type BuilderEvent =
  | { type: "phase"; phase: string }
  | { type: "log"; line: string }
  | {
      type: "result";
      ok: true;
      aab: string;
      apk: string;
      verify: string;
      badging: string;
      hasIndexHtml: boolean;
    }
  | { type: "result"; ok: false; error: string };

export type BuilderResult = Extract<BuilderEvent, { type: "result" }>;

type Fetch = typeof fetch;

export type BuilderDeps = { fetch?: Fetch; url?: string; token?: string };

function settings(deps: BuilderDeps) {
  const env = serverEnv();
  const url = deps.url ?? env.ANDROID_BUILDER_URL;
  const token = deps.token ?? env.ANDROID_BUILDER_TOKEN;
  if (!url || !token) throw new BuilderUnavailableError();
  return { url: url.replace(/\/$/, ""), token, fetch: deps.fetch ?? fetch };
}

export function builderConfigured(): boolean {
  const env = serverEnv();
  return Boolean(env.ANDROID_BUILDER_URL && env.ANDROID_BUILDER_TOKEN);
}

/** Creates a fresh upload keystore inside the builder (keytool). */
export async function builderKeygen(
  input: { alias: string; password: string; dname: string },
  deps: BuilderDeps = {},
): Promise<{ p12: string; sha256: string | null }> {
  const s = settings(deps);
  const res = await s.fetch(`${s.url}/keygen`, {
    method: "POST",
    headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`Builder keygen failed (${res.status})`);
  const body = (await res.json()) as { p12?: string; sha256?: string | null };
  if (!body.p12) throw new Error("Builder keygen returned no keystore");
  return { p12: body.p12, sha256: body.sha256 ?? null };
}

/** Uploads the project and follows the build, calling onEvent for every phase and log line. */
export async function builderBuild(
  archive: Buffer,
  onEvent: (event: Exclude<BuilderEvent, { type: "result" }>) => void | Promise<void>,
  deps: BuilderDeps & { timeoutMs?: number } = {},
): Promise<BuilderResult> {
  const s = settings(deps);
  const res = await s.fetch(`${s.url}/build`, {
    method: "POST",
    headers: { authorization: `Bearer ${s.token}`, "content-type": "application/gzip" },
    body: new Uint8Array(archive),
    signal: AbortSignal.timeout(deps.timeoutMs ?? 20 * 60_000),
  });
  if (res.status === 409) throw new BuilderBusyError();
  if (!res.ok || !res.body) throw new Error(`Builder refused the build (${res.status})`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: BuilderResult | null = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      const event = JSON.parse(line) as BuilderEvent;
      if (event.type === "result") result = event;
      else await onEvent(event);
    }
    if (done) break;
  }
  if (!result) throw new Error("The builder stopped without a result.");
  return result;
}

export class BuilderBusyError extends Error {
  constructor() {
    super("The builder is busy with another app.");
    this.name = "BuilderBusyError";
  }
}

/** Facts from `aapt2 dump badging` (package, versions, SDK levels, permissions). */
export function parseBadging(text: string) {
  const pkg = /package: name='([^']+)' versionCode='(\d+)' versionName='([^']*)'/.exec(text);
  const target = /targetSdkVersion:'(\d+)'/.exec(text);
  const min = /(?:minSdkVersion|sdkVersion):'(\d+)'/.exec(text);
  const label = /application-label:'([^']*)'/.exec(text);
  const permissions = [...text.matchAll(/uses-permission: name='([^']+)'/g)].map((m) => m[1]);
  return {
    packageName: pkg?.[1],
    versionCode: pkg ? Number(pkg[2]) : undefined,
    versionName: pkg?.[3],
    targetSdk: target ? Number(target[1]) : undefined,
    minSdk: min ? Number(min[1]) : undefined,
    label: label?.[1],
    permissions,
  };
}

/** The signer line from `apksigner verify --print-certs`. */
export function parseSigner(text: string): string | undefined {
  return /certificate DN: (.+)/.exec(text)?.[1]?.trim();
}
