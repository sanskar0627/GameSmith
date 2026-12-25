import { z } from "zod";

import { requireApiUser, UnauthorizedError } from "@/lib/auth";
import { reportError } from "@/lib/observability/report";
import { RateLimiter } from "@/lib/server/rate-limit";

const MAX_BODY_BYTES = 8_000;
const reports = new RateLimiter({ name: "client-errors", limit: 20, windowMs: 60_000 });

const clientError = z.object({
  boundary: z.enum(["root", "app", "global"]),
  digest: z.string().max(80).optional(),
  name: z.string().max(80).optional(),
  message: z.string().max(500).optional(),
  stack: z.string().max(4000).optional(),
  path: z.string().max(300).startsWith("/").optional(),
});

const noContent = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: Request) {
  let userId: string;
  try {
    ({ userId } = await requireApiUser());
  } catch (error) {
    if (error instanceof UnauthorizedError) return noContent(401);
    throw error;
  }
  if (!(await reports.take(userId))) return noContent(429);
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return noContent(413);
  let parsed: z.infer<typeof clientError>;
  try {
    parsed = clientError.parse(JSON.parse(raw));
  } catch {
    return noContent(400);
  }
  if (parsed.digest && !parsed.message) return noContent(204);
  const error = new Error(parsed.message || "Client error");
  error.name = parsed.name || "ClientError";
  error.stack = parsed.stack;
  await reportError(error, { source: "browser", path: parsed.path?.split("?")[0], tags: { boundary: parsed.boundary } });
  return noContent(204);
}
