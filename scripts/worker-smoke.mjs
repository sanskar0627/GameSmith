import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const { chromium } = require("playwright-core");

const chromePath = process.env.PLAYTEST_CHROME_PATH;
const templateDir = process.env.PLAYTEST_TEMPLATE_DIR;
const tsc = join(templateDir ?? "", "node_modules/typescript/bin/tsc");

const fail = (message) => {
  console.error(`worker smoke test failed: ${message}`);
  process.exit(1);
};

if (!chromePath || !existsSync(chromePath)) fail(`no Chrome at PLAYTEST_CHROME_PATH (${chromePath})`);
if (!existsSync(tsc)) fail(`no TypeScript at ${tsc}`);
for (const pkg of ["three", "@types/three", "vite"]) {
  if (!existsSync(join(templateDir, "node_modules", pkg, "package.json"))) fail(`template is missing ${pkg}`);
}
console.log(`tsc ${execFileSync(process.execPath, [tsc, "--version"]).toString().trim()}`);

const glArgs =
  process.env.PLAYTEST_GL === "vulkan"
    ? ["--use-angle=vulkan", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-compositing", "--disable-gpu-rasterization"]
    : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: [...glArgs, "--disable-dev-shm-usage", "--no-sandbox"],
  timeout: 60_000,
});
try {
  const page = await browser.newPage();
  const renderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return null;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
  if (!renderer) fail("Chrome has no WebGL2");
  if (process.env.PLAYTEST_GL === "vulkan" && !/llvmpipe/i.test(renderer)) fail(`PLAYTEST_GL=vulkan but WebGL runs on ${renderer}, not lavapipe`);
  console.log(`chrome ${browser.version()} webgl ${renderer}`);
} finally {
  await browser.close();
}
