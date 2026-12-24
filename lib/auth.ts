import { auth } from "@clerk/nextjs/server";
import { headers } from "next/headers";

import { isCrossOriginRequest } from "@/lib/server/csrf";

/**
 * Server-side auth helpers. Use these at the top of every protected
 * page, route handler and server action. They are the security boundary;
 * `proxy.ts` is not.
 */

export type AuthContext = {
  userId: string;
  orgId: string | null;
};

/** For pages and layouts: redirects signed-out users to sign-in. */
export async function requireUser(): Promise<AuthContext> {
  const { userId, orgId, redirectToSignIn } = await auth();
  if (!userId) {
    return redirectToSignIn();
  }
  return { userId, orgId: orgId ?? null };
}

/** Thrown by `requireApiUser` so route handlers can map it to a 401. */
export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor() {
    super("Unauthorized");
    this.name = "UnauthorizedError";
  }
}

/**
 * True when the current request was sent by a browser from another origin.
 * Same-site neighbours (game previews, other apps on the parent domain) get
 * the session cookie on their requests, so cookie auth alone isn't enough.
 */
export async function crossOriginRequest(): Promise<boolean> {
  let incoming: Headers;
  try {
    incoming = await headers();
  } catch {
    // Outside a request (worker, scripts): there is no browser and no cookie to abuse.
    return false;
  }
  return isCrossOriginRequest(incoming, process.env.NEXT_PUBLIC_APP_URL);
}

/**
 * For route handlers and server actions: throws instead of redirecting.
 * Requests from other origins are treated as signed out (CSRF).
 */
export async function requireApiUser(): Promise<AuthContext> {
  if (await crossOriginRequest()) throw new UnauthorizedError();
  const { userId, orgId } = await auth();
  if (!userId) {
    throw new UnauthorizedError();
  }
  return { userId, orgId: orgId ?? null };
}
