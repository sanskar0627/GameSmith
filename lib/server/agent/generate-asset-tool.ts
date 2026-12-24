import "server-only";

import { tool } from "ai";
import { z } from "zod";

import { formatUsd } from "@/lib/ai/cost";
import { ASSET_KINDS, ASSET_RUN_LIMITS, ASSET_SPECS, AUDIO_SECONDS, type AssetKind } from "@/lib/assets/catalog";
import type { AssetHold } from "@/lib/server/assets/billing";
import {
  AssetError,
  assetAvailability,
  assetFacts,
  createGeneration,
  describeAssetError,
  estimateAsset,
  runGeneration,
  type PipelineDeps,
} from "@/lib/server/assets/service";
import type { AssetPart } from "@/lib/workspace/types";

/**
 * `generate_asset`: Smith asks for a unique model, texture, skybox, icon or
 * sound for the game it is building. The cost estimate shows in the chat
 * (an `asset` part) before Fal is called; the finished file lands in the
 * workspace and the tool returns its path and how to load it.
 *
 * Per-run caps keep one turn from running up a bill. When generation is not
 * available (no Fal key, no Blender worker for 3D), the tool says so and
 * Smith uses the bundled asset library or procedural art instead. Problems
 * are returned as results, not thrown, so they don't count as tool failures.
 */

export type AssetToolDeps = {
  ownerId: string;
  gameId: string;
  runId: string;
  /** The plan's art direction, appended to every prompt so assets match. */
  artDirection: () => string;
  signal?: AbortSignal;
  /** Adds a part to the assistant message; returns its index. */
  pushPart: (part: AssetPart) => number;
  setPart: (index: number, part: AssetPart) => void;
  /** Sparks moved from the run's hold to an asset (the run lowers its budget). */
  onHoldMoved?: (granted: number, purchased: number) => void;
  /** Tests inject transports. */
  pipeline?: Omit<PipelineDeps, "onStatus" | "onHold" | "signal">;
};

const LOADING: Record<AssetKind, (url: string) => string> = {
  model: (url) =>
    `GLB with meshopt compression and WebP textures. Load it with GLTFLoader and MeshoptDecoder (both ship with three, no network): ` +
    `import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"; import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js"; ` +
    `const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder); const gltf = await loader.loadAsync("${url}"). ` +
    `It is centered, grounded at y = 0 and scaled to the requested height; check which way it faces and rotate it if needed. Use the .lodN.glb files with THREE.LOD for distant copies.`,
  texture: (url) => `WebP image. new THREE.TextureLoader().load("${url}"), set colorSpace = THREE.SRGBColorSpace and wrapS = wrapT = THREE.RepeatWrapping to tile it.`,
  skybox: (url) =>
    `Equirectangular WebP. const t = new THREE.TextureLoader().load("${url}"); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace; scene.background = t; (scene.environment = t for reflections).`,
  icon: (url) => `512 px WebP. Use it in HTML UI (<img src="${url}">) or as a sprite texture.`,
  sfx: (url) => `MP3. Play it through the kit's audio module or an HTMLAudioElement / AudioContext buffer loaded from "${url}".`,
  music: (url) => `MP3 loop. Play it looped at low volume after the first player input (browsers block autoplay): "${url}".`,
};

export function generateAssetTool(deps: AssetToolDeps) {
  let made = 0;
  let models = 0;
  let spent = 0;

  return tool({
    description:
      "Generate ONE unique asset for this game with AI and save it into the project: kind model (3D object or character, textured, " +
      "optimized GLB), texture (seamless tileable surface), skybox (360 panorama), icon (square UI or store icon), sfx (short sound), " +
      "music (instrumental loop). Costs real money: use it for the few hero assets that make the game distinctive (player character, " +
      "signature obstacle, sky, key sounds), and the bundled asset library or procedural art for everything else. Describe the subject " +
      "concretely (shape, colors, materials, mood); the plan's art direction is added for you. Returns the file path and how to load it.",
    inputSchema: z.object({
      kind: z.enum(ASSET_KINDS),
      prompt: z.string().min(3).max(600).describe("What to make, concretely: subject, shape, colors, materials, mood."),
      name: z.string().min(1).max(40).optional().describe("Short name, used for the file name (e.g. 'runner hero')."),
      style: z.string().max(200).optional().describe("Extra style hints beyond the plan's art direction."),
      seconds: z.number().min(0.5).max(60).optional().describe(`Audio length. sfx ${AUDIO_SECONDS.sfx.min} to ${AUDIO_SECONDS.sfx.max} s, music ${AUDIO_SECONDS.music.min} to ${AUDIO_SECONDS.music.max} s.`),
      height: z.number().min(0.05).max(50).optional().describe("Model height in meters (three.js units). Default 1."),
      triangles: z.number().int().min(500).max(50_000).optional().describe("Model triangle budget. Default 12000; props 2000 to 6000."),
    }),
    execute: async (input, options) => {
      const kind = input.kind;
      const availability = await assetAvailability(deps.ownerId);
      const access = availability.kinds[kind];
      if (!access.available) {
        return {
          ok: false as const,
          unavailable: true,
          message: `${ASSET_SPECS[kind].label} generation is not available here (${access.reason}). Use the bundled asset library or procedural art from the kit instead. Do not call generate_asset for this kind again in this turn.`,
        };
      }

      const estimate = estimateAsset(kind, input.seconds);
      if (made >= ASSET_RUN_LIMITS.maxAssets) {
        return { ok: false as const, limit: true, message: `This turn already made ${made} assets, the most one turn may. Use the asset library or procedural art for the rest.` };
      }
      if (kind === "model" && models >= ASSET_RUN_LIMITS.maxModels) {
        return { ok: false as const, limit: true, message: `This turn already made ${models} 3D models, the most one turn may. Reuse them or use the asset library.` };
      }
      if (spent + estimate.costMicroUsd > ASSET_RUN_LIMITS.maxCostMicroUsd) {
        return {
          ok: false as const,
          limit: true,
          message: `That would take this turn's asset spend past ${formatUsd(ASSET_RUN_LIMITS.maxCostMicroUsd)}. Use the asset library or procedural art for the rest.`,
        };
      }

      const paidWith = availability.mode === "byok" ? "byok" : "credits";
      const part: AssetPart = {
        type: "asset",
        id: options.toolCallId,
        kind,
        name: input.name ?? input.prompt.slice(0, 40),
        prompt: input.prompt,
        state: "running",
        step: "queued",
        estimate: { costMicroUsd: estimate.costMicroUsd, sparks: paidWith === "credits" ? estimate.sparks : 0, paidWith },
      };
      const index = deps.pushPart(part);
      let current = part;
      const set = (next: Partial<AssetPart>) => {
        current = { ...current, ...next };
        deps.setPart(index, current);
      };

      let asset;
      try {
        asset = await createGeneration({
          ownerId: deps.ownerId,
          gameId: deps.gameId,
          runId: deps.runId,
          kind,
          prompt: input.prompt,
          style: [deps.artDirection(), input.style].filter(Boolean).join(". "),
          name: input.name,
          seconds: input.seconds,
          height: input.height,
          triangles: input.triangles,
        });
      } catch (error) {
        const { message } = describeAssetError(error);
        set({ state: "error", error: message, step: undefined });
        return { ok: false as const, message: error instanceof AssetError && error.code === "prompt" ? `${message} Rephrase the prompt.` : message };
      }
      set({ assetId: asset.id, name: asset.name });
      made++;
      if (kind === "model") models++;
      spent += estimate.costMicroUsd;

      const signal = options.abortSignal && deps.signal ? AbortSignal.any([options.abortSignal, deps.signal]) : (options.abortSignal ?? deps.signal);
      const done = await runGeneration(asset.id, {
        ...deps.pipeline,
        signal,
        onHold: (hold: AssetHold) => {
          if (hold.runGranted || hold.runPurchased) deps.onHoldMoved?.(hold.runGranted, hold.runPurchased);
        },
        onStatus: (row) => {
          if (row.status === "generating" || row.status === "processing") set({ step: row.status });
        },
      });

      if (done.status !== "ready" || !done.path) {
        // Unbilled failures don't count against the turn's spend.
        if (done.costMicroUsd === 0) spent -= estimate.costMicroUsd;
        set({ state: "error", step: undefined, error: done.error ?? "The asset failed.", charged: done.sparksCharged });
        return {
          ok: false as const,
          message: `${done.error ?? "The asset failed."} Use the asset library or procedural art instead, or try once more with a different prompt.`,
        };
      }
      const facts = assetFacts(done);
      set({ state: "done", step: undefined, path: done.path, facts, charged: done.sparksCharged });
      const url = done.path.replace(/^public\//, "/");
      const meta = done.meta as { rigged?: boolean; rigNote?: string; animations?: string[]; dimensions?: number[] };
      return {
        ok: true as const,
        kind,
        path: done.path,
        url,
        lods: done.extraPaths.map((p) => p.replace(/^public\//, "/")),
        facts,
        ...(kind === "model"
          ? { rigged: meta.rigged ?? false, animations: meta.animations ?? [], rigNote: meta.rigNote, size: meta.dimensions }
          : {}),
        howToUse: LOADING[kind](url),
      };
    },
  });
}
