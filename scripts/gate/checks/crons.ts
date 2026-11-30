// Module 6d: the daily cleanup jobs (#164), svelte with --marketing or a file sweep (--storage where a user can be deleted). Seeds rows the jobs must remove and rows they must keep straight in the app database (and, with the
// orphan sweep, one file whose user row is deleted and one whose user stays), triggers the jobs' expression through Void's dev endpoint with the dev trigger token,
// checks what is left, then triggers again and checks nothing more went.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { authHelpers, type Ctx, GATE_PW } from "../shared";
import { seedSubscriber } from "./marketing";

const CRON = "0 4 * * *";
const DAY = 24 * 60 * 60 * 1000;

export async function cronsChecks(ctx: Ctx): Promise<void> {
  const { config, app, h } = ctx;
  const sweep = !!config.storage && (config.accountDeletion || config.admin);
  if (config.framework !== "svelte" || !(config.marketing || sweep)) return;
  const check = (ok: unknown, what: string) => { if (!ok) throw new Error(`crons: ${what}`); };
  // The stats module leaves the dev server on its own admin list; the sweep makes users, so it starts from the scaffolded .env for them to sign up as the harness expects.
  const b = sweep ? await h.restart(readFileSync(join(app, ".env"), "utf8"), {}) : h.address;
  const ts = Date.now();

  const stale = `cron-stale-${ts}@example.com`, fresh = `cron-fresh-${ts}@example.com`;
  if (config.marketing) {
    seedSubscriber(h, stale, "pending");
    seedSubscriber(h, fresh, "pending");
    h.withDb("consent", (d) => d.run("UPDATE consent SET requested_at = ? WHERE subscriber_id = (SELECT id FROM subscriber WHERE email = ?)", [ts - 8 * DAY, stale]));
  }
  const subscribers = () => h.withDb("consent", (d) => (d.query("SELECT email FROM subscriber WHERE email IN (?, ?) ORDER BY email").all(stale, fresh) as { email: string }[]).map((r) => r.email), { readonly: true });

  const keeper = `cron-keeper-${ts}@example.com`, leaver = `cron-leaver-${ts}@example.com`;
  let kept = "", orphan = "";
  if (sweep) {
    for (const [address, name] of [[keeper, "kept.txt"], [leaver, "orphan.txt"]] as const) {
      const cookie = await h.makeUser(address, { password: GATE_PW, base: b, requireSignIn: true });
      const put = await fetch(`${b}/api/files/${name}`, { method: "PUT", body: name, headers: { cookie, "content-type": "text/plain" } });
      check(put.status === 201, `upload of ${name} -> ${put.status}`);
    }
    kept = `users/${h.idOf(keeper)}/kept.txt`;
    // The leaver's row goes behind the app's back (no purge), as a crash after the delete would leave it.
    orphan = `users/${h.onUser(leaver, "DELETE FROM session WHERE userId = ?").id}/orphan.txt`;
    h.onUser(leaver, "DELETE FROM account WHERE userId = ?");
    h.onUser(leaver, "DELETE FROM user WHERE id = ?");
  }
  const files = () => authHelpers(h).r2Keys().filter((k) => k === kept || k === orphan).sort();

  const trigger = async () => {
    const token = readFileSync(join(app, ".void/dev-trigger-token"), "utf8").trim();
    const r = await fetch(`${b}/__void/scheduled`, { method: "POST", headers: { "content-type": "application/json", "x-void-dev-trigger": token }, body: JSON.stringify({ cron: CRON, scheduledTime: Date.now() }) });
    const body = await r.text();
    check(r.status === 200 && JSON.parse(body).ok === true, `POST /__void/scheduled -> ${r.status} ${body}`);
  };
  const expected = () => {
    if (config.marketing) check(JSON.stringify(subscribers()) === JSON.stringify([fresh]), `subscribers left: ${JSON.stringify(subscribers())}, expected only the fresh pending one`);
    if (sweep) check(JSON.stringify(files()) === JSON.stringify([kept]), `files left: ${JSON.stringify(files())}, expected only the file whose user exists`);
  };
  const seeded = { subscribers: config.marketing ? subscribers() : [], files: sweep ? files() : [] };
  check(seeded.subscribers.length === (config.marketing ? 2 : 0) && seeded.files.length === (sweep ? 2 : 0), `the seeded rows and files are not all there before the jobs run: ${JSON.stringify(seeded)}`);
  const unauthorized = await fetch(`${b}/__void/scheduled`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cron: CRON, scheduledTime: Date.now() }) });
  check(unauthorized.status === 401 && JSON.stringify({ subscribers: config.marketing ? subscribers() : [], files: sweep ? files() : [] }) === JSON.stringify(seeded), `POST /__void/scheduled without the token -> ${unauthorized.status}, or it ran a job`);
  await trigger();
  expected();
  await trigger(); // idempotent: a second run removes nothing more
  expected();
  console.log(`gate: crons: POST /__void/scheduled (${CRON}) with the dev token removes ${[config.marketing && "the stale pending subscriber", sweep && "the orphaned file"].filter(Boolean).join(" and ")}, keeps ${[config.marketing && "the fresh one", sweep && "the file whose user exists"].filter(Boolean).join(" and ")}; a second run removes nothing; no token runs nothing`);
}
