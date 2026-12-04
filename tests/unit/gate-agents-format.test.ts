import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as format from "../../scripts/gate/checks/agents-format";
import { agentsFormatCheck, paddedRows } from "../../scripts/gate/checks/agents-format";
import { scaffoldChecks } from "../../scripts/gate/checks/static";
import type { Ctx } from "../../scripts/gate/shared";
import { TRUSTED_DEPENDENCIES } from "../../src/versions";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

// What `vp check --fix` writes for the same table (the padded form), and what the scaffold writes (#220).
const PADDED = ["| Task     | Skill                  |", "| -------- | ---------------------- |", "| deploy   | migrate-vite-cloudflare |"].join("\n");
const UNPADDED = ["| Task | Skill |", "| --- | --- |", "| deploy | migrate-vite-cloudflare |"].join("\n");

test("paddedRows flags a formatter-padded table (positive control, #220)", () => {
  expect(paddedRows(PADDED)).toHaveLength(2); // the dashed delimiter row carries no spaces
  expect(paddedRows(`intro\n\n  ${PADDED}\n`)).toHaveLength(2); // an indented table
});

test("paddedRows passes an unpadded table, prose with a pipe, and code with runs of spaces (#220)", () => {
  expect(paddedRows(UNPADDED)).toEqual([]);
  expect(paddedRows("Use a | b to pipe.\n\n```ts\nconst x   = 1;\n```\n")).toEqual([]);
  expect(paddedRows("| a  | b |\n| --- | --- |")).toEqual([]); // two spaces is not formatter padding
});

// #227: a CLAUDE.md that does not import AGENTS.md hides the app's rules from Claude Code. Read through the namespace, so a missing export is a red test, not a load error.
const claudeImportCheck = (format as unknown as { claudeImportCheck?: (app: string) => void }).claudeImportCheck;
const check = (app: string) => {
  if (typeof claudeImportCheck !== "function") throw new Error("claudeImportCheck is not exported by agents-format");
  claudeImportCheck(app);
};
const appWith = (claude: string | null) => {
  const app = join(mkTmp("zs-claude-"), "app");
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "AGENTS.md"), "# Void\n");
  if (claude !== null) writeFileSync(join(app, "CLAUDE.md"), claude);
  return app;
};
// What the check throws, or null when it returns.
const thrown = (f: () => void): string | null => {
  try {
    f();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

// Claude Code's memory docs: an unquoted @path anywhere in prose imports that file (relative to the CLAUDE.md); fenced code and inline code spans are not read.
test.each([
  ["a first-line import", "@AGENTS.md\n"],
  ["a comment, then the import", "<!-- why -->\n@AGENTS.md\n\n# Mine\n"],
  ["a later inline relative import", "# Mine\n\nRead @./AGENTS.md before you start.\n"],
  ["CRLF and trailing whitespace", "# Mine  \r\n\r\n@AGENTS.md \t\r\nlast line"],
])("#227 claudeImportCheck returns for a CLAUDE.md with the import (%s)", (_name, text) => {
  expect(thrown(() => check(appWith(text)))).toBeNull();
});

test("#227 claudeImportCheck returns when there is no CLAUDE.md", () => {
  expect(thrown(() => check(appWith(null)))).toBeNull();
});

test.each([
  ["an unrelated file", "# Notes\n\nSome rules.\n"],
  ["an empty file", ""],
  ["the import only inside an inline code span", "Never write `@AGENTS.md` here.\n"],
  ["the import only inside a fenced code block", "```md\n@AGENTS.md\n```\n"],
  ["a CRLF file with the import only in a fence", "# Mine\r\n\r\n```\r\n@AGENTS.md\r\n```\r\n"],
])("#227 claudeImportCheck fails for a CLAUDE.md without the import (%s), naming the file and the line to add", (_name, text) => {
  const message = thrown(() => check(appWith(text)));
  expect(message).not.toBeNull();
  expect(message).toContain("CLAUDE.md");
  expect(message).toContain("@AGENTS.md");
});

// The scaffold-time seam: scaffoldChecks runs on every permutation right after the scaffold.
const scaffolded = (claude: string | null) => {
  const app = appWith(claude);
  writeFileSync(join(app, "package.json"), JSON.stringify({ trustedDependencies: TRUSTED_DEPENDENCIES }));
  const config = { name: "app", framework: "react", tailwind: false, shadcn: false, zodRpc: false, auth: false };
  return { config, app } as unknown as Ctx;
};

test("#227 scaffoldChecks fails on a CLAUDE.md without the import, and passes with it (positive control)", () => {
  expect(thrown(() => scaffoldChecks(scaffolded("@AGENTS.md\n")))).toBeNull();
  const message = thrown(() => scaffoldChecks(scaffolded("# Notes\n")));
  expect(message).not.toBeNull();
  expect(message).toContain("CLAUDE.md");
  expect(message).toContain("@AGENTS.md");
});

// The formatter seam: a fake `vp` stands in for the app's own, so no install is needed. `vp check --fix` is the step that may rewrite files.
const fakeVp = (fixWrites: string | null) => {
  const bin = join(mkTmp("zs-vp-"), "vp");
  const fix = fixWrites === null ? "" : `if [ "$1" = check ] && [ "$2" = --fix ]; then printf '%s' '${fixWrites}' > CLAUDE.md; fi\n`;
  writeFileSync(bin, `#!/bin/sh\n${fix}exit 0\n`);
  chmodSync(bin, 0o755);
  return bin;
};

test("#227 the check after vp check --fix passes when the formatter leaves CLAUDE.md alone (positive control)", async () => {
  const app = appWith("@AGENTS.md\n");
  await agentsFormatCheck({ app, vp: fakeVp(null) } as unknown as Ctx);
});

test("#227 the check after vp check --fix fails when the formatter drops the import from CLAUDE.md", async () => {
  const app = appWith("@AGENTS.md\n");
  const failure = await agentsFormatCheck({ app, vp: fakeVp("# rewritten by the formatter\n") } as unknown as Ctx).then(() => null, (e: Error) => e.message);
  expect(failure).not.toBeNull();
  expect(failure).toContain("CLAUDE.md");
  expect(failure).toContain("@AGENTS.md");
});
