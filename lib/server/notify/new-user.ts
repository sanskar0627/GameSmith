import "server-only";

import { isIP } from "node:net";

import { and, count, eq, isNull } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { users, webhookEvents } from "@/lib/db/schema";
import { reportError, reportMessage, sentryConfigured } from "@/lib/observability/report";

import { escapeHtml, ownerEmailConfigured, sendOwnerEmail, type OwnerEmail } from "./mailer";

export type NewUserNotice = {
  userId: string;
  name?: string | null;
  email?: string | null;
  provider?: string | null;
  ip?: string | null;
  city?: string | null;
  country?: string | null;
  source: "webhook" | "first-visit";
};

export type GeoLocation = {
  latitude?: number;
  longitude?: number;
  city?: string;
  region?: string;
  country?: string;
  timezone?: string;
  org?: string;
};

export type NotifyResult = "sent" | "duplicate" | "disabled" | "failed";

function ipv4Private(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

export function normalizeIp(raw: string | null | undefined): string | null {
  let ip = raw?.trim();
  if (!ip) return null;
  if (ip.startsWith("[")) ip = ip.slice(1, ip.indexOf("]") > 0 ? ip.indexOf("]") : undefined);
  else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"));
  return isIP(ip) ? ip : null;
}

export function isPublicIp(raw: string | null | undefined): boolean {
  const ip = normalizeIp(raw);
  if (!ip) return false;
  if (isIP(ip) === 4) return !ipv4Private(ip);
  const lower = ip.toLowerCase();
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return !ipv4Private(mapped[1]);
  if (lower === "::" || lower === "::1") return false;
  return !/^(f[cd]|fe[89ab]|ff)/.test(lower);
}

export function clientIpFromHeaders(headers: Pick<Headers, "get">): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0];
  return normalizeIp(forwarded) ?? normalizeIp(headers.get("x-real-ip"));
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : undefined);
const coordinate = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

export async function lookupGeo(ip: string): Promise<GeoLocation | undefined> {
  if (!isPublicIp(ip)) return undefined;
  try {
    const response = await fetch(`https://ipapi.co/${encodeURIComponent(normalizeIp(ip) ?? ip)}/json/`, {
      headers: { accept: "application/json", "user-agent": "gamesmith-server/1.0" },
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) return undefined;
    const data = (await response.json()) as Record<string, unknown>;
    if (data.error) return undefined;
    return {
      latitude: coordinate(data.latitude),
      longitude: coordinate(data.longitude),
      city: text(data.city),
      region: text(data.region),
      country: text(data.country_name),
      timezone: text(data.timezone),
      org: text(data.org),
    };
  } catch {
    return undefined;
  }
}

async function activeUserCount(database: Executor): Promise<number | null> {
  try {
    const [row] = await database.select({ n: count() }).from(users).where(isNull(users.deletedAt));
    return row ? Number(row.n) : null;
  } catch {
    return null;
  }
}

function formatIn(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "long" }).format(date);
}

export function newUserEmail(notice: NewUserNotice, geo: GeoLocation | undefined, total: number | null, at: Date): OwnerEmail {
  const who = text(notice.name) ?? text(notice.email) ?? notice.userId;
  const city = geo?.city ?? text(notice.city);
  const place = [city, geo?.region, geo?.country ?? text(notice.country)].filter(Boolean).join(", ");
  const hasCoordinates = geo?.latitude !== undefined && geo?.longitude !== undefined;
  const coordinates = hasCoordinates ? `${geo!.latitude}, ${geo!.longitude}` : undefined;
  const mapUrl = hasCoordinates ? `https://www.google.com/maps?q=${geo!.latitude},${geo!.longitude}` : undefined;
  const rows: [string, string | undefined, string?][] = [
    ["Name", text(notice.name)],
    ["Email", text(notice.email)],
    ["Clerk user id", notice.userId],
    ["Sign-in method", text(notice.provider) ?? "unknown"],
    ["Signed up (UTC)", at.toISOString()],
    ["Signed up (India)", formatIn(at, "Asia/Kolkata")],
    ["Detected by", notice.source === "webhook" ? "Clerk webhook" : "first visit to the app"],
    ["IP address", normalizeIp(notice.ip) ?? undefined],
    ["Location (approximate, from IP)", place || undefined],
    ["Coordinates (approximate, from IP)", coordinates, mapUrl],
    ["Timezone (approximate, from IP)", geo?.timezone],
    ["ISP / network (approximate, from IP)", geo?.org],
    ["Total users now", total === null ? undefined : String(total)],
  ];
  const shown = rows.filter(([, value]) => value !== undefined && value !== "");
  const textBody = [
    `A new user signed up for GameSmith.`,
    "",
    ...shown.map(([label, value, link]) => `${label}: ${value}${link ? ` (${link})` : ""}`),
  ].join("\n");
  const html = [
    `<p>A new user signed up for GameSmith.</p>`,
    `<table cellpadding="6" style="border-collapse:collapse;font-family:sans-serif;font-size:14px">`,
    ...shown.map(([label, value, link]) => {
      const cell = link
        ? `<a href="${escapeHtml(link)}">${escapeHtml(value!)}</a>`
        : escapeHtml(value!);
      return `<tr><td style="color:#666;vertical-align:top">${escapeHtml(label)}</td><td>${cell}</td></tr>`;
    }),
    `</table>`,
  ].join("\n");
  return { subject: `New GameSmith user: ${who}`, text: textBody, html };
}

export async function notifyNewUser(
  notice: NewUserNotice,
  options: { database?: Executor; env?: NodeJS.ProcessEnv; now?: Date } = {},
): Promise<NotifyResult> {
  const env = options.env ?? process.env;
  const byEmail = ownerEmailConfigured(env);
  if (!byEmail && !sentryConfigured(env)) return "disabled";
  const claimId = `notify:new-user:${notice.userId}`;
  let database: Executor | undefined;
  try {
    database = options.database ?? db();
    const claimed = await database
      .insert(webhookEvents)
      .values({ id: claimId, source: "notify", type: "new-user" })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.id });
    if (claimed.length === 0) return "duplicate";
    const ip = normalizeIp(notice.ip);
    const [geo, total] = await Promise.all([ip ? lookupGeo(ip) : undefined, activeUserCount(database)]);
    const mail = newUserEmail({ ...notice, ip }, geo, total, options.now ?? new Date());
    const sent = byEmail ? await sendOwnerEmail(mail, env) : await sendNewUserToSentry(notice, mail, geo, env);
    if (sent) return "sent";
  } catch (error) {
    await reportError(error, { source: "notify", tags: { kind: "new-user", userId: notice.userId } }, env);
  }
  await database
    ?.delete(webhookEvents)
    .where(and(eq(webhookEvents.id, claimId), eq(webhookEvents.source, "notify")))
    .catch(() => undefined);
  return "failed";
}

async function sendNewUserToSentry(
  notice: NewUserNotice,
  mail: OwnerEmail,
  geo: GeoLocation | undefined,
  env: NodeJS.ProcessEnv,
): Promise<boolean> {
  return reportMessage(
    {
      message: `${mail.subject}\n\n${mail.text}`,
      level: "info",
      logger: "new-user",
      fingerprint: ["new-user", notice.userId],
      tags: {
        site_event: "new-user",
        user_email: text(notice.email),
        user_name: text(notice.name),
        sign_in: text(notice.provider),
        city: geo?.city ?? text(notice.city),
        country: geo?.country ?? text(notice.country),
        coordinates: geo?.latitude !== undefined && geo?.longitude !== undefined ? `${geo.latitude},${geo.longitude}` : undefined,
      },
    },
    env,
  );
}
