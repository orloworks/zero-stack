import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { copyNew } from "../../src/installers/shared";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

const write = (root: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), text);
  }
};
// A template slice and an app that already has the same folders, as every app does after create-void and installAuth.
const slice = () => {
  const from = mkTmp("copy-new-from-"), app = mkTmp("copy-new-app-");
  write(from, { "pages/privacy.svelte": "privacy", "src/app/legal.ts": "legal", "top.txt": "top" });
  write(app, { "pages/index.svelte": "home", "src/app/auth.ts": "auth" });
  return { from, app };
};

// The scaffold broke on Bun 1.4 here: cpSync's { force: false, errorOnExist: true } refuses a target folder that exists (Bun 1.3 merged into it).
test("copyNew adds a template slice to the folders an app already has and keeps what is there", () => {
  const { from, app } = slice();
  copyNew(from, app);
  expect(readFileSync(join(app, "pages/privacy.svelte"), "utf8")).toBe("privacy");
  expect(readFileSync(join(app, "src/app/legal.ts"), "utf8")).toBe("legal");
  expect(readFileSync(join(app, "top.txt"), "utf8")).toBe("top");
  expect(readFileSync(join(app, "pages/index.svelte"), "utf8")).toBe("home");
  expect(readFileSync(join(app, "src/app/auth.ts"), "utf8")).toBe("auth");
});

test("copyNew never overwrites: a file the app already has is a hard error that names it, and the file stays", () => {
  const { from, app } = slice();
  write(app, { "src/app/legal.ts": "mine" });
  expect(() => copyNew(from, app)).toThrow(/Anchor "src\/app\/legal\.ts" already exists in the generated app \(create-void@\d/);
  expect(readFileSync(join(app, "src/app/legal.ts"), "utf8")).toBe("mine");
});

test("copyNew leaves out what the filter refuses, a file or a whole folder, and keeps a file's mode", () => {
  const { from, app } = slice();
  write(from, { "scripts/run.sh": "#!/bin/sh\n" });
  chmodSync(join(from, "scripts/run.sh"), 0o755);
  copyNew(from, app, (source) => !source.endsWith("src/app/legal.ts") && !source.endsWith("/pages"));
  expect(existsSync(join(app, "src/app/legal.ts"))).toBe(false);
  expect(readdirSync(join(app, "pages"))).toEqual(["index.svelte"]);
  expect(readFileSync(join(app, "top.txt"), "utf8")).toBe("top");
  expect(statSync(join(app, "scripts/run.sh")).mode & 0o777).toBe(0o755);
});
