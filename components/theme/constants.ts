export const THEME_STORAGE_KEY = "gs-theme";

export const THEME_CHOICES = ["light", "dark", "system"] as const;

export type ThemeChoice = (typeof THEME_CHOICES)[number];

export const LEGACY_THEME_VALUES: Record<string, ThemeChoice> = { paper: "light", night: "dark" };

export function normalizeTheme(value: string | null | undefined): ThemeChoice {
  if (!value) return "system";
  const mapped = LEGACY_THEME_VALUES[value] ?? value;
  return (THEME_CHOICES as readonly string[]).includes(mapped) ? (mapped as ThemeChoice) : "system";
}
