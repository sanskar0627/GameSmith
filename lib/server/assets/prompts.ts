import "server-only";

import { ASSET_SPECS, AUDIO_SECONDS, IMAGE_SIZES, type AssetKind } from "@/lib/assets/catalog";

import { FalError, type FalFile } from "./fal";

export const MAX_PROMPT_CHARS = 600;
export const MAX_STYLE_CHARS = 200;

const BLOCKED = [
  /\b(nude|nudity|naked|nsfw|porn\w*|hentai|sexual|sex\s*scene|erotic\w*|genitals?|nipples?|topless)\b/i,
  /\b(child|kid|minor|underage|teen|loli|shota)\b[\s\S]{0,40}\b(nude|naked|sexy|sexual|lingerie)\b/i,
  /\b(swastika|nazi\s*flag|kkk|isis\s*flag)\b/i,
  /\b(beheading|decapitat\w*|dismember\w*|gore|disembowel\w*|torture)\b/i,
];

export class PromptRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromptRejectedError";
  }
}

export function screenPrompt(raw: string, label = "description"): string {
  const text = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (text.length < 3) throw new PromptRejectedError(`The ${label} is too short.`);
  if (text.length > MAX_PROMPT_CHARS) throw new PromptRejectedError(`Keep the ${label} under ${MAX_PROMPT_CHARS} characters.`);
  if (BLOCKED.some((re) => re.test(text))) {
    throw new PromptRejectedError("GameSmith can't make that asset. Keep game art suitable for everyone.");
  }
  return text;
}

export function cleanStyle(raw: string | undefined): string {
  const text = (raw ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_STYLE_CHARS);
  if (BLOCKED.some((re) => re.test(text))) throw new PromptRejectedError("The style hints include something GameSmith can't use.");
  return text;
}

const withStyle = (style: string) => (style ? ` Art direction: ${style}.` : "");

export function falPrompt(kind: AssetKind, prompt: string, style: string): string {
  switch (kind) {
    case "model":
      return `${prompt}.${withStyle(style)} Game-ready 3D asset: one complete object, centered, clean readable silhouette, consistent scale, no ground plane, no pedestal, no text.`;
    case "texture":
      return `Seamless tileable texture of ${prompt}, viewed straight on, flat even lighting, no shadows or highlights baked in, no objects, no text, no border.${withStyle(style)}`;
    case "skybox":
      return `360 degree equirectangular panorama of ${prompt}, seamless left and right edges, horizon level at the vertical center, sky above and ground below, no people, no text, no frame.${withStyle(style)}`;
    case "icon":
      return `Square game icon of ${prompt}: one bold subject centered with generous padding, simple shapes, strong silhouette, high contrast, solid clean background, no text, no letters, no border, no watermark.${withStyle(style)}`;
    case "sfx":
      return `${prompt}. Clean isolated game sound effect, no music, no voices.`.slice(0, 450);
    case "music":
      return `${prompt}.${withStyle(style)} Instrumental video game background music that loops seamlessly, steady tempo, no vocals, no long silence at the start or end.`;
  }
}

export type GenerateOptions = {
  seconds?: number;
};

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function falInput(kind: AssetKind, prompt: string, style: string, options: GenerateOptions = {}): Record<string, unknown> {
  const text = falPrompt(kind, prompt, style);
  switch (kind) {
    case "model":
      return {
        prompt: text,
        negative_prompt: "text, watermark, base, pedestal, multiple objects, floating parts",
        texture: true,
        pbr: true,
        texture_quality: "standard",
        geometry_quality: "standard",
        face_limit: 30_000,
        enable_safety_checker: true,
      };
    case "texture":
    case "skybox":
    case "icon":
      return {
        prompt: text,
        image_size: IMAGE_SIZES[kind],
        num_images: 1,
        output_format: "png",
        enable_safety_checker: true,
      };
    case "sfx": {
      const s = AUDIO_SECONDS.sfx;
      return {
        text,
        duration_seconds: clamp(options.seconds ?? s.default, s.min, s.max),
        prompt_influence: 0.5,
        output_format: "mp3_44100_128",
        enable_safety_checker: true,
      };
    }
    case "music": {
      const m = AUDIO_SECONDS.music;
      return {
        prompt: text,
        music_length_ms: Math.round(clamp(options.seconds ?? m.default, m.min, m.max) * 1000),
        force_instrumental: true,
        output_format: "mp3_44100_128",
        enable_safety_checker: true,
      };
    }
  }
}

export type FalAssetOutput = {
  url: string;
  previewUrl?: string;
};

const isFile = (value: unknown): value is FalFile =>
  !!value && typeof value === "object" && typeof (value as { url?: unknown }).url === "string" && (value as FalFile).url.length > 0;

export function falOutput(kind: AssetKind, output: unknown): FalAssetOutput {
  const o = (output ?? {}) as Record<string, unknown>;
  switch (kind) {
    case "model": {
      const mesh = o.model_mesh ?? o.model_glb ?? (o.model_urls as Record<string, unknown> | undefined)?.glb;
      const preview = o.rendered_image ?? o.thumbnail;
      if (!isFile(mesh)) throw new FalError("bad-output", `${ASSET_SPECS.model.endpoint} returned no model file.`);
      return { url: mesh.url, previewUrl: isFile(preview) ? preview.url : undefined };
    }
    case "texture":
    case "skybox":
    case "icon": {
      const flagged = Array.isArray(o.has_nsfw_concepts) && o.has_nsfw_concepts.some(Boolean);
      if (flagged) throw new FalError("safety", "Fal's safety filter blocked this image. Describe it differently.");
      const images = Array.isArray(o.images) ? o.images : [];
      if (!isFile(images[0])) throw new FalError("bad-output", "Fal returned no image.");
      return { url: images[0].url };
    }
    case "sfx":
    case "music": {
      if (!isFile(o.audio)) throw new FalError("bad-output", "Fal returned no audio.");
      return { url: o.audio.url };
    }
  }
}
