import { z } from "zod";

import { requireApiUser } from "@/lib/auth";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";
import { locateObject } from "@/lib/server/tweaks/service";

type Ctx = { params: Promise<{ gameId: string }> };

const query = z.object({
  name: z.string().min(1).max(120),
  file: z.string().max(200).regex(/^src\/[\w./-]+\.ts$/).optional(),
});

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    const url = new URL(request.url);
    const parsed = query.safeParse({ name: url.searchParams.get("name") ?? "", file: url.searchParams.get("file") ?? undefined });
    if (!parsed.success) return Response.json({ error: "Send ?name=" }, { status: 400 });
    const location = await locateObject(userId, (await params).gameId, parsed.data.name, parsed.data.file);
    return Response.json({ location }, { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
