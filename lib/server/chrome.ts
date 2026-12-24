import "server-only";

import { existsSync } from "node:fs";

import type { Browser } from "playwright-core";

/**
 * Headless Chrome for everything that loads a generated game: the agent's
 * playtest (lib/server/agent/playtest), the mobile playtest and the store
 * screenshots (lib/server/ship/jobs.ts). Game code is untrusted, so every
 * launch goes through `lockedChromeArgs`: the page can reach one host (the
 * preview or the local build server) and nothing else, loopback included.
 */

const CANDIDATES = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

/** The configured binary (PLAYTEST_CHROME_PATH) if it exists, else the first one installed in a usual place. */
export function findChrome(configured?: string | null): string | null {
  for (const candidate of [configured, ...CANDIDATES]) if (candidate && existsSync(candidate)) return candidate;
  return null;
}

/** Workers have no GPU: WebGL runs on SwiftShader. */
const SOFTWARE_GL = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

export function chromeSandboxFromEnv(env: NodeJS.ProcessEnv = process.env): ChromeSandbox {
  return env.PLAYTEST_CHROME_SANDBOX === "off" ? "off" : "unless-root";
}

export type ChromeSandbox =
  /** Chrome's own sandbox, except as root (dev boxes), where Chrome refuses to start with it. */
  | "unless-root"
  /** No Chrome sandbox (containers without user namespaces). The network lock still applies. */
  | "off";

/**
 * Flags for a browser that may only talk to `allowedHost` ("host:port").
 * Everything else goes to a proxy that doesn't exist; "<-loopback>" comes
 * first because it removes Chrome's implicit loopback bypass, so the page
 * can't reach other services on the worker's localhost either.
 */
export function lockedChromeArgs(allowedHost: string, options: { extra?: string[]; sandbox?: ChromeSandbox; isRoot?: boolean } = {}): string[] {
  const args = [
    ...SOFTWARE_GL,
    "--disable-background-networking",
    "--disable-dev-shm-usage",
    "--disable-features=Translate,OptimizationHints,MediaRouter",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--proxy-server=http://127.0.0.1:9",
    `--proxy-bypass-list=<-loopback>;${allowedHost}`,
    ...(options.extra ?? []),
  ];
  const isRoot = options.isRoot ?? (typeof process.getuid === "function" && process.getuid() === 0);
  const sandbox = options.sandbox ?? chromeSandboxFromEnv();
  if (sandbox === "off" || isRoot) args.push("--no-sandbox");
  return args;
}

/** Launches headless Chrome locked to the host of `url`. Close it in a `finally`. */
export async function launchLockedChrome(options: {
  executablePath: string;
  url: string;
  extraArgs?: string[];
  sandbox?: ChromeSandbox;
  timeoutMs?: number;
}): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  return chromium.launch({
    executablePath: options.executablePath,
    headless: true,
    args: lockedChromeArgs(new URL(options.url).host, { extra: options.extraArgs, sandbox: options.sandbox }),
    timeout: options.timeoutMs ?? 30_000,
  });
}
