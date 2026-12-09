import { expect, test } from "bun:test";
import { join } from "node:path";
import { openDb } from "../../scripts/gate/harness";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

test("openDb waits for a file that is not there yet", async () => {
  const file = join(mkTmp("zs-open-db-"), "late.sqlite");
  // openDb sleeps synchronously, so the file has to come from another process.
  const late = Bun.spawn(["sh", "-c", 'sleep 0.5 && : > "$1"', "sh", file]);
  const db = openDb(file, { readonly: true }, 50);
  db.close();
  expect(await late.exited).toBe(0);
});

test("openDb gives up after its tries and says what is on disk", () => {
  const dir = mkTmp("zs-open-db-");
  expect(() => openDb(join(dir, "gone.sqlite"), { readonly: true }, 2)).toThrow(/^unable to open database file after 2 tries: .*gone\.sqlite \(it is missing; beside it: nothing\)$/);
});
