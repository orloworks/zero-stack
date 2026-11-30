import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { emptyLists } from "../../scripts/gate/checks/emptied";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

// A builder reading a gate log later must see how the run ended, so the gate's last line is always exit=N.
test("a failing gate ends its output with exit=1", () => {
  const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "../../scripts/gate.ts"), "--framework", "nope"], { stdout: "pipe", stderr: "pipe" });
  expect(r.exitCode).toBe(1);
  expect(r.stdout.toString().trimEnd().split("\n").at(-1)).toBe("exit=1");
}, 30_000);

const write = (app: string, file: string, text: string) => {
  mkdirSync(join(app, "src/app"), { recursive: true });
  writeFileSync(join(app, file), text);
};

test("emptyLists empties every declared list and skips files the app lacks", async () => {
  const app = mkTmp("zs-emptied-");
  write(app, "src/app/features.ts", 'export const FEATURES = ["a"] as const;\nexport const PLAN_FEATURES: X = {\n  a: ["pro"],\n};\n');
  write(app, "src/app/lists.ts", 'export const LISTS = [{ name: "n", label: "N", description: "D." }] as const satisfies readonly ListDecl[];\n');
  expect(emptyLists(app)).toEqual(["FEATURES", "PLAN_FEATURES", "LISTS"]);
  expect(await Bun.file(join(app, "src/app/features.ts")).text()).toBe("export const FEATURES = [] as const;\nexport const PLAN_FEATURES: X = {};\n");
  expect(await Bun.file(join(app, "src/app/lists.ts")).text()).toContain("export const LISTS = [] as const satisfies");
});

test("emptyLists throws when a declaration it expects is missing, rather than passing for nothing", () => {
  const app = mkTmp("zs-emptied-");
  write(app, "src/app/plans.ts", "export const PLANS = makePlans();\n");
  expect(() => emptyLists(app)).toThrow("could not empty PLANS");
});
