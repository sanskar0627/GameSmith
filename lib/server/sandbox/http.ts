import "server-only";

import { UnauthorizedError } from "@/lib/auth";
import { GameNotFoundError } from "@/lib/server/games/access";
import { GameBusyError } from "@/lib/server/games/lock";
import { PublishError } from "@/lib/server/games/publish";
import { VersionError } from "@/lib/server/games/versions";

import { databaseProblem } from "@/lib/db/errors";
import { outageMessage } from "@/lib/system/outage";

import { ArchiveError } from "./archive";
import { SandboxError } from "./client";
import { SandboxNotConfiguredError } from "./service";

export function sandboxErrorResponse(error: unknown): Response {
  if (error instanceof UnauthorizedError) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (error instanceof GameNotFoundError) return Response.json({ error: "Not found" }, { status: 404 });
  if (error instanceof SandboxNotConfiguredError) {
    const hint = process.env.NODE_ENV === "production" ? "" : " Set SANDBOX_MANAGER_URL and SANDBOX_MANAGER_TOKEN in .env.local, then run `npm run services`.";
    return Response.json({ error: `${error.message}${hint}`, code: "sandbox-unconfigured" }, { status: 503 });
  }
  if (error instanceof GameBusyError) return Response.json({ error: error.message, code: error.code }, { status: 409 });
  if (error instanceof VersionError || error instanceof PublishError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof SandboxError && error.reason === "unreachable") {
    console.error("[sandbox] manager unreachable");
    return Response.json({ error: outageMessage("sandbox"), code: "sandbox-offline" }, { status: 503 });
  }
  if (error instanceof SandboxError) {
    const serverSide = error.status >= 500 || error.status === 401 || error.status === 403;
    if (serverSide) {
      console.error("[sandbox]", error.status, error.message);
      const status = error.status === 503 ? 503 : 502;
      return Response.json({ error: "The sandbox had a problem. Try again." }, { status });
    }
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof ArchiveError) {
    console.error("[sandbox] archive", error.message);
    return Response.json({ error: error.message }, { status: 422 });
  }
  const database = databaseProblem(error);
  if (database) {
    console.error(`[sandbox] database unavailable: ${database.hint} (${database.code})`);
    return Response.json({ error: outageMessage("database"), code: "database-offline" }, { status: 503 });
  }
  console.error("[sandbox] unexpected error", error);
  return Response.json({ error: "Something went wrong." }, { status: 500 });
}

export const noStore = { "cache-control": "no-store" };
