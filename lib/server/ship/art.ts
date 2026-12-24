import "server-only";

import sharp from "sharp";

/**
 * App art made from the game: icons for every density, adaptive icon
 * layers, splash screens, the Play feature graphic. All derived from one
 * 1024px master icon (no transparency: the App Store rejects alpha).
 *
 * No text is drawn (servers often lack fonts, and stores discourage words
 * on icons); a generated icon is a gameplay crop, or an emblem on the
 * brand color when there is no screenshot yet.
 */

export const MASTER = 1024;

function rgb(hex: string) {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function shade(hex: string, amount: number): string {
  const { r, g, b } = rgb(hex);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount))));
  return `#${[f(r), f(g), f(b)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/** Emblem icon: layered diamond and spark on a brand-color gradient. */
function emblemSvg(color: string, size = MASTER): string {
  const light = shade(color, 0.35);
  const lighter = shade(color, 0.7);
  const dark = shade(color, -0.45);
  const c = size / 2;
  const d = size * 0.3;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient></defs>
  <rect width="${size}" height="${size}" fill="url(#g)"/>
  <polygon points="${c},${c - d} ${c + d},${c} ${c},${c + d} ${c - d},${c}" fill="${lighter}" opacity="0.9"/>
  <polygon points="${c},${c - d * 0.55} ${c + d * 0.16},${c - d * 0.16} ${c + d * 0.55},${c} ${c + d * 0.16},${c + d * 0.16} ${c},${c + d * 0.55} ${c - d * 0.16},${c + d * 0.16} ${c - d * 0.55},${c} ${c - d * 0.16},${c - d * 0.16}" fill="${dark}"/>
</svg>`;
}

/** The 1024px master icon: a centered, slightly zoomed crop of a gameplay shot, or the emblem. */
export async function masterIcon(color: string, screenshot?: Buffer | null): Promise<Buffer> {
  const background = rgb(color);
  if (screenshot) {
    const meta = await sharp(screenshot).metadata();
    const w = meta.width ?? MASTER;
    const h = meta.height ?? MASTER;
    // Middle 70% of the short side: the action, not the HUD at the edges.
    const side = Math.round(Math.min(w, h) * 0.7);
    return sharp(screenshot)
      .extract({ left: Math.round((w - side) / 2), top: Math.round((h - side) / 2), width: side, height: side })
      .resize(MASTER, MASTER)
      .modulate({ saturation: 1.15, brightness: 1.03 })
      .flatten({ background })
      .png()
      .toBuffer();
  }
  return sharp(Buffer.from(emblemSvg(color))).flatten({ background }).png().toBuffer();
}

/** Normalizes an uploaded icon: square crop, 1024px, no alpha. */
export async function normalizeUploadedIcon(input: Buffer, color: string): Promise<Buffer> {
  const meta = await sharp(input).metadata();
  if (!meta.width || !meta.height) throw new Error("That file isn't an image.");
  if (Math.min(meta.width, meta.height) < 512) throw new Error("Use an image at least 512 x 512 pixels.");
  return sharp(input).resize(MASTER, MASTER, { fit: "cover" }).flatten({ background: rgb(color) }).png().toBuffer();
}

const circleMask = (size: number) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`);

export async function resized(master: Buffer, size: number): Promise<Buffer> {
  return sharp(master).resize(size, size).png().toBuffer();
}

async function rounded(master: Buffer, size: number): Promise<Buffer> {
  return sharp(master)
    .resize(size, size)
    .composite([{ input: circleMask(size), blend: "dest-in" }])
    .png()
    .toBuffer();
}

/** Adaptive icon foreground (108dp canvas; launchers show the middle 72dp). */
async function adaptiveForeground(master: Buffer, size: number): Promise<Buffer> {
  return sharp(master).resize(size, size).png().toBuffer();
}

const DENSITIES = [
  ["mdpi", 48, 108],
  ["hdpi", 72, 162],
  ["xhdpi", 96, 216],
  ["xxhdpi", 144, 324],
  ["xxxhdpi", 192, 432],
] as const;

/** Every Android launcher icon file, keyed by path under android/app/src/main/res/. */
export async function androidIcons(master: Buffer): Promise<Record<string, Buffer>> {
  const files: Record<string, Buffer> = {};
  for (const [density, legacy, adaptive] of DENSITIES) {
    files[`mipmap-${density}/ic_launcher.png`] = await resized(master, legacy);
    files[`mipmap-${density}/ic_launcher_round.png`] = await rounded(master, legacy);
    files[`mipmap-${density}/ic_launcher_foreground.png`] = await adaptiveForeground(master, adaptive);
  }
  return files;
}

/** A splash image: brand color with the icon in the middle (a quarter of the short side). */
export async function splash(master: Buffer, color: string, width: number, height: number): Promise<Buffer> {
  const iconSize = Math.max(48, Math.round(Math.min(width, height) * 0.25));
  const icon = await sharp(master)
    .resize(iconSize, iconSize)
    .composite([
      {
        input: Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${iconSize}" height="${iconSize}"><rect width="${iconSize}" height="${iconSize}" rx="${Math.round(iconSize * 0.22)}" fill="#fff"/></svg>`,
        ),
        blend: "dest-in",
      },
    ])
    .png()
    .toBuffer();
  return sharp({ create: { width, height, channels: 3, background: rgb(color) } })
    .composite([{ input: icon, gravity: "center" }])
    .png()
    .toBuffer();
}

/** Play feature graphic (1024 x 500, no alpha): gameplay with a brand-color fade, or the emblem pattern. */
export async function featureGraphic(color: string, screenshot?: Buffer | null): Promise<Buffer> {
  const width = 1024;
  const height = 500;
  const base = screenshot
    ? await sharp(screenshot).resize(width, height, { fit: "cover", position: "centre" }).toBuffer()
    : await sharp(Buffer.from(emblemSvg(color, width))).resize(width, height, { fit: "cover" }).toBuffer();
  const fade = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="f" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${color}" stop-opacity="0.85"/><stop offset="0.55" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <rect width="${width}" height="${height}" fill="url(#f)"/></svg>`);
  return sharp(base).composite([{ input: fade }]).flatten({ background: rgb(color) }).jpeg({ quality: 90 }).toBuffer();
}

/** Re-encodes a capture as a store screenshot: JPEG, no alpha. */
export async function storeScreenshot(png: Buffer): Promise<Buffer> {
  return sharp(png).flatten({ background: { r: 0, g: 0, b: 0 } }).jpeg({ quality: 88 }).toBuffer();
}

export async function imageSize(data: Buffer): Promise<{ width: number; height: number }> {
  const meta = await sharp(data).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0 };
}
