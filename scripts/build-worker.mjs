/**
 * Bundles the agent worker and the migration script for the production
 * image (Dockerfile.worker): one ESM file each, all dependencies inlined, so
 * the runtime image needs no node_modules and no TypeScript loader.
 *
 *   node scripts/build-worker.mjs        -> dist/worker.mjs, dist/migrate.mjs
 */
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// Bundled CommonJS dependencies expect require/__dirname, which ESM lacks.
const banner = [
  "import { createRequire as __gsCreateRequire } from 'node:module';",
  "import { fileURLToPath as __gsFileURLToPath } from 'node:url';",
  "import { dirname as __gsDirname } from 'node:path';",
  "const require = __gsCreateRequire(import.meta.url);",
  "const __filename = __gsFileURLToPath(import.meta.url);",
  "const __dirname = __gsDirname(__filename);",
].join("\n");

const started = performance.now();
const result = await build({
  absWorkingDir: root,
  entryPoints: { worker: "worker/main.mts", migrate: "scripts/migrate.mts" },
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // server-only modules load outside Next under this condition (same as `npm run worker`).
  conditions: ["react-server"],
  alias: { "@": root.replace(/\/$/, "") },
  // Native (sharp) or browser-driving (playwright-core) packages are installed in the image instead.
  external: ["sharp", "playwright-core"],
  banner: { js: banner },
  minifySyntax: true,
  minifyWhitespace: true,
  sourcemap: "linked",
  sourcesContent: false,
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});

for (const [file, info] of Object.entries(result.metafile.outputs)) {
  if (file.endsWith(".mjs")) console.log(`${file}  ${(info.bytes / 1024 / 1024).toFixed(2)} MB`);
}
console.log(`built in ${Math.round(performance.now() - started)} ms`);
