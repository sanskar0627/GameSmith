import { connection } from "next/server";

import { cachedReadiness } from "@/lib/server/health";

export async function GET() {
  await connection();
  const readiness = await cachedReadiness();
  return Response.json(readiness, {
    status: readiness.status === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
