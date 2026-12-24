import { auth } from "@clerk/nextjs/server";
import { headers } from "next/headers";

import { isCrossOriginRequest } from "@/lib/server/csrf";

export type AuthContext = {
  userId: string;
  orgId: string | null;
};

export async function requireUser(): Promise<AuthContext> {
  const { userId, orgId, redirectToSignIn } = await auth();
  if (!userId) {
    return redirectToSignIn();
  }
  return { userId, orgId: orgId ?? null };
}

export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor() {
    super("Unauthorized");
    this.name = "UnauthorizedError";
  }
}

export async function crossOriginRequest(): Promise<boolean> {
  let incoming: Headers;
  try {
    incoming = await headers();
  } catch {
    return false;
  }
  return isCrossOriginRequest(incoming, process.env.NEXT_PUBLIC_APP_URL);
}

export async function requireApiUser(): Promise<AuthContext> {
  if (await crossOriginRequest()) throw new UnauthorizedError();
  const { userId, orgId } = await auth();
  if (!userId) {
    throw new UnauthorizedError();
  }
  return { userId, orgId: orgId ?? null };
}
