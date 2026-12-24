import { writeFileSync } from "node:fs";
import { join } from "node:path";

const { kitVersionJson, localKit } = await import("@/lib/server/agent/kit-sync");
const { templateDir } = await import("@/lib/server/agent/playtest/typecheck");
const kit = localKit()!;
writeFileSync(join(templateDir(), "src/kit/version.json"), kitVersionJson(kit.version));
writeFileSync(join(process.cwd(), "lib/server/agent/kit.generated.json"), `${JSON.stringify(kit)}\n`);
console.log(`kit ${kit.version} (${kit.files.length} files)`);
