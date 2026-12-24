import { DISCORD_CLIENT_ID, TELEGRAM_BOT } from "./rules";
import { DISCORD_SERVICES_PREFIX } from "@/lib/services/origins";

import type { PortalId, PortalSettings } from "./types";

export function setupSteps(portal: PortalId, settings: PortalSettings, servicesHost?: string): string[] {
  const online = servicesHost ? onlineStep(portal, servicesHost) : [];
  switch (portal) {
    case "itch": {
      const target = settings.itchTarget || "you/your-game";
      return [
        "On itch.io, open Dashboard, then Create new project. Set Kind of project to HTML.",
        "Upload the zip and tick \"This file will be played in the browser\". Or connect your API key here and use Upload to itch.io.",
        "Embed options: pick \"Click to launch in fullscreen\" for phones, or Embed in page at 960 x 540 (landscape) or 540 x 960 (portrait).",
        "Turn on Mobile friendly and the Fullscreen button, choose the orientation, then save and view the page.",
        `From a terminal you can also run: butler push game.zip ${target}:${settings.itchChannel || "html5"}`,
        ...online,
      ];
    }
    case "poki":
      return [
        "Sign in to Poki for Developers and create a game.",
        "Upload the zip. The Poki SDK is already loaded and wired to loading, gameplay and ad breaks.",
        "Play it in the Poki Inspector: check ads pause the game and mute sound.",
        "Add a static and an animated thumbnail, then send it for review.",
      ];
    case "crazygames":
      return [
        "Sign in to the CrazyGames developer portal and submit a new game as HTML5.",
        "Upload the zip and set the orientation. The CrazyGames SDK v3 is already wired in.",
        "Play the preview in the QA tool: loading, gameplay start and ad breaks show up in its log.",
        "Fill in the listing and submit for Basic Launch.",
        ...online,
      ];
    case "youtube":
      return [
        "Get access to the YouTube Playables developer portal (Google approves developers).",
        "Run the Playables test suite with the zip: the SDK loads first, then firstFrameReady and gameReady fire.",
        "Upload the zip as a new Playable and fill in the details.",
      ];
    case "discord": {
      const id = DISCORD_CLIENT_ID.test(settings.discordClientId ?? "") ? settings.discordClientId! : "<your application id>";
      return [
        "In the Discord Developer Portal, create an application (or open yours) and copy its Application ID into GameSmith.",
        "Host the unzipped files on any HTTPS static host (Cloudflare Pages, Netlify, GitHub Pages).",
        "Activities, URL Mappings: map the / prefix to your host, without https://, for example my-game.pages.dev.",
        ...online,
        "Installation: turn on User Install and Guild Install. OAuth2: add https://127.0.0.1 as a redirect.",
        "Activities, Settings: Enable Activities. This adds the Launch command.",
        `Turn on Developer Mode in Discord, join a voice channel and start the activity from the App Launcher (app ${id}).`,
      ];
    }
    case "telegram": {
      const bot = TELEGRAM_BOT.test(settings.telegramBot ?? "") ? `@${settings.telegramBot}` : "your bot";
      return [
        "Host the unzipped files on any HTTPS static host (Cloudflare Pages, Netlify, GitHub Pages).",
        "In Telegram, open @BotFather. Send /newbot if you don't have a bot yet.",
        `Open ${bot} in BotFather, Bot Settings, Configure Mini App, Enable Mini App, and paste your https:// link.`,
        "Optional: Bot Settings, Menu Button, to open the game from the chat's menu button.",
        "Share the link https://t.me/<bot username>?startapp to open the game directly.",
        ...online,
      ];
    }
  }
}

function onlineStep(portal: PortalId, host: string): string[] {
  switch (portal) {
    case "itch":
    case "crazygames":
      return ["For leaderboards and cloud saves, turn on this portal in GameSmith's Online features list (Ship, Web portals)."];
    case "discord":
      return [`For leaderboards and cloud saves, add a second URL mapping above the / one: prefix ${DISCORD_SERVICES_PREFIX}, target ${host}. Then turn on Discord in GameSmith's Online features list.`];
    case "telegram":
      return ["For leaderboards and cloud saves, add your host's https:// address to GameSmith's Online features list (Ship, Web portals)."];
    default:
      return [];
  }
}
