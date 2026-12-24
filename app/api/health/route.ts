import { connection } from "next/server";

import { cachedReadiness } from "@/lib/server/health";

/**
 * Readiness, for uptime monitors, the load balancer and the deploy script:
 * Postgres, Redis and the sandbox manager, each with a timeout. 200 when
 * every configured dependency answers, 503 otherwise. Reports only ok/down
 * and timings, never error details (those go to the server log).
 *
 * Liveness (is the process up at all) is /api/health/live.
 */
export async function GET() {
  await connection();
  const readiness = await cachedReadiness();
  return Response.json(readiness, {
    status: readiness.status === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
