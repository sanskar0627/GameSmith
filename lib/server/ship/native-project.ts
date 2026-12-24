import "server-only";

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { Orientation } from "@/lib/games/targets";
import type { ArchiveEntry } from "@/lib/server/sandbox/archive";
import { injectServicesMeta } from "@/lib/services/inject";

import { androidIcons, resized, splash } from "./art";
import { EXPORT_OPTIONS, iosWorkflow } from "./ios-ci";

export type NativeConfig = {
  appName: string;
  packageId: string;
  iosBundleId: string;
  versionName: string;
  versionCode: number;
  orientation: Orientation;
  brandColor: string;
  services?: { api: string; game: string; key: string };
};

export type WebFile = { path: string; data: Buffer };

const TEMPLATE_ID = "com.gamesmith.template";
const TEMPLATE_NAME = "GameSmith Game";

export function templateRoot(): string {
  return process.env.NATIVE_TEMPLATE_DIR || path.join(process.cwd(), "native");
}

async function walk(dir: string, base = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await walk(dir, rel)));
    else if (entry.isFile()) out.push(rel);
  }
  return out.sort();
}

const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "\\'");
const quoteSafe = (s: string) => s.replace(/["\\\n\r]/g, "");

const ORIENTATION_ATTR: Record<Orientation, string> = {
  landscape: ' android:screenOrientation="sensorLandscape"',
  portrait: ' android:screenOrientation="sensorPortrait"',
  both: "",
};

const IOS_ORIENTATIONS: Record<Orientation, string[]> = {
  landscape: ["UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"],
  portrait: ["UIInterfaceOrientationPortrait"],
  both: ["UIInterfaceOrientationPortrait", "UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"],
};

export function capacitorConfig(config: NativeConfig, platform: "android" | "ios" | "root"): string {
  return `${JSON.stringify(
    {
      appId: platform === "ios" ? config.iosBundleId : config.packageId,
      appName: config.appName,
      webDir: "www",
      backgroundColor: config.brandColor,
      android: { backgroundColor: config.brandColor, allowMixedContent: false, webContentsDebuggingEnabled: false },
      ios: { backgroundColor: config.brandColor, contentInset: "never", scrollEnabled: false },
    },
    null,
    2,
  )}\n`;
}

export function nativeIndexHtml(html: string): string {
  const viewport = '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />';
  if (/<meta[^>]+name=["']viewport["'][^>]*>/i.test(html)) return html.replace(/<meta[^>]+name=["']viewport["'][^>]*>/i, viewport);
  return html.replace(/<head([^>]*)>/i, `<head$1>\n    ${viewport}`);
}

export function patchAndroidFile(rel: string, text: string, config: NativeConfig): string | null {
  const id = config.packageId;
  if (rel === "app/build.gradle") {
    return text
      .replace(`namespace = "${TEMPLATE_ID}"`, `namespace = "${quoteSafe(id)}"`)
      .replace(`applicationId "${TEMPLATE_ID}"`, `applicationId "${quoteSafe(id)}"`)
      .replace(/versionCode \d+/, `versionCode ${Math.trunc(config.versionCode)}`)
      .replace(/versionName "[^"]*"/, `versionName "${quoteSafe(config.versionName)}"`);
  }
  if (rel === "app/src/main/res/values/strings.xml") {
    return text.replaceAll(TEMPLATE_NAME, xmlEscape(config.appName)).replaceAll(TEMPLATE_ID, id);
  }
  if (rel === "app/src/main/res/values/ic_launcher_background.xml") {
    return text.replace("#FFFFFF", config.brandColor.toUpperCase());
  }
  if (rel === "app/src/main/AndroidManifest.xml") {
    return (
      text
        .replace("<application\n", '<application\n        android:appCategory="game"\n')
        .replace('android:name=".MainActivity"', `android:name=".MainActivity"${ORIENTATION_ATTR[config.orientation]}`)
        .replace(/\n\s*<uses-permission android:name="android.permission.INTERNET" \/>\n/, config.services ? "$&" : "\n")
    );
  }
  if (rel === "app/src/main/assets/capacitor.config.json") return capacitorConfig(config, "android");
  return text;
}

export function patchIosFile(rel: string, text: string, config: NativeConfig): string {
  if (rel === "App/App.xcodeproj/project.pbxproj") {
    return text
      .replaceAll(`PRODUCT_BUNDLE_IDENTIFIER = ${TEMPLATE_ID};`, `PRODUCT_BUNDLE_IDENTIFIER = ${quoteSafe(config.iosBundleId)};`)
      .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${quoteSafe(config.versionName)};`)
      .replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${Math.trunc(config.versionCode)};`);
  }
  if (rel === "App/App/Info.plist") {
    const orient = (keys: string[]) => `<array>\n${keys.map((k) => `\t\t<string>${k}</string>`).join("\n")}\n\t</array>`;
    let plist = text
      .replace(/<key>CFBundleDisplayName<\/key>\s*<string>[^<]*<\/string>/, `<key>CFBundleDisplayName</key>\n\t<string>${xmlEscape(config.appName)}</string>`)
      .replace(/(<key>UISupportedInterfaceOrientations<\/key>\s*)<array>[\s\S]*?<\/array>/, `$1${orient(IOS_ORIENTATIONS[config.orientation])}`)
      .replace(
        /(<key>UISupportedInterfaceOrientations~ipad<\/key>\s*)<array>[\s\S]*?<\/array>/,
        `$1${orient(config.orientation === "portrait" ? ["UIInterfaceOrientationPortrait", "UIInterfaceOrientationPortraitUpsideDown"] : IOS_ORIENTATIONS[config.orientation])}`,
      )
      .replace(/<key>UIViewControllerBasedStatusBarAppearance<\/key>\s*<true\/>/, "<key>UIViewControllerBasedStatusBarAppearance</key>\n\t<false/>");
    plist = plist.replace(
      /<\/dict>\s*<\/plist>\s*$/,
      `\t<key>UIStatusBarHidden</key>\n\t<true/>\n\t<key>UIRequiresFullScreen</key>\n\t<true/>\n\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>\n</dict>\n</plist>\n`,
    );
    return plist;
  }
  if (rel === "App/App/capacitor.config.json") return capacitorConfig(config, "ios");
  return text;
}

const BINARY = /\.(png|jpg|jpeg|jar|gif|webp|ico)$/i;

export type ProjectInput = {
  config: NativeConfig;
  web: WebFile[];
  icon: Buffer;
  androidSecrets?: Record<string, Buffer>;
};

function entry(p: string, data: Buffer | string, mode?: number): ArchiveEntry {
  return { path: p, dir: false, data: typeof data === "string" ? Buffer.from(data) : data, mtime: new Date(), mode };
}

function nativeIndex(html: string, config: NativeConfig, platform: "android" | "ios"): string {
  const page = nativeIndexHtml(html);
  return config.services ? injectServicesMeta(page, { ...config.services, platform }) : page;
}

function webEntries(prefix: string, web: WebFile[], config: NativeConfig, platform: "android" | "ios"): ArchiveEntry[] {
  return web.map((f) => entry(`${prefix}/${f.path}`, f.path === "index.html" ? nativeIndex(f.data.toString("utf8"), config, platform) : f.data));
}

export async function androidEntries(input: ProjectInput): Promise<ArchiveEntry[]> {
  const root = path.join(templateRoot(), "template", "android");
  const { config } = input;
  const out: ArchiveEntry[] = [];
  const icons = await androidIcons(input.icon);
  const javaDir = `app/src/main/java/${config.packageId.split(".").join("/")}`;
  for (const rel of await walk(root)) {
    const full = path.join(root, rel);
    const mode = rel === "gradlew" ? 0o755 : undefined;
    const resPath = rel.startsWith("app/src/main/res/") ? rel.slice("app/src/main/res/".length) : null;
    if (resPath && icons[resPath]) {
      out.push(entry(`android/${rel}`, icons[resPath]));
      continue;
    }
    if (resPath && /(^|\/)splash\.png$/.test(resPath)) {
      const sharp = (await import("sharp")).default;
      const meta = await sharp(full).metadata();
      out.push(entry(`android/${rel}`, await splash(input.icon, config.brandColor, meta.width ?? 480, meta.height ?? 320)));
      continue;
    }
    if (rel.endsWith("/MainActivity.java")) {
      const text = (await readFile(full, "utf8")).replace(`package ${TEMPLATE_ID};`, `package ${config.packageId};`);
      out.push(entry(`android/${javaDir}/MainActivity.java`, text));
      continue;
    }
    if (BINARY.test(rel)) {
      out.push(entry(`android/${rel}`, await readFile(full), mode));
      continue;
    }
    const patched = patchAndroidFile(rel, await readFile(full, "utf8"), config);
    if (patched !== null) out.push(entry(`android/${rel}`, patched, mode));
  }
  const shim = path.join(templateRoot(), "template", "web");
  for (const name of ["cordova.js", "cordova_plugins.js"]) out.push(entry(`android/app/src/main/assets/public/${name}`, await readFile(path.join(shim, name))));
  out.push(...webEntries("android/app/src/main/assets/public", input.web, input.config, "android"));
  for (const [name, data] of Object.entries(input.androidSecrets ?? {})) out.push(entry(`android/${name}`, data));
  return out;
}

export async function iosEntries(input: ProjectInput): Promise<ArchiveEntry[]> {
  const root = path.join(templateRoot(), "template", "ios");
  const { config } = input;
  const out: ArchiveEntry[] = [];
  for (const rel of await walk(root)) {
    const full = path.join(root, rel);
    if (rel.endsWith("AppIcon.appiconset/AppIcon-512@2x.png")) {
      out.push(entry(`ios/${rel}`, await resized(input.icon, 1024)));
      continue;
    }
    if (rel.includes("Splash.imageset/") && rel.endsWith(".png")) {
      out.push(entry(`ios/${rel}`, await splash(input.icon, config.brandColor, 2732, 2732)));
      continue;
    }
    if (BINARY.test(rel)) {
      out.push(entry(`ios/${rel}`, await readFile(full)));
      continue;
    }
    out.push(entry(`ios/${rel}`, patchIosFile(rel, await readFile(full, "utf8"), config)));
  }
  const shim = path.join(templateRoot(), "template", "web");
  for (const name of ["cordova.js", "cordova_plugins.js"]) out.push(entry(`ios/App/App/public/${name}`, await readFile(path.join(shim, name))));
  out.push(...webEntries("ios/App/App/public", input.web, input.config, "ios"));
  out.push(entry("ios/ExportOptions.plist", EXPORT_OPTIONS));
  return out;
}

async function rootPackage(): Promise<{ json: string; lock: string }> {
  const root = templateRoot();
  return { json: await readFile(path.join(root, "package.json"), "utf8"), lock: await readFile(path.join(root, "package-lock.json"), "utf8") };
}

function readme(platform: "android" | "ios", config: NativeConfig): string {
  const common = `# ${config.appName} (${platform === "android" ? "Android" : "iOS"} project)

Made with GameSmith. App id: ${platform === "android" ? config.packageId : config.iosBundleId} · version ${config.versionName} (build ${config.versionCode}).

This is a standard Capacitor 9 project. Your game's published build is in www/ and already copied into the native project.

First, once: install Node.js 24 or newer, then in this folder run

    npm install
`;
  if (platform === "android") {
    return `${common}
## Open in Android Studio

Android Studio 2026.1.4 or newer (JDK 21 is bundled).

    npx cap open android      # or open the android/ folder in Android Studio

Run on a phone or emulator with the green Run button.

## Signed release (for Google Play)

GameSmith can build a signed AAB and APK for you from the Ship page. To sign here instead,
create android/keystore.properties (never commit it):

    storeFile=upload.p12
    storeType=pkcs12
    storePassword=...
    keyAlias=upload
    keyPassword=...

and run  cd android && ./gradlew bundleRelease  (output: app/build/outputs/bundle/release/app-release.aab).
Use the same upload key for every update. Turn on Play App Signing in the Play Console so Google
holds the app signing key and a lost upload key can be reset.

## Updating the game

Replace www/ with a new build (GameSmith: Download playable), then  npx cap copy android.
Bump versionCode in android/app/build.gradle for every upload.
`;
  }
  return `${common}
## Build on a Mac

Xcode 27 or newer is required (Capacitor 9). Then:

    npx cap sync ios
    npx cap open ios

In Xcode: select the App target > Signing & Capabilities > pick your team. Run on your iPhone.
To ship: Product > Archive, then Distribute App > App Store Connect.

## No Mac? Build on GitHub Actions

.github/workflows/ios-testflight.yml builds and uploads to TestFlight on a macOS runner.
1. Push this folder to a private GitHub repository.
2. In App Store Connect: create the app with bundle id ${config.iosBundleId}, then Users and Access >
   Integrations > App Store Connect API > generate a key with the App Manager role. Download the .p8 once.
3. Add repository secrets: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8 (the file's contents), APPLE_TEAM_ID.
4. Actions tab > "iOS to TestFlight" > Run workflow. The build appears in TestFlight in a few minutes.

Bump the build number (CURRENT_PROJECT_VERSION in ios/App/App.xcodeproj/project.pbxproj) for every upload.
`;
}

const GITIGNORE = `node_modules/
android/keystore.properties
android/*.p12
*.jks
*.keystore
.DS_Store
`;

export async function projectDownloadEntries(platform: "android" | "ios", input: Omit<ProjectInput, "androidSecrets">): Promise<ArchiveEntry[]> {
  const pkg = await rootPackage();
  const native = platform === "android" ? await androidEntries(input) : await iosEntries(input);
  const files: ArchiveEntry[] = [
    entry("package.json", pkg.json),
    entry("package-lock.json", pkg.lock),
    entry("capacitor.config.json", capacitorConfig(input.config, "root")),
    entry("README.md", readme(platform, input.config)),
    entry(".gitignore", GITIGNORE),
    ...webEntries("www", input.web, input.config, platform),
    ...native,
  ];
  if (platform === "ios") files.push(entry(".github/workflows/ios-testflight.yml", iosWorkflow(input.config.appName)));
  return files;
}
