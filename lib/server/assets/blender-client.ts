import "server-only";

import { serverEnv } from "@/lib/env";

/**
 * Talks to the Blender worker (builders/blender/server.mjs) over its internal
 * network: bearer token, one job at a time (409 while busy), JSON result.
 */

export class BlenderUnavailableError extends Error {
  constructor(message = "3D model processing isn't set up on this server.") {
    super(message);
    this.name = "BlenderUnavailableError";
  }
}

export class BlenderJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlenderJobError";
  }
}

export type ModelInputFormat = "glb" | "gltf" | "obj" | "fbx";

export type BlenderOptions = {
  /** Height of the finished model in meters (three.js units). */
  targetHeight: number;
  /** Triangle budget of the main (LOD0) mesh. */
  triangleBudget: number;
  /** LOD ratios of LOD0's triangles, e.g. [0.5, 0.2]. */
  lods: number[];
  /** Longest side of every texture after baking. */
  textureSize: number;
  /** Retarget the animation library onto a rigged humanoid when the skeleton matches. */
  animations: boolean;
  /** Render a 256 px preview. */
  thumbnail: boolean;
};

export const DEFAULT_BLENDER_OPTIONS: BlenderOptions = {
  targetHeight: 1,
  triangleBudget: 12_000,
  lods: [0.5, 0.2],
  textureSize: 1024,
  animations: true,
  thumbnail: true,
};

export type BlenderLod = { ratio: number; triangles: number; bytes: number; glb: Uint8Array };

export type BlenderReport = {
  inputBytes: number;
  outputBytes: number;
  inputTriangles: number;
  outputTriangles: number;
  meshes: number;
  materials: number;
  textures: { name: string; width: number; height: number }[];
  dimensions: [number, number, number];
  rigged: boolean;
  /** Why rigging was skipped, when it was. */
  rigNote?: string;
  animations: string[];
  /** What gltf-transform did (draco/meshopt, texture format). */
  compression: string;
  seconds: number;
  warnings: string[];
};

export type BlenderResult = { glb: Uint8Array; lods: BlenderLod[]; thumbnail: Uint8Array | null; report: BlenderReport };

export type BlenderDeps = { fetch?: typeof fetch; url?: string; token?: string; sleep?: (ms: number) => Promise<void> };

function settings(deps: BlenderDeps) {
  const env = serverEnv();
  const url = deps.url ?? env.BLENDER_WORKER_URL;
  const token = deps.token ?? env.BLENDER_WORKER_TOKEN;
  if (!url || !token) throw new BlenderUnavailableError();
  return { url: url.replace(/\/$/, ""), token, fetch: deps.fetch ?? fetch, sleep: deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms))) };
}

export function blenderConfigured(): boolean {
  const env = serverEnv();
  return Boolean(env.BLENDER_WORKER_URL && env.BLENDER_WORKER_TOKEN);
}

const b64 = (value: unknown) => (typeof value === "string" && value ? new Uint8Array(Buffer.from(value, "base64")) : null);

/** Encodes options for the `x-gs-options` header (base64url JSON, no spaces to escape). */
export function encodeOptions(options: BlenderOptions): string {
  return Buffer.from(JSON.stringify(options)).toString("base64url");
}

/**
 * Sends one model to the worker and waits for the result. Retries while the
 * worker is busy (another process's job), up to `busyWaitMs`.
 */
export async function blenderProcess(
  model: Uint8Array,
  format: ModelInputFormat,
  options: BlenderOptions,
  deps: BlenderDeps & { timeoutMs?: number; busyWaitMs?: number } = {},
): Promise<BlenderResult> {
  const s = settings(deps);
  const deadline = Date.now() + (deps.busyWaitMs ?? 5 * 60_000);
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await s.fetch(`${s.url}/process`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${s.token}`,
          "content-type": "application/octet-stream",
          "x-gs-input": format,
          "x-gs-options": encodeOptions(options),
        },
        body: model as BodyInit,
        signal: AbortSignal.timeout(deps.timeoutMs ?? 6 * 60_000),
      });
    } catch {
      throw new BlenderUnavailableError("The 3D model worker is unreachable.");
    }
    if (res.status === 409 && Date.now() < deadline) {
      await s.sleep(Math.min(10_000, 1_000 * 2 ** Math.min(attempt, 3)));
      continue;
    }
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      glb?: string;
      lods?: { ratio: number; triangles: number; bytes: number; glb: string }[];
      thumbnail?: string | null;
      report?: BlenderReport;
    } | null;
    if (res.status === 409) throw new BlenderJobError("The 3D model worker is busy. Try again in a few minutes.");
    if (!res.ok || !body?.ok) throw new BlenderJobError(body?.error ? String(body.error).slice(0, 300) : `The 3D model worker failed (${res.status}).`);
    const glb = b64(body.glb);
    if (!glb || !body.report) throw new BlenderJobError("The 3D model worker returned no model.");
    return {
      glb,
      lods: (body.lods ?? []).flatMap((l) => {
        const data = b64(l.glb);
        return data ? [{ ratio: l.ratio, triangles: l.triangles, bytes: data.byteLength, glb: data }] : [];
      }),
      thumbnail: b64(body.thumbnail),
      report: body.report,
    };
  }
}
