import "server-only";

import sharp from "sharp";

import { WORKSPACE_FILE_LIMIT, type AssetKind } from "@/lib/assets/catalog";

/**
 * Image and audio handling for assets: format sniffing (never trust a file
 * name or a content-type header), web-ready image encoding, thumbnails, and
 * MP3 duration. Models are handled by the Blender worker.
 */

export class MediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaError";
  }
}

export type Sniffed = "png" | "jpeg" | "webp" | "glb" | "gltf" | "obj" | "fbx" | "mp3" | "ogg" | "wav" | null;

const ascii = (bytes: Uint8Array, start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));

/** The real format of a file, from its first bytes. */
export function sniff(bytes: Uint8Array, nameHint = ""): Sniffed {
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 3) === "PNG") return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") return "wav";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "glTF") return "glb";
  if (bytes.length >= 4 && ascii(bytes, 0, 4) === "OggS") return "ogg";
  if (bytes.length >= 3 && ascii(bytes, 0, 3) === "ID3") return "mp3";
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) return "mp3";
  if (bytes.length >= 20 && ascii(bytes, 0, 18) === "Kaydara FBX Binary") return "fbx";
  const head = new TextDecoder().decode(bytes.subarray(0, 2048));
  const ext = nameHint.toLowerCase().split(".").pop() ?? "";
  if (ext === "gltf" && /^\s*\{[\s\S]*"asset"\s*:/.test(head)) return "gltf";
  if (ext === "fbx" && /^\s*;\s*FBX/.test(head)) return "fbx";
  if (ext === "obj" && /^(\s*(#.*|v\s|vt\s|vn\s|f\s|o\s|g\s|mtllib\s|usemtl\s|s\s).*\n?)+/m.test(head) && !/\u0000/.test(head)) return "obj";
  return null;
}

export const IMAGE_FORMATS = new Set<Sniffed>(["png", "jpeg", "webp"]);
export const AUDIO_FORMATS = new Set<Sniffed>(["mp3", "ogg", "wav"]);
export const MODEL_FORMATS = new Set<Sniffed>(["glb", "gltf", "obj", "fbx"]);

/** Formats accepted per kind. */
export function acceptsFormat(kind: AssetKind, format: Sniffed): boolean {
  if (kind === "model") return MODEL_FORMATS.has(format);
  if (kind === "sfx" || kind === "music") return AUDIO_FORMATS.has(format);
  return IMAGE_FORMATS.has(format);
}

/** Longest side of the playable image, per kind. */
const IMAGE_TARGET: Record<"texture" | "skybox" | "icon", { width: number; height: number; fit: "cover" | "fill" }> = {
  texture: { width: 1024, height: 1024, fit: "cover" },
  // Equirectangular panoramas are 2:1; a wrong aspect is stretched rather than cropped so the seam stays a seam.
  skybox: { width: 2048, height: 1024, fit: "fill" },
  icon: { width: 512, height: 512, fit: "cover" },
};

export type ProcessedImage = { bytes: Uint8Array; width: number; height: number; thumbnail: Uint8Array; sourceWidth: number; sourceHeight: number };

/** Re-encodes an image as WebP at the kind's size (strips metadata), plus a 256 px thumbnail. */
export async function processImage(kind: "texture" | "skybox" | "icon", input: Uint8Array): Promise<ProcessedImage> {
  const format = sniff(input);
  if (!IMAGE_FORMATS.has(format)) throw new MediaError("That file isn't a PNG, JPEG or WebP image.");
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(input, { limitInputPixels: 64_000_000 }).metadata();
  } catch {
    throw new MediaError("That image couldn't be read.");
  }
  if (!meta.width || !meta.height) throw new MediaError("That image couldn't be read.");
  const target = IMAGE_TARGET[kind];
  const width = Math.min(target.width, kind === "skybox" ? target.width : meta.width);
  const height = kind === "skybox" ? target.height : Math.min(target.height, meta.height);
  const square = Math.min(width, height);
  let quality = kind === "icon" ? 90 : 82;
  let out: Uint8Array;
  for (;;) {
    const pipeline = sharp(input, { limitInputPixels: 64_000_000 })
      .rotate()
      .resize(kind === "skybox" ? width : square, kind === "skybox" ? height : square, { fit: target.fit, withoutEnlargement: kind !== "skybox" })
      .webp({ quality, effort: 5, smartSubsample: true });
    out = new Uint8Array(await pipeline.toBuffer());
    if (out.byteLength <= WORKSPACE_FILE_LIMIT || quality <= 50) break;
    quality -= 10;
  }
  if (out.byteLength > WORKSPACE_FILE_LIMIT) throw new MediaError("That image is too detailed to fit in the game.");
  const info = await sharp(out).metadata();
  const thumbnail = new Uint8Array(
    await sharp(input, { limitInputPixels: 64_000_000 }).rotate().resize(256, kind === "skybox" ? 128 : 256, { fit: "cover" }).webp({ quality: 75 }).toBuffer(),
  );
  return { bytes: out, width: info.width ?? width, height: info.height ?? height, thumbnail, sourceWidth: meta.width, sourceHeight: meta.height };
}

/** A 256 px WebP thumbnail of any image (used for 3D preview renders). */
export async function thumbnailOf(input: Uint8Array): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await sharp(input, { limitInputPixels: 64_000_000 }).resize(256, 256, { fit: "cover" }).webp({ quality: 75 }).toBuffer());
  } catch {
    return null;
  }
}

/* --- Audio --------------------------------------------------------------------- */

const MP3_BITRATES: Record<string, number[]> = {
  // MPEG-1 Layer III, MPEG-2/2.5 Layer III (kbps), index 1..14.
  v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/**
 * Duration of an MP3 in seconds by walking its frame headers (exact for CBR
 * and VBR). Null when no frames are found.
 */
export function mp3Duration(bytes: Uint8Array): number | null {
  let i = 0;
  if (bytes.length > 10 && ascii(bytes, 0, 3) === "ID3") {
    const size = ((bytes[6]! & 0x7f) << 21) | ((bytes[7]! & 0x7f) << 14) | ((bytes[8]! & 0x7f) << 7) | (bytes[9]! & 0x7f);
    i = 10 + size;
  }
  let seconds = 0;
  let frames = 0;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff || (bytes[i + 1]! & 0xe0) !== 0xe0) {
      i++;
      continue;
    }
    const version = (bytes[i + 1]! >> 3) & 0x03; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
    const layer = (bytes[i + 1]! >> 1) & 0x03; // 1 = Layer III
    const bitrateIndex = (bytes[i + 2]! >> 4) & 0x0f;
    const rateIndex = (bytes[i + 2]! >> 2) & 0x03;
    const padding = (bytes[i + 2]! >> 1) & 0x01;
    if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) {
      i++;
      continue;
    }
    const kbps = (version === 3 ? MP3_BITRATES.v1 : MP3_BITRATES.v2)![bitrateIndex]!;
    const rate = MP3_RATES[version]![rateIndex]!;
    const samples = version === 3 ? 1152 : 576;
    const length = Math.floor(((samples / 8) * kbps * 1000) / rate) + padding;
    if (length < 4) {
      i++;
      continue;
    }
    seconds += samples / rate;
    frames++;
    i += length;
  }
  return frames > 0 ? Math.round(seconds * 100) / 100 : null;
}

/** Checks an audio file and reports what we know about it. */
export function inspectAudio(bytes: Uint8Array): { format: "mp3" | "ogg" | "wav"; seconds: number | null } {
  const format = sniff(bytes);
  if (format !== "mp3" && format !== "ogg" && format !== "wav") throw new MediaError("That file isn't an MP3, OGG or WAV sound.");
  if (bytes.byteLength > WORKSPACE_FILE_LIMIT) throw new MediaError("That sound is larger than 2 MB. Use a shorter or more compressed file.");
  return { format, seconds: format === "mp3" ? mp3Duration(bytes) : null };
}
