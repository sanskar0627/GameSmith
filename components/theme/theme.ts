"use client";

import { useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY, normalizeTheme, type ThemeChoice } from "./constants";

export type { ThemeChoice } from "./constants";

const EVENT = "gs-theme-change";

function read(): ThemeChoice {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    const choice = normalizeTheme(raw);
    if (raw && raw !== choice) {
      if (choice === "system") localStorage.removeItem(THEME_STORAGE_KEY);
      else localStorage.setItem(THEME_STORAGE_KEY, choice);
    }
    return choice;
  } catch {
    return "system";
  }
}

function resolveDark(choice: ThemeChoice) {
  return choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

export function applyTheme(choice: ThemeChoice) {
  const dark = resolveDark(choice);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
}

export function applyStoredTheme() {
  applyTheme(read());
}

export function setTheme(choice: ThemeChoice) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
  }
  applyTheme(choice);
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void) {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const onSystem = () => {
    if (read() === "system") applyTheme("system");
    onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  mq.addEventListener("change", onSystem);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
    mq.removeEventListener("change", onSystem);
  };
}

export function useTheme(): [ThemeChoice, (c: ThemeChoice) => void] {
  const theme = useSyncExternalStore(subscribe, read, () => "system" as ThemeChoice);
  return [theme, setTheme];
}
