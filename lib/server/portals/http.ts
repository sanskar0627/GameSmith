import "server-only";

import { GameNotFoundError } from "@/lib/server/games/access";
import { NotFound, notFound, privateHeaders } from "@/lib/server/ship/http";

import { PortalError } from "./package";

export function portalErrorResponse(error: unknown): Response {
  if (error instanceof NotFound || error instanceof GameNotFoundError) return notFound();
  if (error instanceof PortalError) {
    if (error.status === 404) return notFound();
    return Response.json({ error: error.message }, { status: error.status, headers: privateHeaders });
  }
  console.error("[portals] unexpected error", error);
  return Response.json({ error: "Something went wrong." }, { status: 500, headers: privateHeaders });
}
