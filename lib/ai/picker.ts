import { PROVIDER_INFO, type ChatProviderId, type ModelOption } from "./models";

export const PICKER_PROVIDER_ORDER: ChatProviderId[] = ["anthropic", "openai", "openrouter"];

export type PickerGroup = { key: string; label: string; models: ModelOption[] };

export type PickerSections = { usable: PickerGroup[]; locked: PickerGroup[] };

function groupByProvider(options: ModelOption[]): PickerGroup[] {
  return [
    ...PICKER_PROVIDER_ORDER.map((provider) => ({
      key: provider,
      label: PROVIDER_INFO[provider].label,
      models: options.filter((o) => o.provider === provider && !o.custom),
    })),
    { key: "custom", label: "Your OpenRouter models", models: options.filter((o) => o.custom) },
  ].filter((g) => g.models.length > 0);
}

export function pickerSections(options: ModelOption[]): PickerSections {
  return {
    usable: groupByProvider(options.filter((o) => o.access.kind !== "locked")),
    locked: groupByProvider(options.filter((o) => o.access.kind === "locked")),
  };
}

export function lockedHint(option: ModelOption): string {
  if (option.access.kind !== "locked") return "";
  return `Add your ${PROVIDER_INFO[option.provider].label} key to use it`;
}
