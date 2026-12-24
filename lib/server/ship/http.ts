import "server-only";

import { auth } from "@clerk/nextjs/server";

import { crossOriginRequest } from "@/lib/auth";
import { GameNotFoundError } from "@/lib/server/games/access";

import { BuilderUnavailableError } from "./builder-client";
import { ShipError } from "./projects";

/**
 * Ship routes answer 404 to anyone who isn't the owner, signed out
 * included, so neither the game nor its app can be probed.
 */
export class NotFound extends Error {}

export async function ownerId(): Promise<string> {
  // Requests from other origins (same-site game previews included) count as signed out.
  if (await crossOriginRequest()) throw new NotFound();
  const { userId } = await auth();
  if (!userId) throw new NotFound();
  return userId;
}

export const privateHeaders = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

export function notFound() {
  return Response.json({ error: "Not found" }, { status: 404, headers: privateHeaders });
}

export function shipErrorResponse(error: unknown): Response {
  if (error instanceof NotFound || error instanceof GameNotFoundError) return notFound();
  if (error instanceof ShipError) {
    if (error.status === 404) return notFound();
    return Response.json({ error: error.message }, { status: error.status, headers: privateHeaders });
  }
  if (error instanceof BuilderUnavailableError) return Response.json({ error: error.message }, { status: 503, headers: privateHeaders });
  console.error("[ship] unexpected error", error);
  return Response.json({ error: "Something went wrong." }, { status: 500, headers: privateHeaders });
}

export function download(data: Uint8Array, filename: string, type: string): Response {
  return new Response(new Uint8Array(data), {
    headers: {
      ...privateHeaders,
      "content-type": type,
      "content-disposition": `attachment; filename="${filename.replace(/[^\w.-]/g, "_")}"`,
      "content-length": String(data.byteLength),
    },
  });
}
