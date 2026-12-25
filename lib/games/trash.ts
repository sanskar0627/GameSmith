import type { GameCard } from "./types";

export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;

export type TrashedGame = GameCard & { deletedAt: string };

export function purgeAt(deletedAt: string | Date): Date {
  return new Date(new Date(deletedAt).getTime() + TRASH_DAYS * DAY_MS);
}

export function daysLeft(deletedAt: string | Date, now: number = Date.now()): number {
  return Math.max(0, Math.ceil((purgeAt(deletedAt).getTime() - now) / DAY_MS));
}

export function daysLeftLabel(deletedAt: string | Date, now: number = Date.now()): string {
  const days = daysLeft(deletedAt, now);
  if (days <= 1) return "Deleted forever within a day";
  return `Deleted forever in ${days} days`;
}
