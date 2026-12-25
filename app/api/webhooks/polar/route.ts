import { webhooks } from "@polar-sh/sdk/2026-10";

import { serverEnv } from "@/lib/env";
import { reportError } from "@/lib/observability/report";
import { handlePolarEvent } from "@/lib/server/webhooks/polar";

export async function POST(request: Request) {
  const secret = serverEnv().POLAR_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[polar-webhook] POLAR_WEBHOOK_SECRET is not set");
    return Response.json({ error: "Webhook not configured" }, { status: 503 });
  }

  const body = await request.text();
  const headers = {
    "webhook-id": request.headers.get("webhook-id") ?? "",
    "webhook-timestamp": request.headers.get("webhook-timestamp") ?? "",
    "webhook-signature": request.headers.get("webhook-signature") ?? "",
  };

  let event: { type: string; data: unknown };
  try {
    event = await webhooks.validateEvent(body, headers, secret);
  } catch (error) {
    if (error instanceof webhooks.PolarWebhookVerificationError) {
      return Response.json({ error: "Invalid signature" }, { status: 403 });
    }
    if (error instanceof webhooks.PolarWebhookUnknownTypeError) {
      return Response.json({ ok: true, result: "ignored" }, { status: 202 });
    }
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }

  try {
    const result = await handlePolarEvent(headers["webhook-id"], event);
    return Response.json({ ok: true, result }, { status: 202 });
  } catch (error) {
    console.error("[polar-webhook] failed to process", event.type, headers["webhook-id"], error);
    await reportError(error, { source: "webhook", tags: { provider: "polar", eventType: event.type, deliveryId: headers["webhook-id"] } });
    return Response.json({ error: "Processing failed" }, { status: 500 });
  }
}
