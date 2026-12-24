import { describe, expect, it } from "vitest";

import { classifyFalFailure, falDownload, FalError, falRun, isFalMediaUrl } from "@/lib/server/assets/fal";

/**
 * Contract tests for the Fal queue client against a scripted fake of
 * queue.fal.run (no network, no money): request shapes, auth only to the
 * queue host, polling, retries, error mapping, cancel on timeout, and
 * download limits.
 */

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };

const QUEUE = "https://queue.fal.run";
const noSleep = async () => {};

function fakeQueue(script: {
  submit?: (call: Call, n: number) => Response;
  statuses?: unknown[];
  result?: unknown;
  resultStatus?: number;
}) {
  const calls: Call[] = [];
  let submits = 0;
  let polls = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const call: Call = { method: init?.method ?? "GET", url, headers, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    if (call.method === "POST") {
      submits++;
      if (script.submit) return script.submit(call, submits);
      return Response.json({
        request_id: "req-1",
        status_url: `${QUEUE}/tripo3d/h3.1/requests/req-1/status`,
        response_url: `${QUEUE}/tripo3d/h3.1/requests/req-1`,
        cancel_url: `${QUEUE}/tripo3d/h3.1/requests/req-1/cancel`,
        queue_position: 0,
      });
    }
    if (call.method === "PUT") return Response.json({ status: "CANCELLATION_REQUESTED" }, { status: 202 });
    if (url.endsWith("/status")) {
      const list = script.statuses ?? [{ status: "COMPLETED" }];
      const next = list[Math.min(polls, list.length - 1)];
      polls++;
      return next instanceof Response ? next : Response.json(next);
    }
    return Response.json(script.result ?? { model_mesh: { url: "https://v3.fal.media/files/x/model.glb" } }, { status: script.resultStatus ?? 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("falRun", () => {
  it("submits to the queue, polls until done and returns the output", async () => {
    const q = fakeQueue({ statuses: [{ status: "IN_QUEUE", queue_position: 2 }, { status: "IN_PROGRESS" }, { status: "COMPLETED" }] });
    const { requestId, output } = await falRun<{ model_mesh: { url: string } }>("tripo3d/h3.1/text-to-3d", { prompt: "a fox" }, {
      key: "fal-key-123",
      deps: { fetch: q.fetchImpl, sleep: noSleep },
    });
    expect(requestId).toBe("req-1");
    expect(output.model_mesh.url).toContain("model.glb");
    const [submit, ...rest] = q.calls;
    expect(submit).toMatchObject({ method: "POST", url: `${QUEUE}/tripo3d/h3.1/text-to-3d`, body: { prompt: "a fox" } });
    expect(submit!.headers.authorization).toBe("Key fal-key-123");
    expect(rest.filter((c) => c.url.endsWith("/status"))).toHaveLength(3);
    expect(rest.at(-1)!.url).toBe(`${QUEUE}/tripo3d/h3.1/requests/req-1`);
    // The key only ever goes to the queue host.
    expect(q.calls.every((c) => c.url.startsWith(QUEUE))).toBe(true);
  });

  it("retries a submit Fal refused with 429 or 503, then gives up with a code", async () => {
    let n = 0;
    const q = fakeQueue({
      submit: () => (++n < 3 ? Response.json({ detail: "busy" }, { status: n === 1 ? 429 : 503 }) : Response.json({ request_id: "r", status_url: `${QUEUE}/a/b/requests/r/status`, response_url: `${QUEUE}/a/b/requests/r` })),
      result: { images: [{ url: "https://v3.fal.media/i.png" }] },
    });
    await falRun("fal-ai/flux-2", { prompt: "x" }, { key: "k", deps: { fetch: q.fetchImpl, sleep: noSleep } });
    expect(q.calls.filter((c) => c.method === "POST")).toHaveLength(3);

    const always = fakeQueue({ submit: () => Response.json({ detail: "rate" }, { status: 429 }) });
    await expect(falRun("fal-ai/flux-2", {}, { key: "k", deps: { fetch: always.fetchImpl, sleep: noSleep } })).rejects.toMatchObject({ code: "rate-limited" });
    expect(always.calls.filter((c) => c.method === "POST")).toHaveLength(4);
  });

  it("never re-submits after a network error (it may have been queued)", async () => {
    let posts = 0;
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts++;
        throw new TypeError("fetch failed");
      }
      return Response.json({});
    }) as typeof fetch;
    await expect(falRun("fal-ai/flux-2", {}, { key: "k", deps: { fetch: fetchImpl, sleep: noSleep } })).rejects.toMatchObject({ code: "unavailable" });
    expect(posts).toBe(1);
  });

  it("maps Fal errors to codes the app can explain", async () => {
    expect(classifyFalFailure(401, { detail: "Invalid key" }).code).toBe("invalid-key");
    expect(classifyFalFailure(403, { detail: "User is locked. Reason: Exhausted balance." }).code).toBe("no-credit");
    expect(classifyFalFailure(422, { detail: [{ msg: "Content policy violation", type: "content_policy_violation" }] }).code).toBe("safety");
    expect(classifyFalFailure(422, { detail: [{ msg: "prompt too long", type: "value_error" }] }).code).toBe("bad-input");
    expect(classifyFalFailure(500, {}).code).toBe("unavailable");

    const denied = fakeQueue({ submit: () => Response.json({ detail: "Unauthorized" }, { status: 401 }) });
    await expect(falRun("fal-ai/flux-2", {}, { key: "bad", deps: { fetch: denied.fetchImpl, sleep: noSleep } })).rejects.toMatchObject({ code: "invalid-key" });
    expect(denied.calls).toHaveLength(1);
  });

  it("reports a request that completed with an error, and safety refusals", async () => {
    const failed = fakeQueue({ statuses: [{ status: "COMPLETED", error: "CUDA out of memory", error_type: "runner_error" }] });
    await expect(falRun("a/b", {}, { key: "k", deps: { fetch: failed.fetchImpl, sleep: noSleep } })).rejects.toMatchObject({ code: "failed" });
    const unsafe = fakeQueue({ statuses: [{ status: "COMPLETED", error: "Image flagged by the safety checker", error_type: "content_policy_violation" }] });
    await expect(falRun("a/b", {}, { key: "k", deps: { fetch: unsafe.fetchImpl, sleep: noSleep } })).rejects.toMatchObject({ code: "safety" });
  });

  it("refuses queue URLs on another host, so the key can't leak", async () => {
    const evil = fakeQueue({
      submit: () => Response.json({ request_id: "r", status_url: "https://evil.example/status", response_url: `${QUEUE}/a/b/requests/r` }),
    });
    await expect(falRun("a/b", {}, { key: "k", deps: { fetch: evil.fetchImpl, sleep: noSleep } })).rejects.toMatchObject({ code: "bad-output" });
    expect(evil.calls.some((c) => c.url.includes("evil.example"))).toBe(false);
  });

  it("times out, and cancels the request at Fal so it isn't billed", async () => {
    const q = fakeQueue({ statuses: [{ status: "IN_QUEUE" }] });
    const error = await falRun("a/b", {}, { key: "k", timeoutMs: 50, deps: { fetch: q.fetchImpl, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))), pollMs: 10 } }).catch((e) => e);
    expect(error).toBeInstanceOf(FalError);
    expect(error.code).toBe("timeout");
    expect(q.calls.some((c) => c.method === "PUT" && c.url.endsWith("/cancel"))).toBe(true);
  });

  it("rejects malformed endpoints before any request", async () => {
    const q = fakeQueue({});
    await expect(falRun("../../etc", {}, { key: "k", deps: { fetch: q.fetchImpl } })).rejects.toMatchObject({ code: "bad-input" });
    await expect(falRun("a/b", {}, { key: "", deps: { fetch: q.fetchImpl } })).rejects.toMatchObject({ code: "invalid-key" });
    expect(q.calls).toHaveLength(0);
  });
});

describe("falDownload", () => {
  const bytes = (n: number) => new Uint8Array(n).fill(7);

  it("only downloads from Fal's media hosts, over https, without credentials", async () => {
    expect(isFalMediaUrl("https://v3.fal.media/files/a.glb")).toBe(true);
    expect(isFalMediaUrl("https://fal.media/files/a.glb")).toBe(true);
    expect(isFalMediaUrl("http://v3.fal.media/a.glb")).toBe(false);
    expect(isFalMediaUrl("https://169.254.169.254/latest")).toBe(false);
    expect(isFalMediaUrl("https://fal.media.evil.com/a")).toBe(false);
    expect(isFalMediaUrl("https://user:pw@v3.fal.media/a")).toBe(false);
    let called = false;
    const f = (async () => {
      called = true;
      return new Response(bytes(10));
    }) as unknown as typeof fetch;
    await expect(falDownload("https://localhost/x", { maxBytes: 100, deps: { fetch: f } })).rejects.toMatchObject({ code: "bad-output" });
    expect(called).toBe(false);
  });

  it("returns the bytes and type, and stops at the size cap", async () => {
    const ok = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.headers).toBeUndefined();
      return new Response(bytes(64), { headers: { "content-type": "model/gltf-binary; charset=x" } });
    }) as typeof fetch;
    const got = await falDownload("https://v3.fal.media/a.glb", { maxBytes: 100, deps: { fetch: ok } });
    expect(got.bytes.byteLength).toBe(64);
    expect(got.contentType).toBe("model/gltf-binary");

    // No content-length header: the stream is counted as it arrives.
    const big = (async () => new Response(new ReadableStream({ start(c) { for (let i = 0; i < 5; i++) c.enqueue(bytes(40)); c.close(); } }))) as unknown as typeof fetch;
    await expect(falDownload("https://v3.fal.media/a.glb", { maxBytes: 100, deps: { fetch: big } })).rejects.toMatchObject({ code: "too-large" });
    const declared = (async () => new Response(bytes(10), { headers: { "content-length": "999999" } })) as unknown as typeof fetch;
    await expect(falDownload("https://v3.fal.media/a.glb", { maxBytes: 100, deps: { fetch: declared } })).rejects.toMatchObject({ code: "too-large" });
  });
});
