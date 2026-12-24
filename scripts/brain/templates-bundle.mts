/** Writes lib/server/agent/templates.generated.json from sandbox/template/files/templates (run after editing a template). */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const { readTemplates } = await import("@/lib/server/agent/templates");
const { templateDir } = await import("@/lib/server/agent/playtest/typecheck");
const bundle = readTemplates(templateDir());
writeFileSync(join(process.cwd(), "lib/server/agent/templates.generated.json"), `${JSON.stringify(bundle)}\n`);
for (const t of bundle.templates) console.log(`${t.id} ${t.version} (${t.files.length} files)`);
