import type { Mood } from "./spec";

export type Pattern = { kick?: string; snare?: string; hat?: string; bass?: number[]; lead?: number[] };
export type MusicSection = { bars: number; pattern: Pattern };
export type Music = { bpm: number; volume: number; sections: MusicSection[] };

export const MUSIC: Record<Mood, Music> = {
  upbeat: {
    bpm: 124,
    volume: 0.36,
    sections: [
      { bars: 4, pattern: { kick: "x.......x.......", hat: "..x...x...x...x.", bass: [48, 0, 0, 55, 0, 0, 52, 0, 53, 0, 0, 57, 0, 0, 55, 0], lead: [72, 0, 76, 0, 79, 0, 76, 0, 77, 0, 81, 0, 79, 0, 76, 0] } },
      { bars: 8, pattern: { kick: "x...x...x...x...", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", bass: [48, 0, 55, 0, 52, 0, 55, 0, 53, 0, 57, 0, 55, 0, 59, 0], lead: [84, 0, 83, 0, 79, 0, 76, 0, 77, 0, 79, 0, 81, 0, 79, 0] } },
    ],
  },
  driving: {
    bpm: 132,
    volume: 0.4,
    sections: [
      { bars: 4, pattern: { kick: "x...x...x...x...", hat: "..x...x...x...x.", bass: [36, 0, 36, 0, 36, 0, 39, 0, 41, 0, 41, 0, 39, 0, 34, 0] } },
      { bars: 8, pattern: { kick: "x...x...x...x...", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", bass: [36, 0, 48, 0, 36, 0, 39, 0, 41, 0, 53, 0, 39, 0, 34, 0], lead: [72, 0, 75, 0, 79, 0, 0, 77, 75, 0, 72, 0, 70, 0, 72, 0] } },
      { bars: 4, pattern: { kick: "x..xx...x..xx...", snare: "....x.......x..x", hat: "xxx.xxx.xxx.xxx.", bass: [32, 0, 44, 0, 32, 0, 34, 0, 36, 0, 48, 0, 39, 0, 41, 0], lead: [79, 0, 77, 0, 75, 0, 72, 0, 75, 0, 77, 0, 79, 0, 84, 0] } },
    ],
  },
  chill: {
    bpm: 96,
    volume: 0.32,
    sections: [
      { bars: 4, pattern: { kick: "x.......x.......", hat: "....x.......x...", bass: [45, 0, 0, 0, 52, 0, 0, 0, 50, 0, 0, 0, 48, 0, 0, 0], lead: [69, 0, 0, 72, 0, 0, 76, 0, 74, 0, 0, 72, 0, 0, 69, 0] } },
      { bars: 8, pattern: { kick: "x.......x..x....", snare: "....x.......x...", hat: "..x...x...x...x.", bass: [45, 0, 52, 0, 50, 0, 48, 0, 41, 0, 48, 0, 43, 0, 50, 0], lead: [76, 0, 74, 0, 72, 0, 69, 0, 72, 0, 74, 0, 76, 0, 79, 0] } },
    ],
  },
  epic: {
    bpm: 140,
    volume: 0.4,
    sections: [
      { bars: 4, pattern: { kick: "x...x...x...x...", hat: "x.x.x.x.x.x.x.x.", bass: [38, 0, 38, 38, 0, 38, 41, 0, 36, 0, 36, 36, 0, 36, 43, 0] } },
      { bars: 8, pattern: { kick: "x..xx...x..xx...", snare: "....x.......x...", hat: "xxxxxxxxxxxxxxxx", bass: [38, 0, 50, 0, 38, 0, 50, 0, 34, 0, 46, 0, 36, 0, 48, 0], lead: [74, 0, 77, 0, 81, 0, 79, 0, 77, 0, 74, 0, 72, 0, 74, 0] } },
      { bars: 4, pattern: { kick: "xxxxx...x..xx...", snare: "....x.......x.xx", hat: "xxxxxxxxxxxxxxxx", bass: [34, 0, 46, 0, 34, 0, 46, 0, 36, 0, 48, 0, 38, 0, 50, 0], lead: [81, 0, 79, 0, 77, 0, 79, 0, 81, 0, 84, 0, 86, 0, 84, 0] } },
    ],
  },
  spooky: {
    bpm: 108,
    volume: 0.36,
    sections: [
      { bars: 4, pattern: { kick: "x.......x.......", hat: "..x...x...x...x.", bass: [40, 0, 0, 40, 0, 0, 41, 0, 40, 0, 0, 40, 0, 0, 39, 0], lead: [76, 0, 75, 0, 76, 0, 72, 0, 71, 0, 72, 0, 68, 0, 0, 0] } },
      { bars: 8, pattern: { kick: "x...x...x...x...", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", bass: [40, 0, 52, 0, 41, 0, 53, 0, 40, 0, 52, 0, 39, 0, 51, 0], lead: [76, 0, 79, 0, 75, 0, 78, 0, 76, 0, 72, 0, 71, 0, 68, 0] } },
    ],
  },
  dreamy: {
    bpm: 112,
    volume: 0.33,
    sections: [
      { bars: 4, pattern: { kick: "x.......x.......", hat: "..x...x...x...x.", bass: [41, 0, 0, 48, 0, 0, 45, 0, 43, 0, 0, 50, 0, 0, 47, 0], lead: [77, 0, 81, 0, 84, 0, 81, 0, 79, 0, 83, 0, 86, 0, 83, 0] } },
      { bars: 8, pattern: { kick: "x.......x.......", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", bass: [41, 0, 48, 0, 45, 0, 48, 0, 43, 0, 50, 0, 47, 0, 50, 0], lead: [89, 0, 88, 0, 84, 0, 81, 0, 83, 0, 84, 0, 86, 0, 84, 0] } },
    ],
  },
};
