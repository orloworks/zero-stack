import { expect, test } from "bun:test";
import { paddedRows } from "../../scripts/gate/checks/agents-format";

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
