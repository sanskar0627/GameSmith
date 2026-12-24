import "server-only";

import { isMobileTarget, normalizeTargets, type Orientation, type Target } from "@/lib/games/targets";

import { touchTemplates, type GameTemplate } from "./templates";

/**
 * Platform-specific instructions for Smith, appended to the system prompt
 * (lib/server/agent/prompt.ts) based on where the player said the game will
 * be played. Facts here must match sandbox/template/files/src/kit/mobile.ts.
 */

const ORIENTATION_RULES: Record<Orientation, string> = {
  landscape:
    'The game is LANDSCAPE. Design the camera, HUD and controls for a wide screen. Pass orientation: "landscape" to setupMobile (it locks where possible and shows a "turn your device" card otherwise).',
  portrait:
    'The game is PORTRAIT. Design for a tall, narrow screen held in one hand: vertical play space, thumb-reachable controls in the bottom third. Pass orientation: "portrait" to setupMobile.',
  both: 'The game must work in BOTH orientations. Recompute camera framing and HUD layout on resize; never assume width > height. Pass orientation: "both" to setupMobile.',
};

/** Extra system prompt section for the game's targets. Empty for web-only games. */
export function targetInstructions(targets: readonly Target[] | null | undefined, orientation: Orientation | null | undefined): string {
  const list = normalizeTargets(targets);
  if (!isMobileTarget(list)) {
    return `

# Where it's played
Web browsers on desktop and laptop. Still use pointer events (not mouse-only events) so it works on a touchscreen laptop, and never put information only in hover states.`;
  }
  const stores = [list.includes("android") && "Google Play (Android)", list.includes("ios") && "the App Store (iPhone and iPad)"]
    .filter(Boolean)
    .join(" and ");
  const web = list.includes("web") ? " It also runs on the web, so keyboard and mouse must keep working on desktop." : "";
  const orient = orientation ?? "landscape";

  return `

# Where it's played: phones and tablets (${stores})
This game ships as a native app.${web} App reviewers reject games that feel like a web page in a box, so it must feel like a real mobile game.

## Required, from the first build
- Call setupMobile({ orientation: "${orient}", renderer, onPause, onResume }) from "./kit" right after creating the renderer. It sets a no-zoom, notch-covering viewport, unlocks audio on the first touch, pauses when the app goes to the background, caps the pixel ratio and lowers it when frames run slow. Call device.frame(dt) every frame and stop advancing the game while device.paused is true.
- ${ORIENTATION_RULES[orient]}
- Touch-first controls, designed in from the start, not bolted on:
  - Movement games: new VirtualJoystick({ side: "left" }) and read stick.x / stick.y each frame; actions with new TouchButton({ label, onPress, slot }) on the right.
  - One-thumb games (runners, puzzles, tappers): onSwipe(window, dir => ...) and onTap(window, point => ...).
  - Aim with a drag, never with hover. No right click, no long hover tooltips, no keyboard-only actions. Keep keyboard support too (it is free and helps desktop testing).
  - Touch targets at least 48 CSS px, 64 for main actions, kept out of the corners the system uses.
- Safe areas: keep every HUD element inside the safe area. Use safePadding() from the kit for the HUD container and hudFontSize() for its text, so it is readable on a 360px-wide phone and not huge on a monitor. Nothing important within 24px of any edge.
- A pause button: pauseButton(togglePause) from the kit. Pausing shows a small menu with Resume and Restart. Open it automatically when onPause fires.
- A start screen with the game's name and a big "Tap to play" (this first tap also unlocks audio), a game-over screen with the score and "Play again". No dead ends.
- 60 fps on a mid-range phone: at most ~100 draw calls (merge or instance repeated meshes), at most one shadow-casting light with a 1024 shadow map, no post-processing passes, particles capped around 300, textures 1024px or smaller, clamp dt to 1/20 s. Antialias may stay on because the pixel ratio is capped.
- Must play fully offline. Keep progress and best scores with services.save / services.load and services.submitScore from the kit: they sync when online, queue when offline and fall back to the device, so nothing is lost on a phone or a published page.
- Never rely on window.alert/confirm/prompt, text selection, or browser chrome like the back button.`;
}

/** Lines the brief must cover for mobile games (shown to Smith alongside propose_brief). */
export function briefAdditions(
  targets: readonly Target[] | null | undefined,
  orientation: Orientation | null | undefined,
  templates: readonly GameTemplate[] = touchTemplates(),
): string {
  const list = normalizeTargets(targets);
  if (!isMobileTarget(list)) return "";
  const held = orientation === "portrait" ? "portrait" : orientation === "both" ? "any orientation" : "landscape";
  const ready = templates.length
    ? `

Touch-ready starting points: ${templates.map((t) => `${t.name} (${t.genres.join(", ")})`).join("; ")}. ${templates.length === 1 ? "It already has" : "They already have"} swipe and tap controls, safe areas and phone performance tuning. If the player's idea fits one, lean the brief toward it and say in the feel line that it starts from GameSmith's touch-ready ${templates.length === 1 ? templates[0]!.name.toLowerCase() : "template"}. If the idea doesn't fit, keep the player's idea and say the touch controls are designed for it.`
    : "";
  return `
When you call propose_brief for this game, the controls list must describe the TOUCH controls first (for example keys: ["Left thumb"], action: "Move"; keys: ["Tap right side"], action: "Jump"), then keyboard. The feel line should mention it is built for ${held} phones.${ready}`;
}
