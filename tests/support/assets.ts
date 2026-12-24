import sharp from "sharp";

import type { SandboxClient } from "@/lib/server/sandbox/client";

/**
 * Fakes for the asset pipeline: Fal's queue and media hosts, the sandbox
 * manager's file API and the Blender worker. Nothing here touches the
 * network or costs money.
 */

/** A real PNG (sharp), so image processing runs for real. */
export async function pngBytes(width = 1024, height = 1024): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({ create: { width, height, channels: 3, background: { r: 180, g: 90, b: 40 } } })
      .composite([{ input: Buffer.from(`<svg width="${width}" height="${height}"><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 3}" fill="#2a6"/></svg>`) }])
      .png()
      .toBuffer(),
  );
}

/** A valid MPEG-1 Layer III stream: `frames` frames at 128 kbps / 44.1 kHz (26.1 ms each). */
export function mp3Bytes(frames = 100): Uint8Array {
  const frameLength = Math.floor((144 * 128_000) / 44_100); // 417 bytes
  const out = new Uint8Array(frames * frameLength);
  for (let i = 0; i < frames; i++) {
    const o = i * frameLength;
    out.set([0xff, 0xfb, 0x90, 0x64], o);
  }
  return out;
}

/** Smallest valid GLB header (the fake Blender worker never parses it). */
export function glbBytes(size = 2048): Uint8Array {
  const out = new Uint8Array(size);
  out.set([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]);
  new DataView(out.buffer).setUint32(8, size, true);
  return out;
}

export type FalScript = {
  /** Output JSON per endpoint prefix. */
  outputs: Record<string, unknown>;
  /** Files served from https://v3.fal.media/<name>. */
  files: Record<string, Uint8Array>;
  /** Make the request fail at submit with this status/body. */
  submitError?: { status: number; body: unknown };
  /** Make the request complete with an error. */
  completedError?: { error: string; error_type?: string };
};

export function fakeFal(script: FalScript) {
  const submitted: { endpoint: string; body: Record<string, unknown>; auth: string }[] = [];
  const downloads: string[] = [];
  let id = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "v3.fal.media") {
      downloads.push(url.pathname);
      const file = script.files[url.pathname.slice(1)];
      return file ? new Response(file as BodyInit) : new Response("missing", { status: 404 });
    }
    if (url.hostname !== "queue.fal.run") return new Response("unexpected host", { status: 500 });
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (init?.method === "POST") {
      const endpoint = url.pathname.slice(1);
      submitted.push({ endpoint, body: JSON.parse(String(init.body)), auth: headers.authorization ?? "" });
      if (script.submitError) return Response.json(script.submitError.body, { status: script.submitError.status });
      const rid = `req-${++id}`;
      const app = endpoint.split("/").slice(0, 2).join("/");
      return Response.json({
        request_id: rid,
        status_url: `https://queue.fal.run/${app}/requests/${rid}/status?e=${encodeURIComponent(endpoint)}`,
        response_url: `https://queue.fal.run/${app}/requests/${rid}?e=${encodeURIComponent(endpoint)}`,
        cancel_url: `https://queue.fal.run/${app}/requests/${rid}/cancel`,
      });
    }
    if (url.pathname.endsWith("/status")) {
      return Response.json(script.completedError ? { status: "COMPLETED", ...script.completedError } : { status: "COMPLETED" });
    }
    const endpoint = url.searchParams.get("e") ?? "";
    const key = Object.keys(script.outputs).find((k) => endpoint.startsWith(k));
    return Response.json(key ? script.outputs[key] : {});
  }) as typeof fetch;
  return { fetchImpl, submitted, downloads };
}

export function fakeSandbox() {
  const files = new Map<string, Uint8Array>();
  const calls: string[] = [];
  let running = false;
  const client = {
    status: async () => ({ running, previewPath: "/p/x/", startedAt: 1 }),
    start: async () => {
      calls.push("start");
      running = true;
      return { running: true, previewPath: "/p/x/", startedAt: 1 };
    },
    writeFile: async (_gameId: string, path: string, data: Uint8Array) => {
      calls.push(`write ${path}`);
      if (data.byteLength > 2 * 1024 * 1024) throw Object.assign(new Error("File too large"), { status: 413 });
      files.set(path, data);
    },
    deleteFile: async (_gameId: string, path: string) => {
      calls.push(`delete ${path}`);
      files.delete(path);
    },
  };
  return { client: client as unknown as SandboxClient, files, calls };
}

/** The Blender worker's /process endpoint: answers like builders/blender/server.mjs. */
export function fakeBlender(options: { busyTimes?: number; fail?: string; glbSize?: number; triangles?: [number, number] } = {}) {
  const requests: { format: string; options: Record<string, unknown>; bytes: number; auth: string }[] = [];
  let busy = options.busyTimes ?? 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (String(input).endsWith("/process")) {
      const body = init?.body as Uint8Array;
      requests.push({
        format: headers["x-gs-input"]!,
        options: JSON.parse(Buffer.from(headers["x-gs-options"]!, "base64url").toString()),
        bytes: body.byteLength,
        auth: headers.authorization ?? "",
      });
      if (busy > 0) {
        busy--;
        return Response.json({ ok: false, error: "Busy" }, { status: 409 });
      }
      if (options.fail) return Response.json({ ok: false, error: options.fail }, { status: 422 });
      const glb = Buffer.from(glbBytes(options.glbSize ?? 50_000)).toString("base64");
      const [input_, output] = options.triangles ?? [30_000, 12_000];
      return Response.json({
        ok: true,
        glb,
        lods: [
          { ratio: 0.5, triangles: output / 2, bytes: 20_000, glb: Buffer.from(glbBytes(20_000)).toString("base64") },
          { ratio: 0.2, triangles: output / 5, bytes: 9_000, glb: Buffer.from(glbBytes(9_000)).toString("base64") },
        ],
        thumbnail: Buffer.from(await pngBytes(256, 256)).toString("base64"),
        report: {
          inputBytes: body.byteLength,
          outputBytes: 50_000,
          inputTriangles: input_,
          outputTriangles: output,
          meshes: 1,
          materials: 1,
          textures: [{ name: "base", width: 1024, height: 1024 }],
          dimensions: [0.6, 1, 0.4],
          rigged: false,
          rigNote: "Not rigged",
          animations: [],
          compression: "meshopt + webp",
          seconds: 4.2,
          warnings: [],
        },
      });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { deps: { url: "http://blender.test", token: "t".repeat(32), fetch: fetchImpl, sleep: async () => {} }, requests };
}
