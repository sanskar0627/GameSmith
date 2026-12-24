import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "dist/**",
    "sandbox/**/node_modules/**",
    "sandbox/**/dist/**",
    "sandbox/template/files/.vite/**",
    "lib/server/portals/vendor/**",
    ".data/**",
  ]),
]);

export default eslintConfig;
