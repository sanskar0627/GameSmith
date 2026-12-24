import "server-only";

import { createSign } from "node:crypto";

/**
 * Google Play Android Publisher API v3, the edits workflow:
 *   edits.insert -> edits.bundles.upload -> edits.tracks.update -> edits.commit
 * Auth: a service account (JSON key) exchanging a signed JWT for an OAuth
 * token with the androidpublisher scope. `fetch` is injectable so the whole
 * flow is tested against a mocked HTTP layer (tests/google-play.test.ts).
 *
 * Play's rules the product encodes: the app must already exist in the Play
 * Console with one release uploaded by hand before the API can publish to
 * it, and apps that were never published only accept "draft" releases.
 */

export const PUBLISHER = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
export const UPLOAD = "https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications";
export const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
/**
 * Google's token endpoints. The key file's token_uri is user input: any other
 * value is ignored, so a crafted file can't make the server POST to (and
 * echo errors from) an arbitrary URL.
 */
const GOOGLE_TOKEN_URIS = new Set([DEFAULT_TOKEN_URI, "https://accounts.google.com/o/oauth2/token", "https://www.googleapis.com/oauth2/v4/token"]);

export type ServiceAccount = { client_email: string; private_key: string; token_uri: string; project_id?: string };

export type PlayTrack = "internal" | "alpha" | "beta" | "production";
export const PLAY_TRACK_LABELS: Record<PlayTrack, string> = {
  internal: "Internal testing",
  alpha: "Closed testing",
  beta: "Open testing",
  production: "Production",
};

export class PlayError extends Error {
  constructor(
    readonly code: "invalid-credentials" | "no-access" | "app-not-found" | "rejected" | "unreachable",
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "PlayError";
  }
}

type Fetch = typeof fetch;

/** Validates and narrows a pasted service account key. Throws a friendly message. */
export function parseServiceAccount(raw: string): ServiceAccount {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new PlayError("invalid-credentials", "That isn't valid JSON. Paste the whole key file you downloaded from Google Cloud.");
  }
  if (data.type !== "service_account") throw new PlayError("invalid-credentials", 'This doesn\'t look like a service account key ("type" should be "service_account").');
  const email = data.client_email;
  const key = data.private_key;
  if (typeof email !== "string" || !/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(email)) {
    throw new PlayError("invalid-credentials", "The key has no valid client_email.");
  }
  if (typeof key !== "string" || !key.includes("BEGIN PRIVATE KEY")) throw new PlayError("invalid-credentials", "The key has no private_key.");
  const tokenUri = typeof data.token_uri === "string" && GOOGLE_TOKEN_URIS.has(data.token_uri) ? data.token_uri : DEFAULT_TOKEN_URI;
  return { client_email: email, private_key: key, token_uri: tokenUri, project_id: typeof data.project_id === "string" ? data.project_id : undefined };
}

const b64url = (input: Buffer | string) => Buffer.from(input).toString("base64url");

/** RS256 JWT assertion for the token endpoint (Google OAuth 2.0 for service accounts). */
export function serviceAccountAssertion(sa: ServiceAccount, now = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri, iat: now, exp: now + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
}

async function call(fetchImpl: Fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, signal: init.signal ?? AbortSignal.timeout(120_000) });
  } catch {
    throw new PlayError("unreachable", "Couldn't reach Google Play. Try again in a minute.");
  }
}

async function errorText(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } | string; error_description?: string };
    if (typeof body.error === "string") return body.error_description ?? body.error;
    return body.error?.message ?? `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export async function accessToken(sa: ServiceAccount, fetchImpl: Fetch = fetch): Promise<string> {
  let assertion: string;
  try {
    assertion = serviceAccountAssertion(sa);
  } catch {
    throw new PlayError("invalid-credentials", "The private key in this file can't be used to sign. Download a new key.");
  }
  const res = await call(fetchImpl, sa.token_uri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
  });
  if (!res.ok) throw new PlayError("invalid-credentials", `Google refused this key: ${await errorText(res)}`, res.status);
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new PlayError("invalid-credentials", "Google returned no access token.");
  return body.access_token;
}

function mapApiError(status: number, message: string, packageName: string): PlayError {
  if (status === 401) return new PlayError("invalid-credentials", "Google Play rejected the credentials.", status);
  if (status === 403) {
    return new PlayError(
      "no-access",
      "This service account can't manage the app. In Play Console > Users and permissions, invite its email and give it release permissions for this app.",
      status,
    );
  }
  if (status === 404) {
    return new PlayError(
      "app-not-found",
      `Google Play has no app ${packageName} that this account can see. Create it in the Play Console and upload the first build there by hand; after that GameSmith can upload updates.`,
      status,
    );
  }
  return new PlayError("rejected", `Google Play: ${message}`, status);
}

const enc = encodeURIComponent;

/**
 * Dry run: checks the key can get a token and, given a package name, open
 * (and immediately delete) an edit for that app. Never changes anything.
 */
export async function validatePlayCredentials(
  sa: ServiceAccount,
  packageName: string | null,
  fetchImpl: Fetch = fetch,
): Promise<{ ok: true; appAccess: boolean | null } | { ok: false; error: PlayError }> {
  try {
    const token = await accessToken(sa, fetchImpl);
    if (!packageName) return { ok: true, appAccess: null };
    const auth = { authorization: `Bearer ${token}` };
    const insert = await call(fetchImpl, `${PUBLISHER}/${enc(packageName)}/edits`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: "{}" });
    if (!insert.ok) {
      const error = mapApiError(insert.status, await errorText(insert), packageName);
      if (error.code === "app-not-found" || error.code === "no-access") return { ok: true, appAccess: false };
      return { ok: false, error };
    }
    const { id } = (await insert.json()) as { id: string };
    await call(fetchImpl, `${PUBLISHER}/${enc(packageName)}/edits/${enc(id)}`, { method: "DELETE", headers: auth }).catch(() => {});
    return { ok: true, appAccess: true };
  } catch (error) {
    if (error instanceof PlayError) return { ok: false, error };
    throw error;
  }
}

export type UploadInput = {
  sa: ServiceAccount;
  packageName: string;
  aab: Buffer;
  track: PlayTrack;
  releaseName: string;
  releaseNotes?: string;
  fetch?: Fetch;
  onStep?: (step: "token" | "edit" | "upload" | "track" | "commit") => void | Promise<void>;
};

export type UploadResult = { versionCode: number; editId: string; releaseStatus: "completed" | "draft" };

const DRAFT_APP = /draft app|only releases with status draft/i;

/** Uploads an AAB and releases it to a track, in one edit. */
export async function uploadBundle(input: UploadInput): Promise<UploadResult> {
  const fetchImpl = input.fetch ?? fetch;
  const pkg = enc(input.packageName);
  await input.onStep?.("token");
  const token = await accessToken(input.sa, fetchImpl);
  const auth = { authorization: `Bearer ${token}` };

  await input.onStep?.("edit");
  const insert = await call(fetchImpl, `${PUBLISHER}/${pkg}/edits`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: "{}" });
  if (!insert.ok) throw mapApiError(insert.status, await errorText(insert), input.packageName);
  const { id: editId } = (await insert.json()) as { id: string };
  const edit = enc(editId);

  try {
    await input.onStep?.("upload");
    const upload = await call(fetchImpl, `${UPLOAD}/${pkg}/edits/${edit}/bundles?uploadType=media`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/octet-stream" },
      body: new Uint8Array(input.aab),
      signal: AbortSignal.timeout(10 * 60_000),
    });
    if (!upload.ok) throw mapApiError(upload.status, await errorText(upload), input.packageName);
    const bundle = (await upload.json()) as { versionCode?: number; sha256?: string };
    if (typeof bundle.versionCode !== "number") throw new PlayError("rejected", "Google Play didn't return a version code for the bundle.");

    const release = async (status: "completed" | "draft") => {
      await input.onStep?.("track");
      const notes = input.releaseNotes?.trim();
      const res = await call(fetchImpl, `${PUBLISHER}/${pkg}/edits/${edit}/tracks/${enc(input.track)}`, {
        method: "PUT",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({
          track: input.track,
          releases: [
            {
              name: input.releaseName.slice(0, 50),
              versionCodes: [String(bundle.versionCode)],
              status,
              ...(notes ? { releaseNotes: [{ language: "en-US", text: notes.slice(0, 500) }] } : {}),
            },
          ],
        }),
      });
      if (!res.ok) return { ok: false as const, status: res.status, message: await errorText(res) };
      await input.onStep?.("commit");
      const commit = await call(fetchImpl, `${PUBLISHER}/${pkg}/edits/${edit}:commit`, { method: "POST", headers: auth });
      if (!commit.ok) return { ok: false as const, status: commit.status, message: await errorText(commit) };
      return { ok: true as const };
    };

    let releaseStatus: "completed" | "draft" = "completed";
    let outcome = await release("completed");
    // Apps that were never published only take draft releases; retry as a draft in the same edit.
    if (!outcome.ok && DRAFT_APP.test(outcome.message)) {
      releaseStatus = "draft";
      outcome = await release("draft");
    }
    if (!outcome.ok) throw mapApiError(outcome.status, outcome.message, input.packageName);
    return { versionCode: bundle.versionCode, editId, releaseStatus };
  } catch (error) {
    // Leave nothing half done in the console.
    await call(fetchImpl, `${PUBLISHER}/${pkg}/edits/${edit}`, { method: "DELETE", headers: auth }).catch(() => {});
    throw error;
  }
}

export function playConsoleUrl(packageName: string): string {
  return `https://play.google.com/console/developers/app/${encodeURIComponent(packageName)}`;
}
