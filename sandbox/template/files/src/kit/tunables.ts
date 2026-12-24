export type TunableSpec =
  | number
  | boolean
  | string
  | readonly string[]
  | { value: number; min?: number; max?: number; step?: number; label?: string; group?: string }
  | { value: boolean; label?: string; group?: string }
  | { value: string; options?: readonly string[]; label?: string; group?: string }
  | { readonly [key: string]: TunableSpec };

export type TunableValues<S> = S extends { value: infer V }
  ? V extends number
    ? number
    : V extends boolean
      ? boolean
      : string
  : S extends number
    ? number
    : S extends boolean
      ? boolean
      : S extends string
        ? string
        : S extends readonly string[]
          ? string[]
          : { -readonly [K in keyof S]: TunableValues<S[K]> };

type TuneListener = (path: string[], value: unknown) => void;

const listeners = new Set<TuneListener>();

function isSpecLeaf(spec: unknown): spec is { value: unknown } {
  return typeof spec === "object" && spec !== null && !Array.isArray(spec) && "value" in spec;
}

function valuesOf(spec: unknown): unknown {
  if (isSpecLeaf(spec)) return valuesOf(spec.value);
  if (Array.isArray(spec)) return [...spec];
  if (typeof spec === "object" && spec !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(spec)) out[key] = valuesOf(child);
    return out;
  }
  return spec;
}

export function defineTunables<const S extends Record<string, TunableSpec>>(spec: S): TunableValues<S> {
  return valuesOf(spec) as TunableValues<S>;
}

export function onTune(fn: TuneListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notifyTune(path: string[], value: unknown) {
  for (const fn of listeners) {
    try {
      fn(path, value);
    } catch (error) {
      console.error(error);
    }
  }
}
