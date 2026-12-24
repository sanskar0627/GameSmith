import { generateKeyPairSync, verify } from "node:crypto";

import { describe, expect, it } from "vitest";

import { ascToken, parseAscKey, validateAscKey } from "@/lib/server/ship/app-store";
import {
  accessToken,
  parseServiceAccount,
  PlayError,
  PUBLISHER,
  serviceAccountAssertion,
  UPLOAD,
  uploadBundle,
  validatePlayCredentials,
  type ServiceAccount,
} from "@/lib/server/ship/google-play";

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SA_JSON = JSON.stringify({
  type: "service_account",
  project_id: "proj",
  client_email: "uploader@proj.iam.gserviceaccount.com",
  private_key: rsa.privateKey.export({ type: "pkcs8", format: "pem" }),
  token_uri: "https://oauth2.googleapis.com/token",
});
const sa: ServiceAccount = parseServiceAccount(SA_JSON);
const PKG = "com.me.skyrunner";

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };

/** A scripted Android Publisher API. Each handler sees the request and returns [status, json]. */
function fakePlay(handlers: Partial<Record<string, (call: Call) => [number, unknown]>> = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    let body: unknown = init?.body;
    if (typeof body === "string" && headers["content-type"]?.includes("json")) body = JSON.parse(body);
    const call = { method, url, headers, body };
    calls.push(call);
    const route = (name: string, fallback: [number, unknown]) => {
      const [status, json] = handlers[name]?.(call) ?? fallback;
      return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
    };
    if (url === sa.token_uri) return route("token", [200, { access_token: "ya29.test", expires_in: 3600 }]);
    if (method === "POST" && url === `${PUBLISHER}/${PKG}/edits`) return route("insert", [200, { id: "edit-1" }]);
    if (method === "POST" && url.startsWith(`${UPLOAD}/${PKG}/edits/edit-1/bundles`)) return route("upload", [200, { versionCode: 7, sha256: "ab" }]);
    if (method === "PUT" && url === `${PUBLISHER}/${PKG}/edits/edit-1/tracks/internal`) return route("track", [200, body]);
    if (method === "POST" && url === `${PUBLISHER}/${PKG}/edits/edit-1:commit`) return route("commit", [200, { id: "edit-1" }]);
    if (method === "DELETE" && url === `${PUBLISHER}/${PKG}/edits/edit-1`) return route("delete", [204, {}]);
    return new Response("{}", { status: 599 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("service account keys", () => {
  it("parses a real-format key and rejects others with friendly messages", () => {
    expect(sa.client_email).toBe("uploader@proj.iam.gserviceaccount.com");
    expect(() => parseServiceAccount("not json")).toThrow(/valid JSON/);
    expect(() => parseServiceAccount(JSON.stringify({ type: "authorized_user" }))).toThrow(/service account/);
    expect(() => parseServiceAccount(JSON.stringify({ type: "service_account", client_email: "x@gmail.com", private_key: "k" }))).toThrow(/client_email/);
  });

  it("only ever sends the assertion to Google's token endpoint", () => {
    const base = JSON.parse(SA_JSON) as Record<string, unknown>;
    for (const evil of ["https://attacker.example/token", "https://169.254.169.254/latest", "https://gamesmith-app:3000/api/x", "http://oauth2.googleapis.com/token"]) {
      expect(parseServiceAccount(JSON.stringify({ ...base, token_uri: evil })).token_uri, evil).toBe("https://oauth2.googleapis.com/token");
    }
    expect(parseServiceAccount(JSON.stringify({ ...base, token_uri: "https://accounts.google.com/o/oauth2/token" })).token_uri).toBe(
      "https://accounts.google.com/o/oauth2/token",
    );
  });

  it("signs an RS256 assertion for the androidpublisher scope", () => {
    const now = 1_800_000_000;
    const jwt = serviceAccountAssertion(sa, now);
    const [h, p, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: sa.token_uri,
      iat: now,
      exp: now + 3600,
    });
    expect(verify("RSA-SHA256", Buffer.from(`${h}.${p}`), rsa.publicKey, Buffer.from(s, "base64url"))).toBe(true);
  });

  it("exchanges the assertion for a token with the JWT bearer grant", async () => {
    const play = fakePlay();
    expect(await accessToken(sa, play.fetchImpl)).toBe("ya29.test");
    const body = new URLSearchParams(String(play.calls[0].body));
    expect(body.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    expect(body.get("assertion")?.split(".")).toHaveLength(3);
  });
});

describe("Play upload (edits workflow)", () => {
  const aab = Buffer.from("PK fake aab");

  it("inserts an edit, uploads the bundle, sets the track, commits", async () => {
    const play = fakePlay();
    const steps: string[] = [];
    const result = await uploadBundle({ sa, packageName: PKG, aab, track: "internal", releaseName: "1.0.0 (7)", releaseNotes: "First!", fetch: play.fetchImpl, onStep: (s) => void steps.push(s) });
    expect(result).toEqual({ versionCode: 7, editId: "edit-1", releaseStatus: "completed" });
    expect(steps).toEqual(["token", "edit", "upload", "track", "commit"]);
    expect(play.calls.map((c) => `${c.method} ${c.url.replace(/^https:\/\/[^/]+/, "")}`)).toEqual([
      "POST /token",
      `POST /androidpublisher/v3/applications/${PKG}/edits`,
      `POST /upload/androidpublisher/v3/applications/${PKG}/edits/edit-1/bundles?uploadType=media`,
      `PUT /androidpublisher/v3/applications/${PKG}/edits/edit-1/tracks/internal`,
      `POST /androidpublisher/v3/applications/${PKG}/edits/edit-1:commit`,
    ]);
    for (const call of play.calls.slice(1)) expect(call.headers.authorization).toBe("Bearer ya29.test");
    expect(play.calls[2].headers["content-type"]).toBe("application/octet-stream");
    expect(Buffer.from(play.calls[2].body as Uint8Array).toString()).toBe("PK fake aab");
    expect(play.calls[3].body).toEqual({
      track: "internal",
      releases: [{ name: "1.0.0 (7)", versionCodes: ["7"], status: "completed", releaseNotes: [{ language: "en-US", text: "First!" }] }],
    });
  });

  it("retries as a draft release when the app was never published", async () => {
    let commits = 0;
    const play = fakePlay({
      commit: () => (++commits === 1 ? [400, { error: { message: "Only releases with status draft may be created on draft app." } }] : [200, { id: "edit-1" }]),
    });
    const result = await uploadBundle({ sa, packageName: PKG, aab, track: "internal", releaseName: "r", fetch: play.fetchImpl });
    expect(result.releaseStatus).toBe("draft");
    const tracks = play.calls.filter((c) => c.method === "PUT").map((c) => (c.body as { releases: { status: string }[] }).releases[0].status);
    expect(tracks).toEqual(["completed", "draft"]);
  });

  it("explains a missing app (first upload must be manual) and deletes the edit on failure", async () => {
    const play = fakePlay({ upload: () => [404, { error: { message: "Package not found" } }] });
    const error = await uploadBundle({ sa, packageName: PKG, aab, track: "internal", releaseName: "r", fetch: play.fetchImpl }).catch((e) => e);
    expect(error).toBeInstanceOf(PlayError);
    expect(error.code).toBe("app-not-found");
    expect(error.message).toMatch(/upload the first build there by hand/);
    expect(play.calls.at(-1)?.method).toBe("DELETE");
  });

  it("maps 403 to a permissions hint and a refused token to invalid credentials", async () => {
    const forbidden = fakePlay({ insert: () => [403, { error: { message: "The caller does not have permission" } }] });
    await expect(uploadBundle({ sa, packageName: PKG, aab, track: "internal", releaseName: "r", fetch: forbidden.fetchImpl })).rejects.toMatchObject({ code: "no-access" });
    const badKey = fakePlay({ token: () => [400, { error: "invalid_grant", error_description: "Invalid JWT Signature." }] });
    await expect(uploadBundle({ sa, packageName: PKG, aab, track: "internal", releaseName: "r", fetch: badKey.fetchImpl })).rejects.toMatchObject({
      code: "invalid-credentials",
      message: expect.stringContaining("Invalid JWT Signature"),
    });
  });

  it("fails gracefully when Google can't be reached", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    await expect(uploadBundle({ sa, packageName: PKG, aab, track: "internal", releaseName: "r", fetch: down })).rejects.toMatchObject({ code: "unreachable" });
  });
});

describe("Play credential dry run", () => {
  it("checks the token only when there's no app yet", async () => {
    const play = fakePlay();
    expect(await validatePlayCredentials(sa, null, play.fetchImpl)).toEqual({ ok: true, appAccess: null });
    expect(play.calls).toHaveLength(1);
  });

  it("opens and deletes an edit to prove access to the app, changing nothing", async () => {
    const play = fakePlay();
    expect(await validatePlayCredentials(sa, PKG, play.fetchImpl)).toEqual({ ok: true, appAccess: true });
    expect(play.calls.map((c) => c.method)).toEqual(["POST", "POST", "DELETE"]);
    expect(play.calls.some((c) => c.url.includes(":commit"))).toBe(false);
  });

  it("reports a working key without access to the app", async () => {
    const play = fakePlay({ insert: () => [404, { error: { message: "not found" } }] });
    expect(await validatePlayCredentials(sa, PKG, play.fetchImpl)).toEqual({ ok: true, appAccess: false });
  });

  it("returns invalid credentials instead of throwing", async () => {
    const play = fakePlay({ token: () => [401, { error: "invalid_client" }] });
    const result = await validatePlayCredentials(sa, PKG, play.fetchImpl);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("invalid-credentials");
  });
});

describe("App Store Connect keys", () => {
  const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const p8 = ec.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const input = { keyId: "2X9R4HXF34", issuerId: "57246542-96fe-1a63-e053-0824d011072a", privateKey: p8 };

  it("validates the key id, issuer id and .p8", () => {
    expect(parseAscKey(input).keyId).toBe("2X9R4HXF34");
    expect(() => parseAscKey({ ...input, keyId: "short" })).toThrow(/10 letters/);
    expect(() => parseAscKey({ ...input, issuerId: "nope" })).toThrow(/issuer id/);
    expect(() => parseAscKey({ ...input, privateKey: rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString() })).toThrow(/isn't an App Store Connect key/);
  });

  it("signs ES256 tokens for appstoreconnect-v1 that live at most 20 minutes", () => {
    const now = 1_800_000_000;
    const token = ascToken(parseAscKey(input), now, 3600);
    const [h, p, s] = token.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "2X9R4HXF34", typ: "JWT" });
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({ iss: input.issuerId, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" });
    const ok = verify("sha256", Buffer.from(`${h}.${p}`), { key: ec.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
    expect(ok).toBe(true);
  });

  it("dry-runs with a read-only request", async () => {
    const seen: string[] = [];
    const fetchOk = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push(`${init?.method ?? "GET"} ${String(url)}`);
      return new Response(JSON.stringify({ data: [], meta: { paging: { total: 2 } } }), { status: 200 });
    }) as typeof fetch;
    expect(await validateAscKey(parseAscKey(input), fetchOk)).toEqual({ ok: true, apps: 2 });
    expect(seen).toEqual(["GET https://api.appstoreconnect.apple.com/v1/apps?limit=1"]);
    const fetch401 = (async () => new Response("{}", { status: 401 })) as typeof fetch;
    const result = await validateAscKey(parseAscKey(input), fetch401);
    expect(result.ok).toBe(false);
  });
});
