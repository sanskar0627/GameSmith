import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Bundled worker and migration script (scripts/build-worker.mjs).
    "dist/**",
    // Sandbox packages have their own dependencies and build output.
    "sandbox/**/node_modules/**",
    "sandbox/**/dist/**",
    "sandbox/template/files/.vite/**",
    "lib/server/portals/vendor/**",
    ".data/**",
  ]),
]);

export default eslintConfig;
