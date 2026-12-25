const UNSTORABLE_JSON_ESCAPE = /\\u(?:0000|d[89a-f][0-9a-f]{2})/i;

export function storableText(value: string): string {
  const wellFormed = value.isWellFormed() ? value : value.toWellFormed();
  return wellFormed.includes("\u0000") ? wellFormed.replaceAll("\u0000", "") : wellFormed;
}

function clean(value: unknown): unknown {
  if (typeof value === "string") return storableText(value);
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[storableText(key)] = clean(item);
    return out;
  }
  return value;
}

export function storableJson(json: string): string {
  if (!UNSTORABLE_JSON_ESCAPE.test(json)) return json;
  try {
    return JSON.stringify(clean(JSON.parse(json)));
  } catch {
    return json;
  }
}

export function storableTextParam(value: unknown): string {
  return typeof value === "string" ? storableText(value) : String(value);
}

export function storableJsonParam(value: unknown): string {
  return typeof value === "string" ? storableJson(value) : JSON.stringify(clean(value));
}

export const STORABLE_SERIALIZERS: Record<number, (value: unknown) => string> = {
  25: storableTextParam,
  1043: storableTextParam,
  114: storableJsonParam,
  3802: storableJsonParam,
};
