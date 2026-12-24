import "server-only";

import { existsSync } from "node:fs";

import type { Browser } from "playwright-core";

const CANDIDATES = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

export function findChrome(configured?: string | null): string | null {
  for (const candidate of [configured, ...CANDIDATES]) if (candidate && existsSync(candidate)) return candidate;
  return null;
}

const SOFTWARE_GL = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

export function chromeSandboxFromEnv(env: NodeJS.ProcessEnv = process.env): ChromeSandbox {
  return env.PLAYTEST_CHROME_SANDBOX === "off" ? "off" : "unless-root";
}

export type ChromeSandbox =
  | "unless-root"
  | "off";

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
