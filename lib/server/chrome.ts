import "server-only";

import { existsSync, readdirSync } from "node:fs";

import type { Browser } from "playwright-core";

const CANDIDATES = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

export function findChrome(configured?: string | null): string | null {
  for (const candidate of [configured, ...CANDIDATES]) if (candidate && existsSync(candidate)) return candidate;
  return null;
}

export type ChromeGl = "vulkan" | "swiftshader";

const VULKAN_DRIVER_DIRS = ["/usr/share/vulkan/icd.d", "/etc/vulkan/icd.d"];

function hasLavapipe(): boolean {
  for (const dir of VULKAN_DRIVER_DIRS) {
    try {
      if (readdirSync(dir).some((name) => name.startsWith("lvp_icd"))) return true;
    } catch {}
  }
  return false;
}

export function chromeGlFromEnv(env: NodeJS.ProcessEnv = process.env, lavapipe: () => boolean = hasLavapipe): ChromeGl {
  if (env.PLAYTEST_GL === "vulkan" || env.PLAYTEST_GL === "swiftshader") return env.PLAYTEST_GL;
  return process.platform === "linux" && lavapipe() ? "vulkan" : "swiftshader";
}

const GL_ARGS: Record<ChromeGl, string[]> = {
  swiftshader: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  vulkan: [
    "--use-angle=vulkan",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--disable-gpu-compositing",
    "--disable-gpu-rasterization",
    "--disable-accelerated-2d-canvas",
    "--disable-gpu-watchdog",
  ],
};

export function chromeSandboxFromEnv(env: NodeJS.ProcessEnv = process.env): ChromeSandbox {
  return env.PLAYTEST_CHROME_SANDBOX === "off" ? "off" : "unless-root";
}

export type ChromeSandbox =
  | "unless-root"
  | "off";

export function lockedChromeArgs(allowedHost: string, options: { extra?: string[]; sandbox?: ChromeSandbox; isRoot?: boolean; gl?: ChromeGl } = {}): string[] {
  const args = [
    ...GL_ARGS[options.gl ?? chromeGlFromEnv()],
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
