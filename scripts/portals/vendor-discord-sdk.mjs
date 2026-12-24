import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = process.argv[2] ?? "2.5.0";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(root, "lib/server/portals/vendor");
const work = mkdtempSync(path.join(tmpdir(), "discord-sdk-"));

try {
  writeFileSync(path.join(work, "package.json"), JSON.stringify({ name: "vendor", private: true }));
  execFileSync("npm", ["install", `@discord/embedded-app-sdk@${VERSION}`, "--no-audit", "--no-fund", "--ignore-scripts"], { cwd: work, stdio: "inherit" });
  writeFileSync(
    path.join(work, "entry.mjs"),
    'import { DiscordSDK, patchUrlMappings } from "@discord/embedded-app-sdk";\nwindow.GameSmithDiscord = { DiscordSDK, patchUrlMappings };\n',
  );
  execFileSync(
    path.join(root, "node_modules/.bin/esbuild"),
    ["entry.mjs", "--bundle", "--minify", "--format=iife", "--legal-comments=none", "--target=es2020", `--outfile=${path.join(out, "discord-sdk.js")}`],
    { cwd: work, stdio: "inherit" },
  );
  const modules = path.join(work, "node_modules");
  const names = ["@discord/embedded-app-sdk", ...readdirSync(modules).filter((n) => !n.startsWith(".") && !n.startsWith("@"))];
  const licenses = names
    .map((name) => {
      const dir = path.join(modules, name);
      const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
      if (!file) return null;
      const version = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version;
      return `${name}@${version}\n\n${readFileSync(path.join(dir, file), "utf8").trim()}\n`;
    })
    .filter(Boolean);
  writeFileSync(path.join(out, "discord-sdk.LICENSES.txt"), `${licenses.join("\n----------------------------------------\n\n")}`);
  writeFileSync(path.join(out, "discord-sdk.version"), `${VERSION}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
