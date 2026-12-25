import { z } from "zod";

import type { SelectedObject, Tunable, TunableValue } from "./types";

export const MAX_BRIDGE_MESSAGE_CHARS = 16_000;

const vector = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const shortText = (max: number) => z.string().max(max);
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);

export const selectedObjectSchema = z.object({
  id: z.number().int().nonnegative(),
  name: shortText(120).min(1),
  named: z.boolean().optional(),
  type: shortText(40),
  count: z.number().int().min(1).max(100_000),
  asset: shortText(160).optional(),
  file: shortText(200).regex(/^src\/[\w./-]+\.ts$/).optional(),
  line: z.number().int().positive().optional(),
  position: vector,
  scale: vector,
  color: hex.optional(),
});

const inbound = z.discriminatedUnion("type", [
  z.object({ type: z.literal("gamesmith:bridge"), inspect: z.boolean() }),
  z.object({ type: z.literal("gamesmith:select"), object: selectedObjectSchema.nullable() }),
  z.object({
    type: z.literal("gamesmith:object"),
    op: z.enum(["scale", "color", "hide", "duplicate"]),
    name: shortText(120).nullable(),
    value: z.union([z.number().finite(), hex]).optional(),
    copy: vector.optional(),
  }),
  z.object({ type: z.literal("gamesmith:inspect-exit") }),
]);

export type BridgeMessage = z.infer<typeof inbound>;

function originAllowed(origin: string, frameSrc: string | null | undefined): boolean {
  if (origin === "null") return true;
  if (!frameSrc) return false;
  try {
    return new URL(frameSrc, "http://invalid.local").origin === origin;
  } catch {
    return false;
  }
}

export function readBridgeMessage(
  event: Pick<MessageEvent, "source" | "origin" | "data">,
  frame: Window | null | undefined,
  frameSrc: string | null | undefined,
): BridgeMessage | null {
  if (!frame || event.source !== frame) return null;
  if (!originAllowed(event.origin, frameSrc)) return null;
  const data = event.data as unknown;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  let size: number;
  try {
    size = JSON.stringify(data).length;
  } catch {
    return null;
  }
  if (size > MAX_BRIDGE_MESSAGE_CHARS) return null;
  const parsed = inbound.safeParse(data);
  return parsed.success ? parsed.data : null;
}

export type OutboundMessage =
  | { type: "gamesmith:tune"; file: string; livePath: string[]; value: TunableValue; kind: Tunable["kind"] }
  | { type: "gamesmith:inspect"; on: boolean }
  | { type: "gamesmith:object"; id: number; op: "scale" | "color" | "hide" | "duplicate"; value?: number | string }
  | { type: "gamesmith:deselect" }
  | { type: "gamesmith:ping" };

export function sendToGame(frame: Window | null | undefined, message: OutboundMessage) {
  frame?.postMessage(message, "*");
}

export function tuneMessage(tunable: Tunable, value: TunableValue): OutboundMessage {
  return { type: "gamesmith:tune", file: tunable.file, livePath: tunable.livePath, value, kind: tunable.kind };
}

const fmt = (v: [number, number, number]) => v.map((n) => Number(n.toFixed(2))).join(", ");

export function snapToStep(value: number, step: number | undefined): number {
  if (!step || !Number.isFinite(step) || step <= 0) return value;
  const places = step >= 1 ? 0 : Math.min(6, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));
  return Number((Math.round(value / step) * step).toFixed(places));
}

export function objectEditsSaveable(object: Pick<SelectedObject, "named" | "name" | "type">): boolean {
  return object.named ?? object.name !== object.type;
}

export function describeSelection(object: SelectedObject): string {
  const lines = [`Selected object: "${object.name}" (${object.type}${object.count > 1 ? `, ${object.count} in the scene` : ""})`];
  if (object.asset) lines.push(`Model: ${object.asset}`);
  if (object.file) lines.push(`Source: ${object.file}${object.line ? `:${object.line}` : ""}`);
  lines.push(`Position: ${fmt(object.position)}`, `Scale: ${fmt(object.scale)}`);
  if (object.color) lines.push(`Material color: ${object.color}`);
  return lines.join("\n");
}
