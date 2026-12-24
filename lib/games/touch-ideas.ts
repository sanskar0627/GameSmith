export type TouchIdea = { label: string; prompt: string; template: string };

export const TOUCH_IDEAS: readonly TouchIdea[] = [
  {
    label: "Rooftop runner",
    prompt: "An endless runner across city rooftops at dusk: swipe to switch lanes, jump over vents, grab coins and outrun the drone chasing you.",
    template: "runner",
  },
  {
    label: "Jungle temple runner",
    prompt: "A temple run style endless runner through a jungle ruin: swipe to dodge falling pillars, tap to jump the gaps, collect golden idols.",
    template: "runner",
  },
];

export const TOUCH_TEMPLATE_NOTE = "Endless runners start from a touch-ready template: swipe to switch lanes, tap to jump, tuned for phones.";
