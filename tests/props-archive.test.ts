import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { gunzipSync } from "node:zlib";

import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";

import { ArchiveError, archiveName, readTar, safeEntryPath, writeTarGz, writeZip, type ArchiveEntry } from "@/lib/server/sandbox/archive";

const segment = fc
  .array(fc.constantFrom("a", "b", "Z", "0", "-", "_", ".", "é", "ß", "日", "😀", " "), { minLength: 1, maxLength: 40 })
  .map((c) => c.join(""))
  .filter((s) => s !== "." && s !== ".." && s.trim() === s && s.length > 0);
const entryPath = fc.array(segment, { minLength: 1, maxLength: 7 }).map((parts) => parts.join("/"));
const files = fc.uniqueArray(fc.record({ path: entryPath, data: fc.uint8Array({ maxLength: 700 }) }), { selector: (f) => f.path, maxLength: 12 }).filter((list) =>
  list.every((a) => list.every((b) => a === b || !b.path.startsWith(`${a.path}/`))),
);

const scratch = mkdtempSync(join(tmpdir(), "gs-props-archive-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const entries = (list: { path: string; data: Uint8Array }[]): ArchiveEntry[] =>
  list.map((f) => ({ path: f.path, dir: false, data: Buffer.from(f.data), mtime: new Date(1_700_000_000_000) }));

describe("tar properties", () => {
  it("what writeTarGz writes, readTar reads back exactly, however long the path", async () => {
    await fc.assert(
      fc.property(files, (list) => {
        const back = readTar(gunzipSync(writeTarGz(entries(list))));
        expect(back.map((e) => e.path)).toEqual(list.map((f) => f.path));
        back.forEach((e, i) => expect(Buffer.compare(e.data, Buffer.from(list[i]!.data))).toBe(0));
      }),
      { numRuns: 600 },
    );
  });

  it("long unicode paths round trip through the ustar prefix field", () => {
    const deep = `${"日本語のフォルダ".repeat(3)}/${"ü".repeat(30)}/${"é".repeat(20)}/${"x".repeat(60)}.ts`;
    const back = readTar(gunzipSync(writeTarGz(entries([{ path: deep, data: new Uint8Array([1, 2, 3]) }]))));
    expect(back.map((e) => e.path)).toEqual([deep]);
    const huge = `${"ü".repeat(120)}/${"日".repeat(90)}.ts`;
    expect(readTar(gunzipSync(writeTarGz(entries([{ path: huge, data: new Uint8Array([9]) }])))).map((e) => e.path)).toEqual([huge]);
    const tarBin = execFileSync("tar", ["--quoting-style=literal", "-tzf", "-"], { input: writeTarGz(entries([{ path: deep, data: new Uint8Array([1]) }, { path: huge, data: new Uint8Array([2]) }])), encoding: "utf8" });
    expect(tarBin.trim().split("\n")).toEqual([deep, huge]);
  });

  it("readTar survives arbitrary bytes and only throws ArchiveError", async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 3000 }), (bytes) => {
        try {
          for (const e of readTar(Buffer.from(bytes))) expect(safeEntryPath(e.path)).toBe(e.path);
        } catch (error) {
          expect(error).toBeInstanceOf(ArchiveError);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it("safeEntryPath never lets a name escape the extraction folder", async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.string({ unit: "binary", maxLength: 40 }), fc.array(fc.constantFrom("..", ".", "", "a", "/", "\\", "\0", "b"), { maxLength: 8 }).map((p) => p.join("/"))), (raw) => {
        const safe = safeEntryPath(raw);
        if (safe === null) return;
        const joined = posix.join("/root/x", safe);
        expect(joined.startsWith("/root/x/")).toBe(true);
        expect(safe.split("/")).not.toContain("..");
        expect(safe.includes("\0")).toBe(false);
      }),
      { numRuns: 3000 },
    );
  });

  it("symlink, hardlink and device entries are skipped", () => {
    const header = (name: string, type: string, linkname = "") => {
      const h = Buffer.alloc(512);
      h.write(name, 0, 100, "utf8");
      h.write("0000644\0", 100);
      h.write("00000000000\0", 124);
      h.write("00000000000\0", 136);
      h.write(type, 156);
      h.write(linkname, 157, 100, "utf8");
      h.write("ustar\0", 257);
      return h;
    };
    const tar = Buffer.concat([header("evil", "2", "/etc/passwd"), header("hard", "1", "/etc/shadow"), header("dev", "3"), header("fifo", "6"), Buffer.alloc(1024)]);
    expect(readTar(tar)).toEqual([]);
  });

  it("a size field larger than the archive is reported as truncated", () => {
    const h = Buffer.alloc(512);
    h.write("big", 0);
    h.write("77777777777\0", 124);
    h.write("0", 156);
    expect(() => readTar(Buffer.concat([h, Buffer.alloc(1024)]))).toThrow(ArchiveError);
  });
});

function pythonZipCheck(zip: Buffer): { names: string[]; bad: string | null; data: Record<string, string> } {
  const file = join(scratch, `z${Math.random().toString(36).slice(2)}.zip`);
  writeFileSync(file, zip);
  const script =
    "import zipfile,sys,json,base64\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({'names':z.namelist(),'bad':z.testzip(),'data':{n:base64.b64encode(z.read(n)).decode() for n in z.namelist() if not n.endswith('/')}}))";
  try {
    return JSON.parse(execFileSync("python3", ["-I", "-c", script, file], { encoding: "utf8" }));
  } finally {
    rmSync(file, { force: true });
  }
}

describe("zip properties", () => {
  it("writeZip output opens in a real zip reader with the same names, bytes and CRCs", async () => {
    await fc.assert(
      fc.property(files, fc.option(fc.stringMatching(/^[a-z0-9-]{1,12}$/), { nil: undefined }), (list, root) => {
        const zip = writeZip(entries(list), root);
        const out = pythonZipCheck(zip);
        const prefix = root ? `${root}/` : "";
        expect(out.bad).toBeNull();
        expect(out.names).toEqual([...(root ? [prefix] : []), ...list.map((f) => `${prefix}${f.path}`)]);
        for (const f of list) expect(Buffer.from(out.data[`${prefix}${f.path}`]!, "base64").equals(Buffer.from(f.data))).toBe(true);
      }),
      { numRuns: 60 },
    );
  });

  it("archiveName always gives a short, safe slug", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 200 }), (title) => {
        const name = archiveName(title);
        expect(name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        expect(name.length).toBeLessThanOrEqual(60);
      }),
      { numRuns: 3000 },
    );
  });
});
