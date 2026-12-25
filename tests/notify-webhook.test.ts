import { createHmac, randomBytes } from "node:crypto";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const notify = vi.hoisted(() => ({ notifyClerkSignup: vi.fn(async () => "sent") }));
vi.mock("@/lib/server/notify/clerk-signup", () => notify);

import { POST } from "@/app/api/webhooks/clerk/route";

const SECRET = `whsec_${randomBytes(24).toString("base64")}`;

function signedRequest(event: object, id = `msg_${randomBytes(8).toString("hex")}`) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const body = JSON.stringify(event);
  const key = Buffer.from(SECRET.replace(/^whsec_/, ""), "base64");
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return new NextRequest("http://localhost/api/webhooks/clerk", {
    method: "POST",
    headers: { "content-type": "application/json", "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` },
    body,
  });
}

const user = {
  id: "user_notify",
  first_name: "Nova",
  last_name: null,
  username: null,
  image_url: "",
  primary_email_address_id: "idn_1",
  email_addresses: [{ id: "idn_1", email_address: "nova@example.com" }],
};

describe("Clerk webhook new-user notice", () => {
  beforeEach(() => {
    process.env.CLERK_WEBHOOK_SIGNING_SECRET = SECRET;
    notify.notifyClerkSignup.mockClear();
  });
  afterEach(() => {
    delete process.env.CLERK_WEBHOOK_SIGNING_SECRET;
  });

  it("schedules one notice for a processed user.created", async () => {
    const first = await POST(signedRequest({ type: "user.created", object: "event", data: user }, "msg_once"));
    expect(await first.json()).toMatchObject({ result: "processed" });
    await vi.waitFor(() => expect(notify.notifyClerkSignup).toHaveBeenCalledTimes(1));
    expect(notify.notifyClerkSignup).toHaveBeenCalledWith(expect.objectContaining({ id: "user_notify" }));

    const again = await POST(signedRequest({ type: "user.created", object: "event", data: user }, "msg_once"));
    expect(await again.json()).toMatchObject({ result: "duplicate" });
    expect(notify.notifyClerkSignup).toHaveBeenCalledTimes(1);
  });

  it("does not notify for updates, deletes or ignored events", async () => {
    await POST(signedRequest({ type: "user.updated", object: "event", data: user }));
    await POST(signedRequest({ type: "user.deleted", object: "event", data: { id: "user_notify", deleted: true } }));
    await POST(signedRequest({ type: "session.created", object: "event", data: { id: "sess_1" } }));
    expect(notify.notifyClerkSignup).not.toHaveBeenCalled();
  });

  it("keeps the response fast when the notice fails", async () => {
    notify.notifyClerkSignup.mockRejectedValueOnce(new Error("mail down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(signedRequest({ type: "user.created", object: "event", data: { ...user, id: "user_fail" } }));
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    error.mockRestore();
  });
});
