import { connection } from "next/server";

export async function GET() {
  await connection();
  return Response.json({ status: "ok", uptimeS: Math.round(process.uptime()) }, { headers: { "Cache-Control": "no-store" } });
}
