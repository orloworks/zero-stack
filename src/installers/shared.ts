import { appendFileSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { anchorError, editFile, replaceAnchor } from "../anchor";

// Adds the template folder `from` to the app folder `to`, into the folders the app already has, and never over a file: a file the app already has
// is a hard error. `filter` gets each source path (a file or a folder) and false leaves it out.
// Not cpSync with { force: false, errorOnExist: true }: Bun 1.4 and Node 26 refuse a target folder that exists (ERR_FS_CP_EEXIST), where Bun 1.3
// merged into it and refused only a file (docs/facts.md).
export function copyNew(from: string, to: string, filter: (source: string) => boolean = () => true): void {
  const walk = (rel: string): void => {
    mkdirSync(join(to, rel), { recursive: true });
    for (const e of readdirSync(join(from, rel), { withFileTypes: true })) {
      const path = join(rel, e.name);
      if (!filter(join(from, path))) continue;
      if (e.isDirectory()) { walk(path); continue; }
      try {
        copyFileSync(join(from, path), join(to, path), constants.COPYFILE_EXCL);
      } catch (err) {
        throw (err as NodeJS.ErrnoException).code === "EEXIST" ? anchorError(path, "the generated app", "already exists") : err;
      }
    }
  };
  walk("");
}

// Appends `line` to dir/.gitignore once, on its own line.
export function ignoreLine(dir: string, line: string): void {
  const gi = join(dir, ".gitignore");
  const lines = existsSync(gi) ? readFileSync(gi, "utf8").split("\n") : [];
  if (!lines.includes(line)) appendFileSync(gi, (lines.at(-1) === "" || !lines.length ? "" : "\n") + line + "\n");
}

// Void's generated mappings (.void/tsconfig.json). A `paths` entry in tsconfig.json replaces them
// (Void auth docs), so they are written whenever we create `paths`.
const VOID_PATHS = {
  "void/db": ["./.void/db.d.ts"],
  "@schema": ["./db/schema.ts"],
  "@schema/*": ["./db/schema/*"],
  "void/routes": ["./.void/routes.d.ts"],
};

// Adds `extra` mappings to tsconfig.json by anchored edit, creating `paths` (with Void's four) if absent.
export function addPaths(dir: string, extra: Record<string, string[]>): void {
  const entries = (m: object) => Object.entries(m).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n");
  const f = "tsconfig.json";
  editFile(dir, f, (s) => {
    if (s.includes('"paths": {')) {
      // an empty `"paths": {}` must not leave a trailing comma
      const empty = /"paths":\s*\{\s*\}/;
      return empty.test(s) ? s.replace(empty, () => `"paths": {\n${entries(extra)}\n}`) : replaceAnchor(s, '"paths": {', `"paths": {\n${entries(extra)},`, f);
    }
    const paths = `"paths": {\n${entries({ ...VOID_PATHS, ...extra })}\n}`;
    const empty = /"compilerOptions":\s*\{\s*\}/;
    return empty.test(s)
      ? s.replace(empty, () => `"compilerOptions": {\n${paths}\n}`)
      : replaceAnchor(s, '"compilerOptions": {', `"compilerOptions": {\n${paths},`, f);
  });
}
