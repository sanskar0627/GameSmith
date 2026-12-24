import "server-only";

import { join, posix } from "node:path";

import { templateDir } from "./playtest/typecheck";

/**
 * Fast compile guard, run after every write or edit (milliseconds, no tsc
 * process): syntax errors in the changed file, relative imports that point
 * at files that don't exist, names imported that the target module doesn't
 * export, and other files that import a name the change removed. The full
 * strict type check still runs at checkpoint; this catches the classic
 * "edited main.ts and broke an import" at the edit, while the model still
 * has the file in mind.
 *
 * TypeScript is loaded at runtime from the playtest toolchain (the template's
 * node_modules, same version the sandbox uses) or the app's own install; if
 * neither exists the check is skipped.
 */

import type * as ts from "typescript";

type TS = typeof ts;

let loaded: TS | null | undefined;
export function loadTypescript(): TS | null {
  if (loaded !== undefined) return loaded;
  // getBuiltinModule keeps bundlers from trying to bundle the compiler.
  const { createRequire } = process.getBuiltinModule("node:module") as typeof import("node:module");
  const require = createRequire(join(process.cwd(), "package.json"));
  for (const id of [join(templateDir(), "node_modules/typescript"), "typescript"]) {
    try {
      loaded = require(id) as TS;
      return loaded;
    } catch {
      // try the next one
    }
  }
  loaded = null;
  return null;
}

const CODE = /\.(ts|tsx|mts|js|mjs)$/;

export type FastCheck = { errors: string[]; skipped?: string; durationMs: number };

type ModuleInfo = {
  imports: { spec: string; names: string[]; line: number }[];
  exports: Set<string>;
  reexports: string[];
};

function moduleInfo(ts: TS, path: string, content: string): ModuleInfo {
  const sf = ts.createSourceFile(path, content, ts.ScriptTarget.ES2022, false, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const info: ModuleInfo = { imports: [], exports: new Set(), reexports: [] };
  const exported = (node: ts.Node) => !!(ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Export);
  const isDefault = (node: ts.Node) => !!(ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Default);
  for (const st of sf.statements) {
    const line = sf.getLineAndCharacterOfPosition(st.getStart(sf)).line + 1;
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const names: string[] = [];
      const clause = st.importClause;
      if (clause?.name) names.push("default");
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) names.push((el.propertyName ?? el.name).text);
      }
      info.imports.push({ spec: st.moduleSpecifier.text, names, line });
    } else if (ts.isExportDeclaration(st)) {
      const spec = st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
      if (!st.exportClause) {
        if (spec) info.reexports.push(spec);
      } else if (ts.isNamespaceExport(st.exportClause)) {
        info.exports.add(st.exportClause.name.text);
      } else {
        const names: string[] = [];
        for (const el of st.exportClause.elements) {
          info.exports.add(el.name.text);
          names.push((el.propertyName ?? el.name).text);
        }
        if (spec) info.imports.push({ spec, names, line });
      }
    } else if (ts.isExportAssignment(st)) {
      info.exports.add("default");
    } else if (ts.isVariableStatement(st) && exported(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) info.exports.add(d.name.text);
    } else if (
      (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st) || ts.isModuleDeclaration(st)) &&
      exported(st)
    ) {
      if (isDefault(st)) info.exports.add("default");
      else if (st.name && ts.isIdentifier(st.name)) info.exports.add(st.name.text);
    }
  }
  return info;
}

/** The workspace file a relative import points at, or null. */
export function resolveImport(from: string, spec: string, exists: (path: string) => boolean): string | null {
  if (!spec.startsWith(".")) return null;
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  const stem = base.replace(/\.(js|mjs|jsx)$/, "");
  for (const candidate of [base, `${stem}.ts`, `${stem}.tsx`, `${stem}.js`, `${base}/index.ts`, `${base}/index.js`]) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

/** Syntax errors only (transpile diagnostics), as "line N: message". */
function syntaxErrors(ts: TS, path: string, content: string): string[] {
  const out = ts.transpileModule(content, {
    fileName: path,
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, isolatedModules: false },
  });
  return (out.diagnostics ?? []).slice(0, 5).map((d) => {
    const line = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
    return `${path}${line ? `:${line}` : ""} syntax: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
  });
}

/**
 * Checks one changed file against the rest of the project. `sources` holds
 * every code file's current content (path -> text), the changed one
 * included (or absent when it was deleted). Pure apart from the compiler.
 */
export function fastCheck(changed: string, sources: Map<string, string>): FastCheck {
  const started = Date.now();
  if (!CODE.test(changed)) return { errors: [], durationMs: 0 };
  const ts = loadTypescript();
  if (!ts) return { errors: [], skipped: "TypeScript is not installed", durationMs: 0 };

  const infos = new Map<string, ModuleInfo>();
  const info = (path: string) => {
    let i = infos.get(path);
    if (!i) {
      i = moduleInfo(ts, path, sources.get(path) ?? "");
      infos.set(path, i);
    }
    return i;
  };
  const exists = (path: string) => sources.has(path);
  const exportsOf = (path: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(path)) return new Set();
    seen.add(path);
    const i = info(path);
    const all = new Set(i.exports);
    for (const spec of i.reexports) {
      const target = resolveImport(path, spec, exists);
      if (target) for (const name of exportsOf(target, seen)) all.add(name);
    }
    return all;
  };
  const importErrors = (path: string, onlyFrom?: string): string[] => {
    const errors: string[] = [];
    for (const imp of info(path).imports) {
      if (!imp.spec.startsWith(".")) continue;
      const target = resolveImport(path, imp.spec, exists);
      if (onlyFrom && target !== onlyFrom) continue;
      if (!target) {
        errors.push(`${path}:${imp.line} imports "${imp.spec}", which doesn't exist`);
        continue;
      }
      const names = exportsOf(target);
      const missing = imp.names.filter((n) => !names.has(n));
      if (missing.length) errors.push(`${path}:${imp.line} imports ${missing.map((n) => `"${n}"`).join(", ")} from "${imp.spec}", which doesn't export ${missing.length > 1 ? "them" : "it"}`);
    }
    return errors;
  };

  const errors: string[] = [];
  const content = sources.get(changed);
  if (content !== undefined) {
    errors.push(...syntaxErrors(ts, changed, content));
    errors.push(...importErrors(changed));
  }
  // Files that import the changed one (a removed or renamed export, or a deleted file).
  const existedOrExists = (path: string) => path === changed || sources.has(path);
  for (const path of sources.keys()) {
    if (path === changed || !CODE.test(path) || path.startsWith("src/kit/")) continue;
    const imports = info(path).imports.filter((imp) => resolveImport(path, imp.spec, existedOrExists) === changed);
    if (!imports.length) continue;
    if (content === undefined) {
      for (const imp of imports) errors.push(`${path}:${imp.line} imports "${imp.spec}", which was deleted`);
    } else {
      errors.push(...importErrors(path, changed));
    }
  }
  return { errors: errors.slice(0, 8), durationMs: Date.now() - started };
}

/** Outline of a module: exported declarations and public class members, one per line. Pure. */
export function outline(path: string, content: string): string[] {
  const ts = loadTypescript();
  if (!ts) return [];
  const sf = ts.createSourceFile(path, content, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const lines: string[] = [];
  const sig = (node: ts.Node) =>
    node
      .getText(sf)
      .split("{")[0]!
      .replace(/\s+/g, " ")
      .replace(/^export (default )?(declare )?/, "")
      .trim()
      .slice(0, 160);
  const exported = (node: ts.Node) => !!(ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Export);
  for (const st of sf.statements) {
    if (ts.isClassDeclaration(st) && exported(st)) {
      lines.push(`class ${st.name?.text ?? "default"}`);
      for (const m of st.members) {
        const flags = ts.getCombinedModifierFlags(m as ts.Declaration);
        if (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) continue;
        if (m.name && ts.isPrivateIdentifier(m.name)) continue;
        if (ts.isMethodDeclaration(m) || ts.isConstructorDeclaration(m) || ts.isGetAccessor(m) || ts.isSetAccessor(m)) lines.push(`  ${sig(m)}`);
        else if (ts.isPropertyDeclaration(m)) lines.push(`  ${m.getText(sf).split("=")[0]!.replace(/\s+/g, " ").replace(/;$/, "").trim().slice(0, 120)}`);
      }
    } else if ((ts.isFunctionDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isEnumDeclaration(st)) && exported(st)) {
      lines.push(sig(st));
    } else if (ts.isTypeAliasDeclaration(st) && exported(st)) {
      const text = st.getText(sf).replace(/\s+/g, " ").replace(/^export /, "");
      lines.push(text.length > 160 ? `${text.slice(0, 157)}...` : text);
    } else if (ts.isVariableStatement(st) && exported(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const type = d.type ? `: ${d.type.getText(sf).replace(/\s+/g, " ").slice(0, 100)}` : d.initializer && ts.isArrowFunction(d.initializer) ? ` = ${sig(d.initializer)}` : "";
        lines.push(`const ${d.name.text}${type}`);
      }
    }
  }
  return lines;
}
