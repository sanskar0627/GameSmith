export type TunableKind = "number" | "boolean" | "color" | "enum" | "palette" | "text";

export type TunableValue = number | boolean | string | string[];

export type Tunable = {
  id: string;
  file: string;
  path: string[];
  livePath: string[];
  label: string;
  group: string;
  kind: TunableKind;
  value: TunableValue;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  colorFormat?: "hex-string" | "hex-number";
};

export type TunableFile = { path: string; tunables: Tunable[] };

export type TunableEdit = { file: string; path: string[]; value: TunableValue };

export type ObjectOverride = {
  scale?: number;
  color?: string;
  hidden?: boolean;
  copies?: [number, number, number][];
};

export type ObjectOverrides = Record<string, ObjectOverride>;

export const OVERRIDES_FILE = "src/gamesmith-overrides.json";

export type SelectedObject = {
  id: number;
  name: string;
  named?: boolean;
  type: string;
  count: number;
  asset?: string;
  file?: string;
  line?: number;
  position: [number, number, number];
  scale: [number, number, number];
  color?: string;
};
