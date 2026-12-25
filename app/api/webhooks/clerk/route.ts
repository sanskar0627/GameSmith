import { verifyWebhook } from "@clerk/nextjs/webhooks";
import type { NextRequest } from "next/server";

import { reportError } from "@/lib/observability/report";
import { notifyClerkSignup } from "@/lib/server/notify/clerk-signup";
import { runAfterResponse } from "@/lib/server/notify/defer";
import { handleClerkEvent } from "@/lib/server/webhooks/clerk";

export async function POST(request: NextRequest) {
  if (!process.env.CLERK_WEBHOOK_SIGNING_SECRET) {
    console.error("[clerk-webhook] CLERK_WEBHOOK_SIGNING_SECRET is not set");
    return Response.json({ error: "Webhook not configured" }, { status: 503 });
  }

  const deliveryId = request.headers.get("svix-id")?.trim();

  let event;
  try {
    event = await verifyWebhook(request);
  } catch {
    return Response.json({ error: "Invalid signature" }, { status: 400 });
  }
  if (!deliveryId) {
    return Response.json({ error: "Missing delivery id" }, { status: 400 });
  }

  try {
    const result = await handleClerkEvent(deliveryId, event);
    if (result === "processed" && event.type === "user.created") {
      const data = event.data;
      runAfterResponse("new-user-webhook", () => notifyClerkSignup(data));
    }
    return Response.json({ ok: true, result });
  } catch (error) {
    console.error("[clerk-webhook] failed to process", event.type, deliveryId, error);
    await reportError(error, { source: "webhook", tags: { provider: "clerk", eventType: event.type, deliveryId } });
    return Response.json({ error: "Processing failed" }, { status: 500 });
  }
}
