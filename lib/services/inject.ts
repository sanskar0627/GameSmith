export const SERVICES_META_NAME = "gamesmith-services";

export type ServicesMeta = { api: string; game: string; key: string; platform: "web" | "android" | "ios" };

const escapeAttribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function servicesApiBase(appUrl: string): string {
  return `${new URL(appUrl).origin}/api/v1/play`;
}

export function injectServicesMeta(html: string, meta: ServicesMeta): string {
  const tag = `<meta name="${SERVICES_META_NAME}" content="${escapeAttribute(JSON.stringify(meta))}" />`;
  const existing = new RegExp(`<meta[^>]+name=["']${SERVICES_META_NAME}["'][^>]*>`, "gi");
  const clean = html.replace(existing, "");
  if (/<head[^>]*>/i.test(clean)) return clean.replace(/<head([^>]*)>/i, `<head$1>\n    ${tag}`);
  return `${tag}\n${clean}`;
}
