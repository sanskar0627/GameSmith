import type { KeyboardEvent } from "react";

export function nextRadioIndex(key: string, index: number, count: number): number | null {
  if (count <= 0 || index < 0) return null;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return (index + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return (index - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

export function radioTabIndex(selected: boolean, index: number, anySelected: boolean): 0 | -1 {
  return selected || (!anySelected && index === 0) ? 0 : -1;
}

export function onRadioGroupKeyDown(event: KeyboardEvent<HTMLElement>) {
  const radios = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')).filter(
    (el) => !el.hasAttribute("disabled") && el.getAttribute("aria-disabled") !== "true",
  );
  const current = (event.target as HTMLElement).closest<HTMLElement>('[role="radio"]');
  const next = nextRadioIndex(event.key, current ? radios.indexOf(current) : -1, radios.length);
  if (next === null) return;
  event.preventDefault();
  const target = radios[next];
  if (!target) return;
  target.focus();
  if (target.getAttribute("aria-checked") !== "true") target.click();
}
