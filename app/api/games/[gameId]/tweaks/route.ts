import { z } from "zod";

import { requireApiUser } from "@/lib/auth";
import { RateLimiter, tooManyRequests } from "@/lib/server/rate-limit";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";
import { loadTweaks, saveTweaks } from "@/lib/server/tweaks/service";
import { TunableError } from "@/lib/server/tweaks/tunables";

type Ctx = { params: Promise<{ gameId: string }> };

const saves = new RateLimiter({ name: "tweak-save", limit: 30, windowMs: 10 * 60_000 });

const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const segment = z.string().regex(/^[A-Za-z0-9_$]{1,64}$/);
const value = z.union([
  z.number().finite(),
  z.boolean(),
  z.string().max(200),
  z.array(hex).min(1).max(12),
]);
const vector = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const objectName = z.string().min(1).max(120).regex(/^[^\u0000-\u001f]+$/);

const body = z.object({
  edits: z
    .array(z.object({ file: z.string().max(200), path: z.array(segment).min(2).max(12), value }))
    .max(200)
    .default([]),
  objects: z
    .record(
      objectName,
      z
        .object({
          scale: z.number().min(0.05).max(20).optional(),
          color: hex.optional(),
          hidden: z.boolean().optional(),
          copies: z.array(vector).max(20).optional(),
        })
        .strict(),
    )
    .refine((o) => Object.keys(o).length <= 50, "Too many objects")
    .default({}),
  label: z.string().max(200).optional(),
});

function errorResponse(error: unknown) {
  if (error instanceof TunableError) return Response.json({ error: error.message }, { status: error.status, headers: noStore });
  return sandboxErrorResponse(error);
}

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    return Response.json(await loadTweaks(userId, (await params).gameId), { headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > 64_000) return Response.json({ error: "Too many changes at once." }, { status: 413 });
    const limit = await saves.check(userId);
    if (!limit.ok) return tooManyRequests(limit, "Too many saves in a short time. Give it a minute.");
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "Those changes don't look right. Reload and try again." }, { status: 400 });
    const version = await saveTweaks(userId, (await params).gameId, parsed.data);
    return Response.json({ version }, { status: 201, headers: noStore });
  } catch (error) {
    return errorResponse(error);
  }
}
