import { connection } from "next/server";

/**
 * Liveness: the Node process is up and serving requests. Touches no
 * dependency, so a database outage never gets healthy containers restarted.
 * Used by the container healthcheck. Readiness is /api/health.
 */
export async function GET() {
  await connection();
  return Response.json({ status: "ok", uptimeS: Math.round(process.uptime()) }, { headers: { "Cache-Control": "no-store" } });
}
