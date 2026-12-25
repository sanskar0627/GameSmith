import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { readTemplates } = await import("@/lib/server/agent/templates");
const { templateDir } = await import("@/lib/server/agent/playtest/typecheck");
const filesDir = templateDir();
const bundle = readTemplates(filesDir);
for (const t of bundle.templates) {
  const themePath = join(filesDir, "templates", t.id, "src/game/theme.ts");
  const mod = (await import(pathToFileURL(themePath).href)) as { THEME?: Record<string, unknown> };
  if (mod.THEME) t.themeDefaults = JSON.parse(JSON.stringify(mod.THEME)) as Record<string, unknown>;
}
writeFileSync(join(process.cwd(), "lib/server/agent/templates.generated.json"), `${JSON.stringify(bundle)}\n`);
for (const t of bundle.templates) console.log(`${t.id} ${t.version} (${t.files.length} files)`);
