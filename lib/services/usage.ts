import type { ServicesConfig } from "./config";

export type ServicesUsage = {
  services: boolean;
  leaderboards: boolean;
  names: boolean;
  saves: boolean;
  achievements: boolean;
  analytics: boolean;
  daily: boolean;
};

export const NO_SERVICES: ServicesUsage = {
  services: false,
  leaderboards: false,
  names: false,
  saves: false,
  achievements: false,
  analytics: false,
  daily: false,
};

const METHOD_FEATURE: Record<string, keyof ServicesUsage> = {
  submitScore: "leaderboards",
  leaderboard: "leaderboards",
  setName: "names",
  save: "saves",
  load: "saves",
  unlock: "achievements",
  achievements: "achievements",
  levelStart: "analytics",
  levelComplete: "analytics",
  levelFail: "analytics",
  track: "analytics",
  daily: "daily",
  ready: "services",
  flush: "services",
  end: "services",
  player: "services",
};

const SOURCE_FILE = /^src\/(?!kit\/).+\.(ts|tsx|js|mjs|jsx)$/;
const MAX_FILE_CHARS = 400_000;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

export type SourceFile = { path: string; content: string };

export function isGameSource(path: string): boolean {
  return SOURCE_FILE.test(path);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function kitImportNames(source: string): { services: string[]; factories: string[] } {
  const services: string[] = [];
  const factories: string[] = [];
  const imports = source.matchAll(/import\s*(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g);
  for (const [, list, from] of imports) {
    if (!/(^|\/)kit(\/index(\.ts)?|\/services(\.ts)?)?$/.test(from!)) continue;
    for (const raw of list!.split(",")) {
      const spec = raw.trim().replace(/^type\s+/, "");
      const [name, alias] = spec.split(/\s+as\s+/).map((s) => s.trim());
      const local = alias || name;
      if (!local || !IDENTIFIER.test(local)) continue;
      if (name === "services") services.push(local);
      if (name === "createServices" || name === "getServices") factories.push(local);
    }
  }
  const namespaces = source.matchAll(/import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["']/g);
  for (const [, ns, from] of namespaces) {
    if (!/(^|\/)kit(\/index(\.ts)?|\/services(\.ts)?)?$/.test(from!)) continue;
    services.push(`${ns}.services`);
    factories.push(`${ns}.createServices`, `${ns}.getServices`);
  }
  return { services, factories };
}

function instanceNames(source: string, factories: string[]): string[] {
  const names: string[] = [];
  for (const factory of factories) {
    const pattern = new RegExp(`(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*(?::[^=;\\n]{1,200})?=\\s*${escapeRegExp(factory)}\\s*\\(`, "g");
    for (const [, name] of source.matchAll(pattern)) names.push(name!);
  }
  return names;
}

export function detectServicesUsage(files: Iterable<SourceFile>, config?: ServicesConfig | null): ServicesUsage {
  const usage: ServicesUsage = { ...NO_SERVICES };
  for (const file of files) {
    if (!isGameSource(file.path)) continue;
    const source = file.content.slice(0, MAX_FILE_CHARS);
    const { services, factories } = kitImportNames(source);
    const receivers = [...services, ...instanceNames(source, factories)];
    if (!receivers.length) continue;
    for (const receiver of receivers) {
      const calls = new RegExp(`${escapeRegExp(receiver)}\\s*\\??\\.\\s*([A-Za-z_$][\\w$]*)`, "g");
      for (const [, method] of source.matchAll(calls)) {
        const feature = METHOD_FEATURE[method!];
        if (!feature) continue;
        usage[feature] = true;
        usage.services = true;
      }
    }
  }
  if (config?.boards.length) usage.leaderboards = true;
  if (config?.achievements.length) usage.achievements = true;
  if (usage.leaderboards || usage.achievements) usage.services = true;
  return usage;
}

export function parseServicesUsage(value: unknown): ServicesUsage | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const out = { ...NO_SERVICES };
  for (const key of Object.keys(NO_SERVICES) as (keyof ServicesUsage)[]) out[key] = raw[key] === true;
  return out;
}

export function sameUsage(a: ServicesUsage | null | undefined, b: ServicesUsage | null | undefined): boolean {
  if (!a || !b) return a === b;
  return (Object.keys(NO_SERVICES) as (keyof ServicesUsage)[]).every((k) => a[k] === b[k]);
}
