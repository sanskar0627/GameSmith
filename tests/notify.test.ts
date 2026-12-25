import type { UserJSON } from "@clerk/nextjs/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/lib/db";
import { webhookEvents } from "@/lib/db/schema";
import { notifyClerkSignup, signupActivity, signupProvider } from "@/lib/server/notify/clerk-signup";
import { escapeHtml, resendRequest, sendOwnerEmail } from "@/lib/server/notify/mailer";
import {
  clientIpFromHeaders,
  isPublicIp,
  newUserEmail,
  notifyNewUser,
} from "@/lib/server/notify/new-user";

import { createUser } from "./support/factories";

const ENV = { NODE_ENV: "test", RESEND_API_KEY: "re_test_key" } as NodeJS.ProcessEnv;

type Call = { url: string; init?: RequestInit };

function stubFetch(geo: () => Response | Promise<Response> = () => Response.json({ error: true })) {
  const calls: Call[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.startsWith("https://ipapi.co/")) return geo();
    if (url === "https://api.resend.com/emails") return Response.json({ id: "email_1" });
    throw new Error(`unexpected fetch ${url}`);
  });
  return { calls, spy, emails: () => calls.filter((c) => c.url.includes("resend")) };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("sendOwnerEmail", () => {
  it("does nothing without RESEND_API_KEY", async () => {
    const { calls } = stubFetch();
    expect(await sendOwnerEmail({ subject: "s", text: "t", html: "h" }, { NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("builds the Resend request with defaults", () => {
    const { url, init } = resendRequest({ subject: "Hi\nthere", text: "t", html: "<b>h</b>" }, ENV);
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer re_test_key");
    expect(JSON.parse(init.body as string)).toEqual({
      from: "GameSmith <alerts@sanskarshukla.com>",
      to: ["sanskar0627@gmail.com"],
      subject: "Hi there",
      text: "t",
      html: "<b>h</b>",
    });
    const custom = resendRequest({ subject: "s", text: "t", html: "h" }, { ...ENV, OWNER_ALERT_EMAIL: "o@example.com", ALERT_EMAIL_FROM: "X <x@example.com>" });
    expect(JSON.parse(custom.init.body as string)).toMatchObject({ from: "X <x@example.com>", to: ["o@example.com"] });
  });

  it("sends, and reports instead of throwing when Resend fails", async () => {
    const { emails } = stubFetch();
    expect(await sendOwnerEmail({ subject: "s", text: "t", html: "h" }, ENV)).toBe(true);
    expect(emails()).toHaveLength(1);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("nope", { status: 422 }));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sendOwnerEmail({ subject: "s", text: "t", html: "h" }, ENV)).toBe(false);
    expect(JSON.parse(error.mock.calls.at(-1)![0] as string)).toMatchObject({ source: "notify", message: expect.stringContaining("422") });
  });

  it("escapes html", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });
});

describe("ip helpers", () => {
  it("only treats public addresses as public", () => {
    for (const ip of ["10.0.0.1", "127.0.0.1", "192.168.1.9", "172.20.0.4", "169.254.1.1", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "nonsense", ""]) {
      expect(isPublicIp(ip)).toBe(false);
    }
    for (const ip of ["8.8.8.8", "49.36.10.2", "2001:4860:4860::8888", "::ffff:8.8.4.4", "[2606:4700::1111]", "1.1.1.1:443"]) {
      expect(isPublicIp(ip)).toBe(true);
    }
  });

  it("reads the client ip from forwarding headers", () => {
    expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": "49.36.10.2, 172.18.0.3" }))).toBe("49.36.10.2");
    expect(clientIpFromHeaders(new Headers({ "x-real-ip": "8.8.8.8" }))).toBe("8.8.8.8");
    expect(clientIpFromHeaders(new Headers())).toBeNull();
  });
});

describe("newUserEmail", () => {
  it("escapes user values and labels location as approximate", () => {
    const email = newUserEmail(
      { userId: "user_x", name: `<script>alert(1)</script>`, email: "a@example.com", ip: "8.8.8.8", source: "webhook" },
      { latitude: 12.97, longitude: 77.59, city: "Bengaluru", region: "Karnataka", country: "India", timezone: "Asia/Kolkata", org: "ISP <b>" },
      3,
      new Date("2026-12-25T10:00:00Z"),
    );
    expect(email.subject).toBe("New GameSmith user: <script>alert(1)</script>");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.html).toContain("ISP &lt;b&gt;");
    expect(email.html).toContain(`href="https://www.google.com/maps?q=12.97,77.59"`);
    expect(email.text).toContain("Coordinates (approximate, from IP): 12.97, 77.59 (https://www.google.com/maps?q=12.97,77.59)");
    expect(email.text).toContain("Location (approximate, from IP): Bengaluru, Karnataka, India");
    expect(email.text).toContain("Signed up (UTC): 2026-12-25T10:00:00.000Z");
    expect(email.text).toContain("Total users now: 3");
  });
});

describe("notifyNewUser", () => {
  it("sends once per user", async () => {
    await createUser("user_n");
    const { emails, calls } = stubFetch(() =>
      Response.json({ latitude: 19.07, longitude: 72.87, city: "Mumbai", region: "Maharashtra", country_name: "India", timezone: "Asia/Kolkata", org: "Jio" }),
    );
    const notice = { userId: "user_n", name: "Nia", email: "nia@example.com", ip: "49.36.10.2", source: "first-visit" as const };
    expect(await notifyNewUser(notice, { env: ENV })).toBe("sent");
    expect(await notifyNewUser(notice, { env: ENV })).toBe("duplicate");
    expect(emails()).toHaveLength(1);
    expect(calls.filter((c) => c.url === "https://ipapi.co/49.36.10.2/json/")).toHaveLength(1);
    const body = JSON.parse(emails()[0].init!.body as string);
    expect(body.subject).toBe("New GameSmith user: Nia");
    expect(body.text).toContain("Mumbai, Maharashtra, India");
    expect(body.text).toContain("https://www.google.com/maps?q=19.07,72.87");
    expect(body.text).toContain("Total users now: 1");
  });

  it("skips the geo lookup for private addresses", async () => {
    const { calls, emails } = stubFetch();
    expect(await notifyNewUser({ userId: "user_p", email: "p@example.com", ip: "10.1.2.3", source: "first-visit" }, { env: ENV })).toBe("sent");
    expect(calls.some((c) => c.url.includes("ipapi"))).toBe(false);
    expect(emails()).toHaveLength(1);
  });

  it("still sends when the geo lookup fails", async () => {
    const { emails } = stubFetch(() => {
      throw new Error("geo down");
    });
    expect(await notifyNewUser({ userId: "user_g", email: "g@example.com", ip: "8.8.8.8", source: "webhook" }, { env: ENV })).toBe("sent");
    expect(JSON.parse(emails()[0].init!.body as string).text).toContain("IP address: 8.8.8.8");
  });

  it("does nothing when email is not configured", async () => {
    const { calls } = stubFetch();
    expect(await notifyNewUser({ userId: "user_d", source: "webhook" }, { env: { NODE_ENV: "test" } as NodeJS.ProcessEnv })).toBe("disabled");
    expect(calls).toHaveLength(0);
    expect(await db().select().from(webhookEvents)).toHaveLength(0);
  });

  it("falls back to a Sentry event when Resend is not configured", async () => {
    const calls: Call[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response("{}", { status: 200 });
    });
    const env = { NODE_ENV: "test", SENTRY_DSN: "https://pub@o1.ingest.sentry.io/42" } as NodeJS.ProcessEnv;
    const notice = { userId: "user_s", name: "Sam", email: "sam@example.com", provider: "google", source: "webhook" as const };
    expect(await notifyNewUser(notice, { env })).toBe("sent");
    expect(await notifyNewUser(notice, { env })).toBe("duplicate");
    const sentry = calls.filter((c) => c.url === "https://o1.ingest.sentry.io/api/42/envelope/");
    expect(sentry).toHaveLength(1);
    const event = JSON.parse(String(sentry[0].init!.body).split("\n")[2]);
    expect(event.level).toBe("info");
    expect(event.fingerprint).toEqual(["new-user", "user_s"]);
    expect(event.message.formatted).toContain("New GameSmith user: Sam");
    expect(event.tags.user_email).toBe("sam@example.com");
    expect(event.tags.sign_in).toBe("google");
  });

  it("releases the claim when sending fails so a later trigger can retry", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("down", { status: 500 }));
    expect(await notifyNewUser({ userId: "user_r", source: "webhook" }, { env: ENV })).toBe("failed");
    const { emails } = stubFetch();
    expect(await notifyNewUser({ userId: "user_r", source: "first-visit" }, { env: ENV })).toBe("sent");
    expect(emails()).toHaveLength(1);
  });
});

describe("Clerk signup notice", () => {
  const data = {
    id: "user_c",
    first_name: "Cleo",
    last_name: null,
    username: null,
    image_url: "",
    primary_email_address_id: "idn_1",
    email_addresses: [{ id: "idn_1", email_address: "cleo@example.com" }],
    external_accounts: [{ provider: "oauth_google" }],
  } as unknown as UserJSON;

  it("retries the session lookup until activity appears", async () => {
    const lookup = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("429")).mockResolvedValue({ ipAddress: "8.8.8.8", city: "X", country: "Y" });
    const sleep = vi.fn(async () => {});
    expect(await signupActivity("user_c", { lookup, sleep })).toEqual({ ipAddress: "8.8.8.8", city: "X", country: "Y" });
    expect(lookup).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    const never = vi.fn(async () => undefined);
    expect(await signupActivity("user_c", { lookup: never, sleep })).toBeUndefined();
    expect(never).toHaveBeenCalledTimes(4);
  });

  it("emails name, email, provider and session location", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    const { emails } = stubFetch();
    const result = await notifyClerkSignup(data, { lookup: async () => ({ ipAddress: "10.0.0.5", city: "Bhopal", country: "IN" }), sleep: async () => {} });
    expect(result).toBe("sent");
    const body = JSON.parse(emails()[0].init!.body as string);
    expect(body.subject).toBe("New GameSmith user: Cleo");
    expect(body.text).toContain("Email: cleo@example.com");
    expect(body.text).toContain("Sign-in method: oauth_google");
    expect(body.text).toContain("Location (approximate, from IP): Bhopal, IN");
    expect(signupProvider({ ...data, external_accounts: [] } as unknown as UserJSON)).toBe("email");
  });
});
