import { ADMIN_TEST_DEV_DEPS, SVELTE_CHECK } from "../../src/versions";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync, chmodSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { installShadcn } from "../../src/installers/shadcn";
import { installLint } from "../../src/installers/lint";
import { installStats, rateLimitNamespace } from "../../src/installers/stats";
import { installZodRpc } from "../../src/installers/zod-rpc";
import { installTailwind } from "../../src/installers/tailwind";
import { scaffold } from "../../src/pipeline";
import { listFiles } from "../../src/manifest";
import { scaffoldOwned } from "../../src/ownership";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

const tmp = () => mkTmp("zs-test-");
const cfg = { name: "app", framework: "react", tailwind: false, shadcn: false, zodRpc: false, auth: false } as const;

test("refuses a non-empty target and writes nothing", async () => {
  const dir = join(tmp(), "app");
  mkdirSync(dir);
  writeFileSync(join(dir, "keep.txt"), "x");
  await expect(scaffold(cfg, dir, async () => { throw new Error("must not run"); })).rejects.toThrow(/not empty/);
  expect(readdirSync(dir)).toEqual(["keep.txt"]);
});

test("a failure after the directory is created leaves no directory behind", async () => {
  const dir = join(tmp(), "app");
  await expect(
    scaffold(cfg, dir, async () => { mkdirSync(dir); throw new Error("boom"); }),
  ).rejects.toThrow(/boom/);
  expect(existsSync(dir)).toBe(false);
});

test("wrong Node version exits 1 with the supported range", () => {
  const bin = tmp();
  writeFileSync(join(bin, "node"), "#!/bin/sh\necho v20.1.0\n");
  chmodSync(join(bin, "node"), 0o755);
  const r = Bun.spawnSync([process.execPath, "src/index.ts", join(tmp(), "app")], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  expect(r.exitCode).toBe(1);
  expect(r.stderr.toString()).toContain("^24.22 || >=26.12");
});

// Shaped like create-void 1.12's vite.config.ts: the lint layer anchors on `export default defineConfig(` and `extends: [cloudflare],`.
const VITE = 'import cloudflare from "@cloudflare/oxlint-config/vite-plus";\nimport { defineConfig } from "vite-plus";\n\nexport default defineConfig({\n  lint: {\n    extends: [cloudflare],\n  },\n  plugins: [],\n});\n';

function seeded(agents: string, scripts: object = { postinstall: "void prepare" }) {
  const dir = join(tmp(), "app");
  return {
    dir,
    exec: async (cmd: string[]) => {
      if (cmd[1] !== "x") return;
      mkdirSync(join(dir, "routes/api"), { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts, dependencies: {}, devDependencies: {} }));
      writeFileSync(join(dir, "AGENTS.md"), agents);
      writeFileSync(join(dir, "vite.config.ts"), VITE);
    },
  };
}

test("adds verify, test, db:reset, the route test and a fenced AGENTS.md line", async () => {
  const { dir, exec } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  await scaffold(cfg, dir, exec);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  expect(pkg.scripts.verify).toBe("void prepare && vp check && tsc --noEmit && vp build && vp test");
  expect(pkg.scripts["db:reset"]).toBe("void db reset --yes");
  expect(pkg.scripts.test).toBe("vp test");
  expect(existsSync(join(dir, "tests/hello.test.ts"))).toBe(true);
  expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toMatch(/<!-- zero-stack:verify -->[^]*verify[^]*<!-- \/zero-stack:verify -->/);
});

// #178: tsc skips .svelte files, so svelte apps type-check with svelte-check, which needs TypeScript 6 and Void's .ts-extension imports allowed.
test("svelte verify runs svelte-check on TypeScript 6; react keeps tsc", async () => {
  const svelte = storageApp({ framework: "svelte" });
  await svelte.run();
  const pkg = JSON.parse(readFileSync(join(svelte.dir, "package.json"), "utf8"));
  expect(pkg.scripts.verify).toBe("void prepare && vp check && svelte-check --tsconfig ./tsconfig.json --fail-on-warnings && vp build && vp test");
  expect(pkg.devDependencies).toMatchObject({ "svelte-check": SVELTE_CHECK.svelteCheck, typescript: SVELTE_CHECK.typescript });
  expect(JSON.parse(readFileSync(join(svelte.dir, "tsconfig.json"), "utf8")).compilerOptions).toMatchObject({ allowImportingTsExtensions: true, noEmit: true });
  const react = storageApp({});
  await react.run();
  expect(JSON.parse(readFileSync(join(react.dir, "package.json"), "utf8")).devDependencies["svelte-check"]).toBeUndefined();
  expect(JSON.parse(readFileSync(join(react.dir, "tsconfig.json"), "utf8")).compilerOptions.noEmit).toBeUndefined();
});

test("a missing AGENTS.md anchor is a hard error and leaves no directory", async () => {
  const { dir, exec } = seeded("no anchor here");
  await expect(scaffold(cfg, dir, exec)).rejects.toThrow(/"<!--\/injected-by-void-->" not found in AGENTS\.md \(create-void@\d/);
  expect(existsSync(dir)).toBe(false);
});

test("--shadcn with a non-React framework exits 1 with the fix and creates nothing", () => {
  const dir = join(tmp(), "app");
  const r = Bun.spawnSync([process.execPath, "src/index.ts", dir, "--framework", "vue", "--shadcn"]);
  expect(r.exitCode).toBe(1);
  expect(r.stderr.toString()).toContain(
    "error: --shadcn requires --framework react (got vue); drop --shadcn or use --framework react.",
  );
  expect(existsSync(dir)).toBe(false);
});

test("--help and -h print the usage line and exit 0, even with no Node on PATH", () => {
  for (const flag of ["--help", "-h"]) {
    const r = Bun.spawnSync([process.execPath, "src/index.ts", flag], { env: { ...process.env, PATH: tmp() } });
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString()).toStartWith("Usage: create-zero-stack <directory>");
  }
});

test("shadcn's @ alias is a file path, so a folder name with a space still resolves", () => {
  const dir = tmp();
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: {}, devDependencies: {} }));
  writeFileSync(join(dir, "tsconfig.json"), tsconfig());
  writeFileSync(join(dir, "vite.config.ts"), 'import { defineConfig } from "vite-plus";\nexport default defineConfig({\n});\n');
  writeFileSync(join(dir, "pages/style.css"), "");
  writeFileSync(join(dir, "pages/index.tsx"), 'import "./style.css";\n<h1>Welcome to Void</h1>\n');
  installShadcn(dir);
  const vite = readFileSync(join(dir, "vite.config.ts"), "utf8");
  expect(vite).toContain('import { fileURLToPath } from "node:url";');
  expect(vite).toContain('"@": fileURLToPath(new URL("./src", import.meta.url))');
  expect(vite).not.toContain(".pathname");
});

test("shadcn fails hard when vite.config.ts has no defineConfig import to anchor on", () => {
  const dir = tmp();
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: {}, devDependencies: {} }));
  writeFileSync(join(dir, "tsconfig.json"), tsconfig());
  writeFileSync(join(dir, "vite.config.ts"), 'import { defineConfig } from "vite";\nexport default defineConfig({\n});\n');
  expect(() => installShadcn(dir)).toThrow(/vite\.config\.ts/);
});

test("without a terminal and without --framework the CLI builds svelte", () => {
  const dir = join(tmp(), "app");
  // --shadcn is React only, so the refusal names the framework the CLI picked, before anything is created.
  const r = Bun.spawnSync([process.execPath, "src/index.ts", dir, "--shadcn"]);
  expect(r.exitCode).toBe(1);
  expect(r.stderr.toString()).toContain("--shadcn requires --framework react (got svelte)");
  expect(existsSync(dir)).toBe(false);
});

test("zodRpc adds zod, the validated route and the typed client sample", async () => {
  const { dir, exec } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  await scaffold({ ...cfg, zodRpc: true }, dir, exec);
  expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).dependencies.zod).toMatch(/^4\./);
  expect(readFileSync(join(dir, "routes/api/echo.ts"), "utf8")).toContain("withValidator");
  expect(readFileSync(join(dir, "src/rpc.ts"), "utf8")).toContain('"/api/echo"');
});

// Shaped like create-void's tsconfig.json: the anchors are `"compilerOptions": {` and, once shadcn ran, `"paths": {`.
const tsconfig = (extra = "") => `{\n"extends": "./.void/tsconfig.json",\n"compilerOptions": {\n${extra ? extra + ",\n" : ""}"jsx": "react-jsx"\n}\n}\n`;

test("auth merges @auth-schema into existing paths, writes .env, enables auth", async () => {
  const { dir, exec: seed } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await seed(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(dir, ".gitignore"), "node_modules\n");
    writeFileSync(join(dir, "tsconfig.json"), tsconfig(`"paths": {\n"@/*": ["./src/*"]\n}`));
  };
  await scaffold({ ...cfg, auth: true }, dir, exec);
  const paths = JSON.parse(readFileSync(join(dir, "tsconfig.json"), "utf8")).compilerOptions.paths;
  expect(Object.keys(paths).sort()).toEqual(["@/*", "@auth-schema"]);
  expect(readFileSync(join(dir, "void.config.ts"), "utf8")).toContain('"auth"');
  expect(readFileSync(join(dir, ".gitignore"), "utf8").split("\n")).toContain(".env");
  expect(statSync(join(dir, ".env")).mode & 0o777).toBe(0o600);
  expect(readFileSync(join(dir, ".env"), "utf8")).toMatch(/^BETTER_AUTH_SECRET=\S{40,}\nBETTER_AUTH_URL=http:\/\/localhost:5173\n$/);
  expect(existsSync(join(dir, "pages/sign-in.tsx"))).toBe(true);
});

test("auth without shadcn adds Void's four mappings with @auth-schema, as valid JSON", async () => {
  const { dir, exec: seed } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await seed(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(dir, "tsconfig.json"), tsconfig());
  };
  await scaffold({ ...cfg, auth: true }, dir, exec);
  const ts = JSON.parse(readFileSync(join(dir, "tsconfig.json"), "utf8"));
  expect(Object.keys(ts.compilerOptions.paths).sort()).toEqual(["@auth-schema", "@schema", "@schema/*", "void/db", "void/routes"]);
  expect(ts.compilerOptions.jsx).toBe("react-jsx");
});

test("a missing tsconfig anchor is the anchor error naming the file and pin", async () => {
  const { dir, exec: seed } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await seed(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(dir, "tsconfig.json"), "{}");
  };
  await expect(scaffold({ ...cfg, auth: true }, dir, exec)).rejects.toThrow(/not found in tsconfig\.json \(create-void@\d/);
});

test("tailwind and shadcn report a missing package.json key as an anchor error, not a TypeError", () => {
  for (const [install, key] of [[installTailwind, "devDependencies"], [installShadcn, "dependencies"]] as const) {
    const dir = tmp();
    writeFileSync(join(dir, "package.json"), "{}");
    expect(() => install(dir)).toThrow(new RegExp(`Anchor "${key}" not found in package\\.json \\(create-void@\\d`));
  }
});

test("no .env without auth", async () => {
  const { dir, exec } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  await scaffold(cfg, dir, exec);
  expect(existsSync(join(dir, ".env"))).toBe(false);
});

async function hung(sig: "SIGINT" | "SIGTERM") {
  const base = tmp();
  const dir = join(base, "app"), pidfile = join(base, "pid");
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "fixtures/hang-scaffold.ts"), dir, pidfile], { stdout: "pipe", stderr: "ignore" });
  const reader = p.stdout.getReader();
  let out = "";
  const deadline = Date.now() + 10_000;
  while (!out.includes("ready")) {
    const r = await Promise.race([reader.read(), Bun.sleep(Math.max(0, deadline - Date.now())).then(() => "timeout" as const)]);
    if (r === "timeout" || r.done) { p.kill("SIGKILL"); throw new Error(`helper never printed ready (got ${JSON.stringify(out)})`); }
    out += new TextDecoder().decode(r.value);
  }
  const pid = +readFileSync(pidfile, "utf8");
  expect(existsSync(dir)).toBe(true);
  p.kill(sig);
  const code = await Promise.race([p.exited, Bun.sleep(10_000).then(() => { p.kill("SIGKILL"); return "hung" as const; })]);
  return { code, dir, pid };
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const gone = async (pid: number) => { for (let i = 0; i < 40 && alive(pid); i++) await Bun.sleep(50); return !alive(pid); };

test("Ctrl-C mid-scaffold kills the child tree, removes the target and exits 130", async () => {
  const { code, dir, pid } = await hung("SIGINT");
  expect(code).toBe(130);
  expect(existsSync(dir)).toBe(false);
  expect(await gone(pid)).toBe(true);
});

test("SIGTERM mid-scaffold kills the child tree, removes the target and exits 143", async () => {
  const { code, dir, pid } = await hung("SIGTERM");
  expect(code).toBe(143);
  expect(existsSync(dir)).toBe(false);
  expect(await gone(pid)).toBe(true);
});

test("a failed run in an existing empty directory leaves it in place and empty", async () => {
  const dir = join(tmp(), "app");
  mkdirSync(dir);
  await expect(scaffold(cfg, dir, async () => { writeFileSync(join(dir, "junk"), "x"); throw new Error("boom"); })).rejects.toThrow(/boom/);
  expect(readdirSync(dir)).toEqual([]);
});

test("signal handlers are removed after scaffold resolves and after it rejects", async () => {
  const count = () => process.listenerCount("SIGINT") + process.listenerCount("SIGTERM");
  const before = count();
  const { dir, exec } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  let during = 0;
  await scaffold(cfg, dir, async (c, cwd) => { during = count(); await exec(c); });
  expect(during).toBeGreaterThan(before);
  expect(count()).toBe(before);
  await expect(scaffold(cfg, join(tmp(), "app"), async () => { throw new Error("boom"); })).rejects.toThrow();
  expect(count()).toBe(before);
});

test("fails clearly when create-void made a different directory than the target", async () => {
  const base = tmp();
  const dir = join(base, "other");
  await expect(scaffold(cfg, dir, async () => { mkdirSync(join(base, "app")); })).rejects.toThrow(/did not produce .*other\/package\.json.*app/);
  expect(existsSync(dir)).toBe(false);
});

test("a pre-existing empty target with no create-void output fails clearly and stays empty", async () => {
  const dir = join(tmp(), "app");
  mkdirSync(dir);
  await expect(scaffold(cfg, dir, async () => {})).rejects.toThrow(/did not produce .*app\/package\.json/);
  expect(readdirSync(dir)).toEqual([]);
});

test("auth tsconfig with an empty compilerOptions stays valid JSON", async () => {
  const { dir, exec: seed } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await seed(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(dir, "tsconfig.json"), '{ "compilerOptions": {} }');
  };
  await scaffold({ ...cfg, auth: true }, dir, exec);
  expect(Object.keys(JSON.parse(readFileSync(join(dir, "tsconfig.json"), "utf8")).compilerOptions.paths)).toContain("@auth-schema");
});

test("zod-rpc reports a missing dependencies key as an anchor error", () => {
  const dir = tmp();
  mkdirSync(join(dir, "routes/api"), { recursive: true });
  writeFileSync(join(dir, "package.json"), "{}");
  expect(() => installZodRpc(dir)).toThrow(/Anchor "dependencies" not found in package\.json \(create-void@\d/);
});

test("zod-rpc refuses to overwrite an existing routes/api/echo.ts", async () => {
  const { dir, exec } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const seed = exec;
  const withEcho = async (cmd: string[]) => { await seed(cmd); if (cmd[1] === "x") writeFileSync(join(dir, "routes/api/echo.ts"), "mine"); };
  await expect(scaffold({ ...cfg, zodRpc: true }, dir, withEcho)).rejects.toThrow(/echo\.ts" already exists.*create-void@\d/);
  expect(existsSync(dir)).toBe(false);
});

const authApp = (framework: "react" | "vue" | "svelte" | "solid") => {
  const { dir, exec: seed } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await seed(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(dir, "tsconfig.json"), tsconfig());
  };
  return { dir, run: () => scaffold({ ...cfg, framework, auth: true }, dir, exec) };
};

test("react, vue and solid --auth keep v0.1 output: sign-in/up only, an auth.ts that only shares the rate limit, no Account note", async () => {
  const want: Record<string, string[]> = { react: ["sign-in.tsx", "sign-up.tsx"], vue: ["sign-in.vue", "sign-up.vue"], solid: ["sign-in.tsx", "sign-up.tsx"] };
  for (const fw of ["react", "vue", "solid"] as const) {
    const { dir, run } = authApp(fw);
    await run();
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).devDependencies ?? {}).not.toHaveProperty("better-sqlite3"); // the test helper's packages are svelte-only (#132)
    expect(readdirSync(join(dir, "pages")).sort()).toEqual(want[fw]!);
    for (const f of want[fw]!)
      expect(readFileSync(join(dir, "pages", f), "utf8")).toBe(readFileSync(join(import.meta.dir, "../../template/auth", fw, "pages", f), "utf8"));
    expect(readFileSync(join(dir, "auth.ts"), "utf8")).toBe(
      'import { defineAuth } from "void/auth";\n\nexport default defineAuth(({ defaults }) => ({\n  ...defaults,\n  rateLimit: { storage: "database" },\n}));\n',
    );
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).not.toContain("/settings");
    for (const f of ["src/app/auth.ts", "src/auth-extension.ts", "tests/auth-extension.test.ts"]) expect(existsSync(join(dir, f))).toBe(false); // the auth extension is svelte only
  }
});

test("svelte --auth ships /settings with its loader, a plain composed auth.ts and the AGENTS.md note", async () => {
  const { dir, run } = authApp("svelte");
  await run();
  expect(readdirSync(join(dir, "pages")).sort()).toEqual(["privacy.server.ts", "privacy.svelte", "settings.server.ts", "settings.svelte", "sign-in.server.ts", "sign-in.svelte", "sign-up.server.ts", "sign-up.svelte", "terms.server.ts", "terms.svelte"]);
  expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).devDependencies).toMatchObject(ADMIN_TEST_DEV_DEPS); // tests/signed-in.ts imports these directly (#132)
  expect(readFileSync(join(dir, "auth.ts"), "utf8")).toStartWith("// Scaffold-owned by zero-stack"); // the notice is added by the pipeline; the composed text follows it
  expect(readFileSync(join(dir, "auth.ts"), "utf8").replace(/^\/\/ Scaffold-owned by zero-stack[^\n]*\n/, "")).toBe(
    'import { defineAuth } from "void/auth";\nimport authExtension from "./src/app/auth";\nimport { extendAuth } from "./src/auth-extension";\n\nexport default defineAuth(({ defaults, env }) => {\n  const app = extendAuth([], authExtension(env), defaults.trustedOrigins);\n  return {\n  ...defaults,\n  rateLimit: { storage: "database" },\n  plugins: app.plugins,\n  trustedOrigins: app.trustedOrigins,\n};\n});\n',
  );
  // the auth extension: the app-owned file with empty lists, its guards and their test (svelte only)
  expect(readFileSync(join(dir, "src/app/auth.ts"), "utf8")).toContain("return { plugins: [], trustedOrigins: [] };");
  expect(readFileSync(join(dir, "src/auth-extension.ts"), "utf8")).toContain("export function extendAuth");
  expect(existsSync(join(dir, "tests/auth-extension.test.ts"))).toBe(true);
  expect(readFileSync(join(dir, "pages/settings.svelte"), "utf8")).toContain("<!-- zero-stack:account-deletion -->");
  expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain("`/settings`");
});

test("a svelte scaffold writes the manifest and base copy last, with notices; react, vue and solid get no .zero-stack/ and no notice", async () => {
  for (const fw of ["react", "vue", "solid", "svelte"] as const) {
    const { dir, run } = authApp(fw);
    await run();
    const files = listFiles(dir);
    expect(existsSync(join(dir, ".zero-stack"))).toBe(fw === "svelte");
    expect(files.filter((f) => readFileSync(join(dir, f), "utf8").includes("Scaffold-owned by zero-stack")).length > 0).toBe(fw === "svelte");
    if (fw !== "svelte") continue;
    const base = JSON.parse(readFileSync(join(dir, ".zero-stack/base.json"), "utf8"));
    expect(Object.keys(base)).toEqual(files); // every generated file, and nothing the skip list holds back
    expect(Object.keys(base)).not.toContain(".env");
    for (const f of files) expect([f, base[f].content]).toEqual([f, readFileSync(join(dir, f), "utf8")]); // written after the last change to any file
    expect(JSON.parse(readFileSync(join(dir, ".zero-stack/manifest.json"), "utf8"))).toMatchObject({ formatVersion: 1, config: { name: "app", framework: "svelte", auth: true } });
  }
});

test("svelte --account-deletion adds the Delete account section, deleteUser in auth.ts and the AGENTS.md rules; absent without the flag", async () => {
  const off = authApp("svelte");
  await off.run();
  expect(readFileSync(join(off.dir, "pages/settings.svelte"), "utf8")).not.toContain("Delete account");
  expect(readFileSync(join(off.dir, "auth.ts"), "utf8")).not.toContain("deleteUser");
  expect(readFileSync(join(off.dir, "AGENTS.md"), "utf8")).not.toContain("onDelete");

  const { dir, exec: seed } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await seed(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(dir, "tsconfig.json"), tsconfig());
  };
  await scaffold({ ...cfg, framework: "svelte", auth: true, accountDeletion: true }, dir, exec);
  const page = readFileSync(join(dir, "pages/settings.svelte"), "utf8");
  for (const s of ["Delete account permanently", "It can't be undone.", "Incorrect password.", "Account deleted", "Back to home", "Deleting account…"])
    expect(page).toContain(s);
  expect(page).not.toContain("uploaded files");
  expect(page).not.toContain("zero-stack:account-deletion");
  const authTs = readFileSync(join(dir, "auth.ts"), "utf8");
  // #140: the app's deleteUserData is the one before-delete step without add-ons; app-owned file, scaffold-owned wrapper and test.
  expect(authTs).toContain("    deleteUser: {\n      enabled: true,\n      beforeDelete: async (user) => {\n        await deleteUserDataOrRefuse(user.id);\n      },\n    },");
  expect(authTs).toContain('import { deleteUserDataOrRefuse } from "./src/user-data";');
  for (const f of ["src/app/user-data.ts", "src/user-data.ts", "tests/user-data.test.ts"]) expect(existsSync(join(dir, f))).toBe(true);
  expect(scaffoldOwned("src/app/user-data.ts")).toBe(false);
  for (const s of ['import { APIError, createAuthMiddleware } from "better-auth/api";', 'ctx.path === "/delete-user"', 'new APIError("BAD_REQUEST"']) expect(authTs).toContain(s);
  const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
  expect(agents).toContain('onDelete: "cascade"');
  expect(agents).toContain("social-only");
});

test("svelte sign-in/up keep the D28 contract and carry one anchor per later add-on part", async () => {
  const { dir, run } = authApp("svelte");
  await run();
  const read = (f: string) => readFileSync(join(dir, "pages", f), "utf8");
  const count = (s: string, m: string) => s.split(`<!-- zero-stack:${m} -->`).length - 1;
  // #139: /sign-in renders src/lib/SignInForm.svelte; the form, its anchors and its script live there, the reset notice stays on the page.
  const [page, inn, up] = [read("sign-in.svelte"), readFileSync(join(dir, "src/lib/SignInForm.svelte"), "utf8"), read("sign-up.svelte")];
  expect(count(page, "sign-in-notice")).toBe(1);
  for (const m of ["sign-in-forgot-link", "turnstile"]) expect([m, count(page, m), count(inn, m)]).toEqual([m, 0, 1]);
  expect(page).toContain('<SignInForm action="/sign-in?signIn" {error} />');
  expect(page.indexOf("sign-in-notice")).toBeLessThan(page.indexOf("<SignInForm"));
  expect(count(up, "turnstile")).toBe(1);
  expect(inn.indexOf("sign-in-forgot-link")).toBeGreaterThan(inn.indexOf('id="password"'));
  expect(inn.indexOf("zero-stack:turnstile")).toBeLessThan(inn.indexOf('type="submit"'));
  for (const [s, fail, busy] of [[inn, "Sign in failed", "Signing in…"], [up, "Sign up failed", "Creating account…"]] as const) {
    for (const t of [fail, busy, 'role="alert"', "Something went wrong. Check your connection and try again."]) expect(s).toContain(t);
    // #177: these actions set the session, so a script submit that leaves the page always ends in a full load. The page's own unmount decides, never the router's URL.
    for (const t of ["onMount(() => () => (left = true));", "if (left) return location.reload();"]) expect(s).toContain(t);
    expect(s.indexOf("await form.post()")).toBeLessThan(s.indexOf("await tick();"));
    expect(s.indexOf("await tick();")).toBeLessThan(s.indexOf("if (left)")); // the answer is applied before the page checks whether it's still here
    expect(s).not.toMatch(/location\.(pathname|href|search)|useRouter|useNavigation/);
    expect(s).not.toContain("placeholder");
  }
  // #144: each form is a POST to the page's own action, and the action redirects to / on success (a full load follows a script submit).
  expect(inn).toContain('<form method="post" action={action} onsubmit={submit}>');
  expect(inn).toContain('{#if next}<input type="hidden" name="next" value={next} />{/if}');
  expect(up).toContain('<form method="post" action="/sign-up?signUp"');
  expect(read("sign-up.server.ts")).toContain('authCall(c, "/sign-up/email"');
  expect(read("sign-up.server.ts")).toContain('c.redirect("/", 303)');
  // sign-in's action is signInAction, shared by every page that renders the form; it redirects to safeNext(next), / by default.
  expect(read("sign-in.server.ts")).toContain("export const actions = { signIn: signInAction() };");
  const form = readFileSync(join(dir, "src/lib/auth-form.ts"), "utf8");
  for (const t of ['authCall(c, "/sign-in/email"', "c.redirect(safeNext(f.next) as Href, 303)"]) expect(form).toContain(t);
  for (const t of ["## Sign-in on another page", '<SignInForm action="/this-page?signIn" {error} next="/where-to-go" />', "signIn: signInAction()", "signInOutcome.get(c)"]) expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain(t);
  expect(up).toContain('minlength="8"');
  expect(page).toContain('href="/sign-up"');
  expect(up).toContain('href="/sign-in"');
});

test("svelte --email adds forgot/reset pages, sign-in edits, send() in auth.ts, the harness test and the AGENTS.md note; absent without the flag", async () => {
  const off = authApp("svelte");
  await off.run();
  expect(readdirSync(join(off.dir, "pages"))).not.toContain("forgot-password.svelte");
  expect(readFileSync(join(off.dir, "auth.ts"), "utf8")).not.toContain("sendResetPassword");
  expect(readFileSync(join(off.dir, "AGENTS.md"), "utf8")).not.toContain("mail domain");

  const { dir, exec: seed } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await seed(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(dir, "tsconfig.json"), tsconfig());
  };
  await scaffold({ ...cfg, framework: "svelte", auth: true, email: true }, dir, exec);
  const read = (f: string) => readFileSync(join(dir, f), "utf8");
  expect(readdirSync(join(dir, "pages"))).toEqual(expect.arrayContaining(["forgot-password.svelte", "reset-password.svelte"]));
  const forgot = read("pages/forgot-password.svelte");
  for (const t of ['action="/forgot-password?requestReset"', "If an account exists for that email", "Couldn't send the reset link. Try again.", "Sending link…", "Back to sign in"]) expect(forgot).toContain(t);
  for (const t of ['authCall(c, "/request-password-reset"', 'redirectTo: "/reset-password"']) expect(read("pages/forgot-password.server.ts")).toContain(t);
  expect(forgot.indexOf("<!-- zero-stack:turnstile -->")).toBeLessThan(forgot.indexOf('type="submit"'));
  const reset = read("pages/reset-password.svelte");
  for (const t of ["history.replaceState", 'content="no-referrer"', 'name="token"', "This reset link has expired or was already used.", "Request a new link", "Choose a new password"]) expect(reset).toContain(t);
  for (const t of ["INVALID_TOKEN", 'c.redirect("/sign-in?reset=1", 303)', 'authCall(c, "/reset-password"']) expect(read("pages/reset-password.server.ts")).toContain(t);
  expect(read("pages/sign-in.server.ts")).toContain('reset: c.req.query("reset") === "1"');
  const inn = read("pages/sign-in.svelte") + read("src/lib/SignInForm.svelte");
  expect(read("pages/sign-in.svelte")).toContain("Password updated. Sign in with your new password.");
  expect(read("src/lib/SignInForm.svelte")).toContain('<Link href="/forgot-password">Forgot password?</Link>');
  expect(inn).not.toMatch(/zero-stack:sign-in-(notice|forgot-link)/);
  expect(inn).toContain("<!-- zero-stack:turnstile -->");
  const auth = read("auth.ts");
  for (const t of ["sendResetPassword", "sendVerificationEmail", "sendOnSignUp: true", "revokeSessionsOnPasswordReset: true", 'from "./src/mail"']) expect(auth).toContain(t);
  for (const t of ["result.deliveries", "result.error", "console.error", "throw new Error"]) expect(read("src/mail.ts")).toContain(t);
  expect(auth).not.toContain("requireEmailVerification");
  expect(read("tests/auth-email.test.ts")).toContain("createEmailTestHarness");
  expect(read("AGENTS.md")).toContain("mail domain");
});

test("svelte --turnstile wires captcha in auth.ts, the helper, the guard, widget pages, the test secret and the AGENTS.md note; absent without the flag", async () => {
  const off = authApp("svelte");
  await off.run();
  expect(readFileSync(join(off.dir, "auth.ts"), "utf8")).not.toContain("captcha");
  expect(existsSync(join(off.dir, "src/lib/turnstile.ts"))).toBe(false);

  const { dir, exec: seed } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await seed(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(dir, "tsconfig.json"), tsconfig());
  };
  await scaffold({ ...cfg, framework: "svelte", auth: true, email: true, turnstile: true }, dir, exec);
  const read = (f: string) => readFileSync(join(dir, f), "utf8");
  const auth = read("auth.ts");
  for (const t of ['from "better-auth/plugins"', 'provider: "cloudflare-turnstile"', "turnstileSecret(env.TURNSTILE_SECRET_KEY, env.BETTER_AUTH_URL)", "{ defaults, env }"]) expect(auth).toContain(t);
  expect(read("env.ts")).toContain('VITE_TURNSTILE_SITE_KEY: string().default("1x00000000000000000000AA")');
  expect(read(".env")).toContain("TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA");
  for (const f of ["src/lib/turnstile.ts", "src/turnstile-guard.ts", "tests/turnstile.test.ts", "tests/turnstile-guard.test.ts"]) expect(existsSync(join(dir, f))).toBe(true);
  for (const [file, server] of [["src/lib/SignInForm.svelte", "src/lib/auth-form.ts"], ...["sign-up", "forgot-password"].map((p) => [`pages/${p}.svelte`, `pages/${p}.server.ts`])] as const) {
    const p = read(file);
    expect(p).not.toContain("zero-stack:turnstile");
    for (const t of ["mountTurnstile", '"cf-turnstile-response": ""', 'form.data["cf-turnstile-response"] = turnstile?.token() ?? "";', "turnstile?.reset()", "t.dispose()", "Completing a quick check…", "Couldn't load the verification check. Reload the page to try again.", "disabled={form.pending || !token}"]) expect(p).toContain(t);
    expect(p.indexOf("bind:this={turnstileEl}")).toBeLessThan(p.indexOf('type="submit"'));
    expect(read(server)).toContain(', f["cf-turnstile-response"])'); // the widget's field reaches the captcha plugin as x-captcha-response
  }
  expect(read("AGENTS.md")).toContain("void secret put TURNSTILE_SECRET_KEY");
});

test("svelte --invite-only gates user creation in auth.ts, ships the matcher and its test, declares and seeds SIGNUP_ALLOWLIST; absent without the flag", async () => {
  const off = authApp("svelte");
  await off.run();
  expect(readFileSync(join(off.dir, "auth.ts"), "utf8")).not.toContain("SIGNUP_INVITE_ONLY");
  expect(existsSync(join(off.dir, "src/signup-allowlist.ts"))).toBe(false);
  expect(existsSync(join(off.dir, "env.ts"))).toBe(false);
  expect(readFileSync(join(off.dir, "pages/sign-up.server.ts"), "utf8")).toContain('password: f.password ?? ""'); // unchanged without the flag

  const { dir, exec: seed } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await seed(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(dir, "tsconfig.json"), tsconfig());
  };
  await scaffold({ ...cfg, framework: "svelte", auth: true, email: true, inviteOnly: true }, dir, exec);
  const read = (f: string) => readFileSync(join(dir, f), "utf8");
  const auth = read("auth.ts");
  for (const t of ['import { signupAllowed } from "./src/signup-allowlist"', "databaseHooks", "signupAllowed(env.SIGNUP_ALLOWLIST, user.email)", 'code: "SIGNUP_INVITE_ONLY"', "Signups are invite-only right now.", "{ defaults, env }"]) expect(auth).toContain(t);
  expect(read("env.ts")).toContain("SIGNUP_ALLOWLIST: string(),");
  expect(read(".env")).toContain("\nSIGNUP_ALLOWLIST=@example.com\n");
  for (const f of ["src/signup-allowlist.ts", "tests/signup-allowlist.test.ts"]) expect(existsSync(join(dir, f))).toBe(true);
  expect(read("AGENTS.md")).toContain("SIGNUP_ALLOWLIST");
  expect(read("AGENTS.md")).toContain("Password after verification");
  expect(read("AGENTS.md")).not.toContain("Latest sign-up wins");
  expect(read("AGENTS.md")).not.toContain("${"); // the invite-only section's interpolation must not print as code
  // The gate checks a proven email: verification is required. Password after verification: the sign-up's password is replaced by a random one, every mail to an
  // unverified user is a set-password (reset) link and never a verify link, and a valid set-password token marks the email verified. Nothing is deleted.
  expect(auth).toContain("requireEmailVerification: true,");
  for (const t of ['id: "invite-only"', 'ctx.path === "/sign-up/email"', "password: crypto.randomUUID()", 'ctx.path === "/reset-password"', "{ emailVerified: true }", 'ctx.path === "/sign-in/email"', '!user.emailVerified && signupAllowed(env.SIGNUP_ALLOWLIST, user.email)', '"Set your password"', "`reset-password:${token}`", 'import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api"',
    // Re-checked when the inbox is proven; mail only for an accepted request (sign-in: the wrong-password refusal) and only when no unexpired link exists.
    "signupAllowed(env.SIGNUP_ALLOWLIST, user.email)) throw", 'code: "INVALID_TOKEN"', 'returned.body?.code === "INVALID_EMAIL_OR_PASSWORD"', 'operator: "starts_with", value: "reset-password:"'])
    expect(auth).toContain(t);
  for (const t of ["emailVerification", "sendVerificationEmail", "autoSignInAfterVerification", "sendOnSignIn", "deleteUser", "Verify your email", "latest-signup-wins"]) expect(auth).not.toContain(t);
  const signIn = read("src/lib/auth-form.ts");
  expect(signIn).toContain("Wrong email or password, or the email isn't verified yet. If you just signed up, check your inbox for the link.");
  expect(signIn.match(/"EMAIL_NOT_VERIFIED"|"INVALID_EMAIL_OR_PASSWORD"/g)).toHaveLength(2);
  expect(readFileSync(join(off.dir, "src/lib/auth-form.ts"), "utf8")).not.toContain("check your inbox");
  expect(readFileSync(join(off.dir, "auth.ts"), "utf8")).not.toMatch(/invite-only|Set your password|randomUUID/);
  const page = read("pages/sign-up.svelte");
  expect(page).toContain("Check your inbox to finish signing up.");
  expect(page).not.toContain("invite-only");
  expect(page).not.toContain('location.href = "/"');
  expect(page).not.toContain('type="password"'); // the inbox owner picks the password after the link
  expect(read("pages/sign-up.server.ts")).toContain('password: ""');
  expect(read("pages/sign-up.server.ts")).toContain('res.ok || res.code === "SIGNUP_INVITE_ONLY" ? { sent: true }');
  expect(read("tests/auth-email.test.ts").match(/SIGNUP_ALLOWLIST: "@example.com"/g)).toHaveLength(2); // the email test signs up through the hook
});

const storageApp = (config: Record<string, unknown>) => {
  const { dir, exec: seed } = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await seed(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(dir, "tsconfig.json"), tsconfig());
  };
  return { dir, run: () => scaffold({ ...cfg, ...config } as any, dir, exec) };
};

// #144: a form with no method submits as a GET before the page has loaded its script, so its fields (passwords included) land in the URL. Every form on the
// auth, Account, marketing, admin and invite pages is a plain POST to a named action of its own page (Void's <Form> renders no method, so it is not used),
// and so is every button's formaction. The only GET forms are the admin searches, whose query is meant for the URL.
const AUTH_PAGES = ["sign-in", "sign-up", "settings", "forgot-password", "reset-password"];
test("every svelte auth, Account, marketing, admin and invite form posts to a named action of its own page", async () => {
  for (const flags of [{ inviteOnly: true }, { inviteOnly: false }]) {
    const { dir, run } = adminApp({ accountDeletion: true, turnstile: true, marketing: true, storage: true, payments: true, ...flags });
    await run();
    const pages = readdirSync(join(dir, "pages"), { recursive: true }).map(String).filter((f) => f.endsWith(".svelte"));
    let forms = 0;
    for (const f of pages) {
      const src = readFileSync(join(dir, "pages", f), "utf8");
      const page = f.replace(/\.svelte$/, "");
      const server = existsSync(join(dir, "pages", `${page}.server.ts`)) ? readFileSync(join(dir, "pages", `${page}.server.ts`), "utf8") : "";
      expect([f, src.includes("<Form")]).toEqual([f, false]);
      // The target of a form's action or a button's formaction: "/path?name", or {`/admin/users/${user.id}?name`} on the [id] page.
      const own = (what: string, target: string) => {
        const m = /^(?:"\/([^"?]+)\?(\w+)"|\{`\/([^`?]+)\?(\w+)`\})/.exec(target);
        expect([f, what, !!m]).toEqual([f, what, true]);
        const [path, name] = m![1] ? [m![1], m![2]!] : [m![3]!.replace("${user.id}", "[id]"), m![4]!];
        expect([f, path]).toEqual([f, page.replace(/\/index$/, "")]);
        expect([f, name, server.includes(`\n  ${name}: defineHandler(`)]).toEqual([f, name, true]);
        // Void's own check lets a POST with no Origin through; every non-auth action refuses it first (Better Auth checks the auth ones).
        if (!AUTH_PAGES.includes(page)) expect([f, name, server.includes(`\n  ${name}: defineHandler(async (c) => {\n    requireSameOrigin(c);\n`)]).toEqual([f, name, true]);
      };
      for (const [tag] of src.matchAll(/<form\b[^>]*>/g)) {
        if (/^<form method="get" action="\/admin(\/audit|\/subscribers)?" role="search">$/.test(tag)) continue;
        forms++;
        const m = /^<form method="post" action=(\S+)/.exec(tag);
        expect([f, tag, !!m]).toEqual([f, tag, true]);
        own(tag, m![1]!);
      }
      for (const [, target] of src.matchAll(/\bformaction=(\S+)/g)) own(`formaction=${target}`, target!);
    }
    // sign-up, change password, email preferences, delete account, forgot, reset, subscribe, confirm, unsubscribe's leave and again; features, settings; on user detail
    // unban, send link, revoke a session, revoke all, override, ban, delete; with invites, add and a row's revoke (its Send invite is a formaction); subscribers' add and unsubscribe
    // sign-in's form is src/lib/SignInForm.svelte, posting to the action /sign-in passes it (checked in the D28 test)
    expect(forms).toBe(flags.inviteOnly ? 23 : 21);
  }
  for (const fw of ["react", "vue", "solid"]) // frozen at v0.1: method="post" only, as a security fix
    for (const f of readdirSync(join(import.meta.dir, "../../template/auth", fw, "pages")))
      expect([fw, f, readFileSync(join(import.meta.dir, "../../template/auth", fw, "pages", f), "utf8").match(/<form\s+method="post"/g)?.length]).toEqual([fw, f, 1]);
});

// #144 part 3: in-app links are Void's <Link> (client navigation, typed hrefs); a raw <a> is only for another site (a new tab), an API route or a mailto: address. A full document
// load is only for a new or ended session (sign-in, sign-up, sign-out) and the Stripe redirects. Every scaffold page names itself with head(); void.config.ts
// adds the app's name once.
test("svelte pages link with <Link>, reload only for a session change or Stripe, and each sets its title with head()", async () => {
  for (const flags of [{ inviteOnly: true }, { inviteOnly: false }]) {
    const { dir, run } = adminApp({ accountDeletion: true, turnstile: true, marketing: true, storage: true, payments: true, ...flags });
    await run();
    const pages = readdirSync(join(dir, "pages"), { recursive: true }).map(String).filter((f) => f.endsWith(".svelte"));
    const reloads: string[] = [];
    for (const f of pages) {
      const src = readFileSync(join(dir, "pages", f), "utf8");
      for (const [tag] of src.matchAll(/<a\b[^>]*>/g)) expect([f, tag, /target="_blank"|href="\/api\/|href="mailto:/.test(tag)]).toEqual([f, tag, true]);
      if (/location\.(href\s*=|reload\(|assign\(|replace\()/.test(src)) reloads.push(f);
      if (f.endsWith("layout.svelte") || f === "index.svelte") continue; // index.svelte is create-void's own page
      expect([f, readFileSync(join(dir, "pages", f.replace(/\.svelte$/, ".server.ts")), "utf8").includes("export const head = defineHead(")]).toEqual([f, true]);
    }
    expect(reloads.sort()).toEqual(["billing.svelte", "settings.svelte", "sign-up.svelte"]); // and src/lib/SignInForm.svelte, which /sign-in renders
    expect(readFileSync(join(dir, "void.config.ts"), "utf8")).toContain(`"head": { "titleTemplate": "%s | ${cfg.name}" },`);
  }
});

test("--storage with --auth adds requireAuth routes on any framework and leaves the pages alone", async () => {
  for (const framework of ["react", "vue", "solid"] as const) {
    const { dir, run } = storageApp({ framework, auth: true, storage: true });
    await run();
    const route = readFileSync(join(dir, "routes/api/files/[name].ts"), "utf8");
    expect(route.match(/requireAuth\(c\)/g)).toHaveLength(3);
    for (const m of ["PUT", "GET", "DELETE"]) expect(route).toContain(`export const ${m} =`);
    expect(readFileSync(join(dir, "auth.ts"), "utf8")).not.toContain("purgeUserFiles");
    expect(readdirSync(join(dir, "pages")).sort()).toEqual(readdirSync(join(import.meta.dir, "../../template/auth", framework, "pages")).sort());
  }
});

test("svelte --storage --account-deletion purges before and after deletion and mentions uploaded files; neither without --storage", async () => {
  const on = storageApp({ framework: "svelte", auth: true, accountDeletion: true, storage: true });
  await on.run();
  const auth = readFileSync(join(on.dir, "auth.ts"), "utf8");
  for (const t of ['import { purgeUserFiles } from "./src/storage"', "beforeDelete:", "afterDelete:", 'code: "STORAGE_PURGE_FAILED"']) expect(auth).toContain(t);
  expect(auth.match(/user: \{/g)).toHaveLength(1);
  const agents = readFileSync(join(on.dir, "AGENTS.md"), "utf8");
  expect(agents).toContain("purges a user's files. `routes/api/files/[name].ts`");
  expect(agents).toContain("so account deletion can purge it. Deleting an account first");
  const page = readFileSync(join(on.dir, "pages/settings.svelte"), "utf8");
  for (const t of ["all its data and uploaded files.", "data and uploaded files have been", 'code === "STORAGE_PURGE_FAILED"', "Your account was not deleted, but some of your files may already have been removed. Try again to finish deleting your account."])
    expect(page).toContain(t);

  const off = storageApp({ framework: "svelte", auth: true, accountDeletion: true });
  await off.run();
  expect(readFileSync(join(off.dir, "auth.ts"), "utf8")).not.toMatch(/purgeUserFiles|afterDelete/);
  const offPage = readFileSync(join(off.dir, "pages/settings.svelte"), "utf8");
  expect(offPage).not.toMatch(/uploaded files|STORAGE_PURGE_FAILED/);
  expect(existsSync(join(off.dir, "src/storage.ts"))).toBe(false);
});

test("--storage checks the user row after an upload with --account-deletion (--admin is covered below); --storage alone and react/vue/solid keep the plain route", async () => {
  const plain = readFileSync(join(import.meta.dir, "../../template/storage/routes/api/files/[name].ts"), "utf8");
  const guarded = ['import { discardIfUserGone, userExists } from "../../../src/upload-guard"', "const user = requireAuth(c);", "discardIfUserGone(key, () => userExists(user.id), storage)"];
  {
    const app = storageApp({ framework: "svelte", auth: true, storage: true, accountDeletion: true });
    await app.run();
    const route = readFileSync(join(app.dir, "routes/api/files/[name].ts"), "utf8");
    for (const t of guarded) expect(route).toContain(t);
    for (const f of ["src/upload-guard.ts", "tests/upload-guard.test.ts"]) expect(existsSync(join(app.dir, f))).toBe(true);
  }
  for (const config of [{ framework: "svelte" }, { framework: "react" }, { framework: "vue" }, { framework: "solid" }]) {
    const app = storageApp({ auth: true, storage: true, ...config });
    await app.run();
    const route = readFileSync(join(app.dir, "routes/api/files/[name].ts"), "utf8");
    expect(route).not.toContain("upload-guard");
    if (config.framework !== "svelte") expect(route).toBe(plain); // svelte's copy carries the scaffold-owned notice
    expect(existsSync(join(app.dir, "src/upload-guard.ts"))).toBe(false);
  }
});

// create-void's tsconfig.json (svelte): `include` lists directories, not scripts/.
const REAL_TSCONFIG = JSON.stringify({ extends: "./.void/tsconfig.json", compilerOptions: { strict: true }, include: ["src", "pages", "routes", "middleware", "crons", "queues", "db"] }, null, 2);
const withTsconfig = (s: ReturnType<typeof seeded>, body = REAL_TSCONFIG) => async (cmd: string[]) => {
  await s.exec(cmd);
  if (cmd[1] === "x") writeFileSync(join(s.dir, "tsconfig.json"), body);
};

test("secrets adds scripts/secrets.ts, the secrets:pull script and the .env.pull-tmp ignore; without it, none of them", async () => {
  const on = seeded("<!--/injected-by-void-->\n");
  await scaffold({ ...cfg, secrets: true }, on.dir, withTsconfig(on));
  expect(JSON.parse(readFileSync(join(on.dir, "package.json"), "utf8")).scripts["secrets:pull"]).toBe("bun --no-env-file scripts/secrets.ts pull");
  expect(JSON.parse(readFileSync(join(on.dir, "package.json"), "utf8")).scripts["secrets:push"]).toBe("bun --no-env-file scripts/secrets.ts push");
  expect(existsSync(join(on.dir, "scripts/secrets.ts"))).toBe(true);
  expect(readFileSync(join(on.dir, ".gitignore"), "utf8").split("\n")).toContain(".env.pull-tmp");
  expect(JSON.parse(readFileSync(join(on.dir, "tsconfig.json"), "utf8")).include).toEqual(["src", "pages", "routes", "middleware", "crons", "queues", "db", "scripts"]);
  const off = seeded("<!--/injected-by-void-->\n");
  await scaffold(cfg, off.dir, withTsconfig(off));
  expect(JSON.parse(readFileSync(join(off.dir, "package.json"), "utf8")).scripts["secrets:pull"]).toBeUndefined();
  expect(JSON.parse(readFileSync(join(off.dir, "package.json"), "utf8")).scripts["secrets:push"]).toBeUndefined();
  expect(existsSync(join(off.dir, "scripts/secrets.ts"))).toBe(false);
  expect(JSON.parse(readFileSync(join(off.dir, "tsconfig.json"), "utf8")).include).not.toContain("scripts");
});

test("secrets with a tsconfig that has no include is the anchor error", async () => {
  const on = seeded("<!--/injected-by-void-->\n");
  await expect(scaffold({ ...cfg, secrets: true }, on.dir, withTsconfig(on, "{}"))).rejects.toThrow(/Anchor "include" not found in tsconfig\.json \(create-void@\d/);
});

// create-void's svelte starter, as far as --admin edits it.
const SCHEMA = 'import { sql } from "void/db";\nimport { integer, sqliteTable, text } from "void/schema-d1";\n\nexport const messages = sqliteTable("messages", {});\n';
const STATS_FILES = ["src/stats.ts", "src/stats-secret.ts", "routes/api/stats.ts", "tests/stats.test.ts", "pages/admin/overview.svelte", "pages/admin/overview.server.ts"];
const adminApp = (config: Record<string, unknown>, schema = SCHEMA) => {
  const s = seeded("<!--injected-by-void-v1-->\n<!--/injected-by-void-->\n");
  const exec = async (cmd: string[]) => {
    await s.exec(cmd);
    if (cmd[1] !== "x") return;
    writeFileSync(join(s.dir, "void.config.ts"), "export default defineConfig({\n});\n");
    writeFileSync(join(s.dir, "tsconfig.json"), tsconfig().replace(/\}\n$/, ",\n\"include\": [\"src\"]\n}\n"));
    mkdirSync(join(s.dir, "db"), { recursive: true });
    writeFileSync(join(s.dir, "db/schema.ts"), schema);
  };
  return { dir: s.dir, run: () => scaffold({ ...cfg, framework: "svelte", auth: true, email: true, admin: true, ...config } as any, s.dir, exec) };
};

test("svelte --admin ships the module, guard, schema, pages and tests, edits the Account page, declares and seeds ADMIN_EMAILS, and says how to start", async () => {
  const { dir, run } = adminApp({});
  await run();
  const read = (f: string) => readFileSync(join(dir, f), "utf8");
  for (const f of [
    "src/admin.ts", "src/admin-guard.ts", "src/lib/admin-action.ts", "src/lib/admin-display.ts", "src/signup-allowlist.ts", "db/schema/admin.ts", "middleware/10.admin.ts",
    "routes/admin/users.ts", "routes/api/admin/users/[id]/send-link.ts", "routes/api/admin/users/[id]/sessions/[sessionId]/revoke.ts", "pages/admin/layout.svelte", "pages/admin/admin.css", "pages/admin/index.svelte", "pages/admin/index.server.ts",
    "pages/admin/users/[id].svelte", "pages/admin/users/[id].server.ts", "pages/admin/audit.svelte", "pages/admin/audit.server.ts",
    "src/access.ts", "routes/api/example-feature.ts", "routes/api/admin/features/[feature].ts", "routes/api/admin/users/[id]/features/[feature].ts", "pages/admin/features.svelte", "pages/admin/features.server.ts",
    "src/settings.ts", "src/app/features.ts", "src/app/settings.ts", "tests/declarations.test.ts", "src/lib/setting-value.ts", "routes/api/example-settings.ts", "routes/api/admin/settings/[key].ts", "pages/admin/settings.svelte", "pages/admin/settings.server.ts",
    "tests/settings.test.ts", "tests/settings-pages.test.ts", "tests/access.test.ts", "tests/access-pages.test.ts", "tests/admin.test.ts", "tests/admin-guard.test.ts", "tests/admin-action.test.ts", "tests/admin-display.test.ts", "tests/admin-pages.test.ts", "tests/signup-allowlist.test.ts",
  ])
    expect([f, existsSync(join(dir, f))]).toEqual([f, true]);
  expect(existsSync(join(dir, "src/upload-guard.ts"))).toBe(false); // no --storage
  expect(read("db/schema.ts")).toContain('export * from "./schema/admin";');
  expect(read("pages/admin/layout.svelte")).toContain('const APP_NAME = "app";');
  expect(read("src/admin.ts")).toContain("export const INVITE_ONLY = false;");
  // tests/onboarding.test.ts imports these directly, so the app declares them (#74).
  expect(JSON.parse(read("package.json")).devDependencies).toMatchObject(ADMIN_TEST_DEV_DEPS);
  expect(read("env.ts")).toContain('ADMIN_EMAILS: string().default(""),');
  expect(read(".env")).toContain("\nADMIN_EMAILS=@example.com\n");
  const account = read("pages/settings.svelte");
  for (const t of ["let { user, admin, outcome }: Props", 'href="/admin"']) expect(account).toContain(t);
  for (const t of ["admin list", "verified yet", "sendVerification"]) expect(account).not.toContain(t); // never tells an unverified user their address is listed (#153)
  expect(existsSync(join(dir, "src/admin-takeover.ts"))).toBe(false); // #153: replaced by the set-password plugin in auth.ts
  expect(read("pages/sign-up.svelte")).toContain("Check your inbox to finish signing up."); // a listed sign-up gets no session
  expect(read("pages/settings.server.ts")).toContain("admin: adminAccess(user)");
  const agents = read("AGENTS.md");
  for (const t of ["## Admin area", "ADMIN_EMAILS", "sign up with an email on `ADMIN_EMAILS` and prove it from the inbox", "no session and no password", "must apply the same rules", "audit_entry", "refused with a 404 on purpose", "set role"]) expect(agents).toContain(t);
  expect(agents).not.toContain("${");
  expect(agents).toContain("Every admin change writes exactly one audit entry");
  expect(agents).toContain("self-delete. The deleted user's email");
  for (const t of ["### Feature switches", "requireFeature(c, \"my-feature\")", "`FEATURES` in `src/app/features.ts`", "`decide()`", "kill switch"]) expect(agents).toContain(t);
  for (const t of ["### Settings", "`SETTINGS` in `src/app/settings.ts`", "await setting(\"my-setting\")", "never a secret"]) expect(agents).toContain(t);
});

test("svelte --admin --payments keeps the feature, plan and plan-feature lists in their declaration files, and the modules re-export them (#105)", async () => {
  const { dir, run } = adminApp({ payments: true });
  await run();
  const read = (f: string) => readFileSync(join(dir, f), "utf8");
  expect(read("src/app/features.ts")).toContain('export const FEATURES = ["example-feature"] as const;');
  expect(read("src/app/features.ts")).toContain('{ "example-feature": ["pro"] }');
  expect(read("src/app/plans.ts")).toContain('name: "pro"');
  const access = read("src/access.ts");
  for (const t of ['import { FEATURES, PLAN_FEATURES } from "./app/features";', "export { FEATURES };", "export { PLAN_FEATURES };"]) expect(access).toContain(t);
  expect(access).not.toContain('["example-feature"]');
  expect(read("src/plans.ts")).toContain('import { PLANS } from "./app/plans";');
  expect(read("src/plans.ts")).not.toContain("lookupKey: \"pro_monthly\"");
  // Every message that says where to declare names the new files.
  for (const f of ["src/access.ts", "pages/admin/features.svelte", "pages/admin/users/[id].svelte", "tests/access-pages.test.ts"]) expect([f, read(f).includes("src/access.ts</code>")]).toEqual([f, false]);
  expect(read("AGENTS.md")).toContain("`PLAN_FEATURES` in `src/app/features.ts`");
  expect(read("AGENTS.md")).toContain("`src/app/plans.ts`");
  // Without --payments the plan features are not written.
  const plain = adminApp({});
  await plain.run();
  expect(readFileSync(join(plain.dir, "src/app/features.ts"), "utf8")).not.toContain("PLAN_FEATURES");
  expect(existsSync(join(plain.dir, "src/app/plans.ts"))).toBe(false);
});

test("svelte --admin --storage checks the user row after an upload; --admin --invite-only reuses the one matcher", async () => {
  const on = adminApp({ storage: true, inviteOnly: true });
  await on.run();
  const route = readFileSync(join(on.dir, "routes/api/files/[name].ts"), "utf8");
  for (const t of ['import { discardIfUserGone, userExists } from "../../../src/upload-guard"', "const user = requireAuth(c);", "discardIfUserGone(key, () => userExists(user.id), storage)"]) expect(route).toContain(t);
  for (const f of ["src/upload-guard.ts", "tests/upload-guard.test.ts"]) expect(existsSync(join(on.dir, f))).toBe(true);
  expect(readFileSync(join(on.dir, "src/admin.ts"), "utf8")).toContain("export const INVITE_ONLY = true;");
  expect(readFileSync(join(on.dir, "src/signup-allowlist.ts"), "utf8")).toContain("export function signupAllowed"); // invite-only's copy, not a second one
  expect(readFileSync(join(on.dir, "env.ts"), "utf8")).toContain('SIGNUP_ALLOWLIST: string().default(""),'); // U4: optional with --admin
  const auth = readFileSync(on.dir + "/auth.ts", "utf8");
  expect(auth).toContain("purge: purgeUserFiles");
  expect(auth.match(/^  databaseHooks:/gm)).toHaveLength(1);
  expect(readFileSync(join(on.dir, "tests/auth-email.test.ts"), "utf8")).toContain("(Reset|Set) your password"); // an invite-only admin app mails an unverified user a set-password link
});

test("--admin --invite-only puts invites in the database: table, module, page, routes, tests, nav entry and the real invite-state", async () => {
  const { dir, run } = adminApp({ inviteOnly: true });
  await run();
  const read = (f: string) => readFileSync(join(dir, f), "utf8");
  for (const f of ["db/schema/invites.ts", "src/invites.ts", "src/lib/invite-entry.ts", "pages/admin/invites.svelte", "pages/admin/invites.server.ts", "routes/api/admin/invites.ts", "routes/api/admin/invites/[id]/revoke.ts", "routes/api/admin/invites/[id]/send.ts", "tests/invites.test.ts", "tests/invites-pages.test.ts", "tests/invites-db.test.ts"])
    expect([f, existsSync(join(dir, f))]).toEqual([f, true]);
  expect(read("db/schema.ts")).toContain('export * from "./schema/admin";\nexport * from "./schema/invites";');
  expect(read("pages/admin/layout.svelte")).toContain('{ href: "/admin", label: "Users" },\n    { href: "/admin/invites", label: "Invites" },\n    { href: "/admin/features", label: "Features" },\n    { href: "/admin/settings", label: "Settings" },\n    { href: "/admin/audit", label: "Audit log" },');
  expect(read("src/invite-state.ts")).toContain("inviteAllowed"); // the real lookup, not the base app's stub
  expect(read("auth.ts")).toContain('import { inviteAllowed } from "./src/invites";');
  expect(read("src/admin.ts")).toContain("INVITE_ONLY = true");
  const agents = read("AGENTS.md");
  for (const t of ["Invites live in the database", "SIGNUP_ALLOWLIST\` is **optional**", "Revoking an invite never touches an existing account", "### Onboarding", "markStep(userId", "invite.added_by_user_id"]) expect([t, agents.includes(t)]).toEqual([t, true]);
  expect(agents).not.toContain("${");
  expect(read("src/app/onboarding.ts")).toContain("export const STEPS"); // the declaration file; the module imports and re-exports it
  expect(read("src/onboarding.ts")).toContain('import { STEPS } from "./app/onboarding"');
  expect(read("db/schema/admin.ts")).toContain('"onboarding_step"');
});

test("--marketing adds the Subscribers page, its export route and a nav entry after Invites (after Users without --invite-only)", async () => {
  for (const [inviteOnly, before] of [[true, "Invites"], [false, "Users"]] as const) {
    const { dir, run } = adminApp({ turnstile: true, marketing: true, inviteOnly });
    await run();
    for (const f of ["pages/admin/subscribers.svelte", "pages/admin/subscribers.server.ts", "routes/api/admin/subscribers/export.ts", "src/lib/csv.ts", "tests/subscribers-db.test.ts"]) expect([f, existsSync(join(dir, f))]).toEqual([f, true]);
    expect(readFileSync(join(dir, "pages/admin/layout.svelte"), "utf8")).toContain(`label: "${before}" },\n    { href: "/admin/subscribers", label: "Subscribers" },\n    { href: "/admin/features", label: "Features" },`);
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain("**Admin Subscribers page** (`/admin/subscribers`, scaffold-owned)");
  }
});

// #117: the sign-up checkbox (unticked, labelled, its answer sent as the consent header) and the Account page's Email preferences, at their own markers.
test("--marketing adds the unticked sign-up checkbox and the Account page's Email preferences; without it both markers stay and nothing is added", async () => {
  for (const inviteOnly of [true, false]) {
    const { dir, run } = adminApp({ turnstile: true, marketing: true, inviteOnly });
    await run();
    const read = (f: string) => readFileSync(join(dir, f), "utf8");
    const up = read("pages/sign-up.svelte");
    for (const t of ['<input id="email-consent" name="emailConsent" type="checkbox" checked={form.data.emailConsent === "on"}', '<label for="email-consent">{SIGN_UP_CONSENT}</label>', 'emailConsent: "" }, { throwOnError: false })']) expect([inviteOnly, t, up.includes(t)]).toEqual([inviteOnly, t, true]);
    expect(up.indexOf('id="email-consent"')).toBeLessThan(up.indexOf('type="submit"'));
    expect(read("pages/sign-up.server.ts")).toContain('f["cf-turnstile-response"], { [CONSENT_HEADER]: f.emailConsent === "on" ? "yes" : "no" })');
    const account = read("pages/settings.svelte");
    for (const t of ["Email preferences", "Verify your email to manage email preferences.", '<label for="list-{list.name}">', 'role="status">Email preferences saved.']) expect([inviteOnly, t, account.includes(t)]).toEqual([inviteOnly, t, true]);
    expect(account.indexOf("email-preferences-title")).toBeLessThan(account.indexOf("zero-stack:account-deletion")); // no --account-deletion here: its marker stays
    expect(read("pages/settings.server.ts")).toContain("preferences: await emailPreferences(user)");
    for (const m of ["sign-up-consent", "email-preferences"]) expect([up + account].join().includes(`zero-stack:${m}`)).toBe(false);
  }
  const { dir, run } = adminApp({});
  await run();
  expect(readFileSync(join(dir, "pages/sign-up.svelte"), "utf8")).toContain("<!-- zero-stack:sign-up-consent -->");
  expect(readFileSync(join(dir, "pages/settings.svelte"), "utf8")).toContain("<!-- zero-stack:email-preferences -->");
  for (const f of ["pages/sign-up.svelte", "pages/sign-up.server.ts", "pages/settings.svelte", "pages/settings.server.ts"]) expect([f, /emailConsent|CONSENT_|Email preferences/.test(readFileSync(join(dir, f), "utf8"))]).toEqual([f, false]);
});

test("--admin without --invite-only has onboarding but no invites", async () => {
  const { dir, run } = adminApp({});
  await run();
  for (const f of ["db/schema/invites.ts", "src/invites.ts", "pages/admin/invites.svelte", "routes/api/admin/invites.ts", "tests/invites.test.ts"]) expect([f, existsSync(join(dir, f))]).toEqual([f, false]);
  expect(readFileSync(join(dir, "src/invite-state.ts"), "utf8")).toContain("async (_email: string): Promise<InviteState> => null");
  expect(readFileSync(join(dir, "src/onboarding.ts"), "utf8")).toContain("export async function markStep");
  expect(readFileSync(join(dir, "pages/admin/layout.svelte"), "utf8")).not.toContain("Invites");
  const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
  expect(agents).toContain("### Onboarding");
  expect(agents).not.toContain("Invites live in the database");
});

test("without --admin none of it exists", async () => {
  const { dir, run } = adminApp({ admin: false });
  await run();
  for (const f of ["src/admin.ts", "pages/admin", "middleware", "db/schema/admin.ts", ".env.admin"]) expect([f, existsSync(join(dir, f))]).toEqual([f, false]);
  expect(readFileSync(join(dir, "db/schema.ts"), "utf8")).not.toContain("schema/admin");
  expect(readFileSync(join(dir, "pages/settings.svelte"), "utf8")).not.toContain("admin list");
  expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).not.toContain("## Admin area");
  expect(readFileSync(join(dir, ".env"), "utf8")).not.toContain("ADMIN_EMAILS");
});

test("svelte --stats ships the stats module, its test and the Overview page, puts Overview first in the admin nav and writes the version; none of it without the flag", async () => {
  const on = adminApp({ stats: true, inviteOnly: true });
  await on.run();
  const read = (f: string) => readFileSync(join(on.dir, f), "utf8");
  for (const f of STATS_FILES) expect([f, existsSync(join(on.dir, f)), scaffoldOwned(f)]).toEqual([f, true, true]);
  expect(read("pages/admin/layout.svelte")).toContain('{ href: "/admin/overview", label: "Overview" },\n    { href: "/admin", label: "Users" },\n    { href: "/admin/invites", label: "Invites" },');
  expect(read("src/stats.ts")).toContain(`export const ZERO_STACK = ${JSON.stringify(JSON.parse(readFileSync("package.json", "utf8")).version)};`);
  expect(read("src/stats.ts")).not.toContain("__ZERO_STACK__");
  for (const t of ["zero-stack:stats-sections", "zero-stack:stats-keys"]) expect(read("src/stats.ts")).toContain(t);
  expect(read("pages/admin/overview.svelte")).toContain("zero-stack:stats-tables");
  expect([existsSync(join(on.dir, "tests/stats-marketing.test.ts")), read("src/stats.ts").includes("marketing"), read("pages/admin/overview.svelte").includes("Mailing lists")]).toEqual([false, false, false]); // no --marketing
  // #190: the route's rate limit binding (its own namespace per app), the optional secret in env.ts and a random dev value in .env.
  expect(read("void.config.ts")).toContain(`"cloudflare": { "ratelimits": [{ "name": "STATS_RATE_LIMIT", "namespace_id": "${rateLimitNamespace(cfg.name)}", "simple": { "limit": 30, "period": 60 } }] },`);
  expect(read("env.ts")).toContain('  STATS_SECRET: string().default(""),');
  expect(read(".env")).toMatch(/^STATS_SECRET=[0-9a-f]{64}$/m);
  const agents = read("AGENTS.md");
  for (const t of ["## Stats", "`readStats()`", "never a name, an email or an id", "tests/stats.test.ts"]) expect([t, agents.includes(t)]).toEqual([t, true]);
  const off = adminApp({});
  await off.run();
  for (const f of STATS_FILES) expect([f, existsSync(join(off.dir, f))]).toEqual([f, false]);
  for (const f of ["void.config.ts", "env.ts", ".env"]) expect([f, existsSync(join(off.dir, f)) && readFileSync(join(off.dir, f), "utf8").includes("STATS_")]).toEqual([f, false]);
  expect(readFileSync(join(off.dir, "pages/admin/layout.svelte"), "utf8")).not.toContain("Overview");
  expect(readFileSync(join(off.dir, "AGENTS.md"), "utf8")).not.toContain("## Stats");
});

// #192: with --marketing the stats module reads the consent module's consentStats, the walk takes the list keys, and the Overview gets the Mailing lists tables.
test("svelte --stats --marketing adds the marketing section, its test and its tables, and keeps each anchor for the next section", async () => {
  const on = adminApp({ stats: true, turnstile: true, marketing: true });
  await on.run();
  const read = (f: string) => readFileSync(join(on.dir, f), "utf8");
  expect([existsSync(join(on.dir, "tests/stats-marketing.test.ts")), scaffoldOwned("tests/stats-marketing.test.ts")]).toEqual([true, true]);
  const stats = read("src/stats.ts");
  expect(stats).toContain('    marketing: await (await import("./consent")).consentStats(now),\n    // zero-stack:stats-sections\n');
  expect(stats).toContain('import { LISTS } from "./app/lists";');
  expect(stats).toMatch(/"unsubscribed30d", \.\.\.\(LISTS as readonly ListDecl\[\]\)\.map\(\(l\) => l\.name\)\]\) KEYS\.add\(k\);\n\/\/ zero-stack:stats-keys\n/);
  const page = read("pages/admin/overview.svelte");
  for (const t of ["<caption>Mailing lists</caption>", "{#each Object.entries(stats.marketing.lists) as [list, n] (list)}", "Unsubscribed in the last 30 days", "<!-- zero-stack:stats-tables -->"]) expect([t, page.includes(t)]).toEqual([t, true]);
  expect(read("tests/stats.test.ts")).toContain('vi.mock("../src/consent"');
  expect(read("src/consent.ts")).toContain("export async function consentStats(");
  // The section reads no table itself: only through the consent module.
  expect(stats).not.toMatch(/from\(consent|consentTable|@schema/);
});

// #191: with --payments the stats installer adds the payments section and fills its anchors; without it none of it exists. The payments installer is unchanged.
test("svelte --stats --payments adds the payments section to readStats, the no-person walk, the Overview and its own test; --stats alone has none of it", async () => {
  const on = adminApp({ stats: true, payments: true });
  await on.run();
  const read = (f: string) => readFileSync(join(on.dir, f), "utf8");
  for (const f of ["src/stats-payments.ts", "tests/stats-payments.test.ts"]) expect([f, existsSync(join(on.dir, f)), scaffoldOwned(f)]).toEqual([f, true, true]);
  const stats = read("src/stats.ts");
  for (const t of [
    'import { PAYMENTS_KEYS, PAYMENTS_META, paymentsStats } from "./stats-payments";',
    "    payments: await paymentsStats(now),\n    // zero-stack:stats-sections",
    "for (const k of PAYMENTS_KEYS) KEYS.add(k);\n// zero-stack:stats-keys\n",
    "const META = new Map([...PAYMENTS_META, ",
  ])
    expect([t, stats.includes(t)]).toEqual([t, true]);
  expect(read("tests/stats.test.ts")).toContain('vi.mock("../src/stats-payments", ');
  const page = read("pages/admin/overview.svelte");
  for (const t of ["<caption>Billing</caption>", "Couldn't read prices from Stripe, so revenue is not shown.", "Revenue is at list prices", "  <!-- zero-stack:stats-tables -->"]) expect([t, page.includes(t)]).toEqual([t, true]);
  // The MRR line formats through a function in the script: `{@const}` warns from Svelte 5.62 and a declaration tag does not parse before 5.56 (docs/facts.md).
  expect(page).toContain('  const money = (amount: number, currency: string) => {\n    const f = new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() });\n    return f.format(amount / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2));\n  };\n</script>\n');
  expect(page).toContain("<data value={m.amount}>{money(m.amount, m.currency)}</data>");
  expect(page).not.toMatch(/\{@?const /);
  expect(read("AGENTS.md")).toContain("list-price MRR");
  const off = adminApp({ stats: true });
  await off.run();
  for (const f of ["src/stats-payments.ts", "tests/stats-payments.test.ts"]) expect([f, existsSync(join(off.dir, f))]).toEqual([f, false]);
  expect(readFileSync(join(off.dir, "src/stats.ts"), "utf8")).not.toContain("payments");
  expect(readFileSync(join(off.dir, "pages/admin/overview.svelte"), "utf8")).not.toMatch(/Billing|money/);
  expect(readFileSync(join(off.dir, "AGENTS.md"), "utf8")).not.toContain("list-price MRR");
});

test("svelte --stats --payments --marketing: each section's test stands in for the other section's reader, and both sections share the anchors", async () => {
  const on = adminApp({ stats: true, payments: true, turnstile: true, marketing: true });
  await on.run();
  const read = (f: string) => readFileSync(join(on.dir, f), "utf8");
  expect(read("tests/stats-marketing.test.ts")).toContain('vi.mock("../src/stats-payments", ');
  expect(read("tests/stats-payments.test.ts")).toContain('vi.mock("../src/consent", ');
  const stats = read("src/stats.ts");
  expect(stats).toContain("    marketing: await (await import(\"./consent\")).consentStats(now),\n    payments: await paymentsStats(now),\n    // zero-stack:stats-sections\n");
  expect(stats).toContain("KEYS.add(k);\nfor (const k of PAYMENTS_KEYS) KEYS.add(k);\n// zero-stack:stats-keys\n");
});

// #190: the stats route's only credential is the secret. It and the modules it imports read no session, cookie or Origin.
test("GET /api/stats imports only Void, its env and the stats modules, and no session, cookie or Origin is read on its path", () => {
  const code = (f: string) => readFileSync(join("template/stats/svelte", f), "utf8").replace(/\/\/.*$/gm, "");
  const route = code("routes/api/stats.ts");
  expect([...route.matchAll(/from "([^"]+)"/g)].map((m) => m[1])).toEqual(["void", "void/env", "../../src/stats", "../../src/stats-secret"]);
  expect(route).toMatch(/export const GET = /);
  expect(route).not.toMatch(/export const (POST|PUT|PATCH|DELETE)/);
  for (const f of ["routes/api/stats.ts", "src/stats.ts", "src/stats-secret.ts", "../payments/src/stats-payments.ts"]) expect([f, code(f).match(/void\/auth|getUser|getSession|session|cookie|origin/i)?.[0] ?? null]).toEqual([f, null]);
});

test("each app's rate limit namespace is a positive integer string, the same for the same name and different across names", () => {
  const ids = ["app", "shop", "party-app", "app2"].map(rateLimitNamespace);
  for (const id of ids) expect(id).toMatch(/^[1-9]\d{0,9}$/);
  expect(new Set(ids).size).toBe(ids.length);
  expect(rateLimitNamespace("shop")).toBe(ids[1]!);
});

test("--stats on an admin layout without the Users nav entry is the anchor error", () => {
  const dir = tmp();
  mkdirSync(join(dir, "pages/admin"), { recursive: true });
  writeFileSync(join(dir, "pages/admin/layout.svelte"), '  const NAV = [\n    { href: "/admin", label: "People" },\n  ];\n');
  expect(() => installStats(dir, "app")).toThrow(/Anchor .*Users.* not found in pages\/admin\/layout\.svelte/);
});

test("--admin on a schema without the expected import is the anchor error", async () => {
  const { dir, run } = adminApp({}, 'export const x = 1;\n');
  await expect(run()).rejects.toThrow(/Anchor .* not found in db\/schema\.ts \(create-void@\d/);
  expect(existsSync(dir)).toBe(false);
});

test("the lint layer extends Cloudflare's config with zero-stack's rules, and a changed vite.config.ts is a hard error", () => {
  const dir = tmp();
  writeFileSync(join(dir, "vite.config.ts"), VITE);
  installLint(dir);
  const vite = readFileSync(join(dir, "vite.config.ts"), "utf8");
  expect(vite).toContain("extends: [cloudflare, zeroStack],");
  expect(vite.indexOf("const zeroStack = {")).toBeLessThan(vite.indexOf("export default defineConfig("));
  expect(vite).toContain('import type { OxlintConfig } from "vite-plus/lint";');
  expect(vite).toContain("lint: {\n    options: { typeAware: true, typeCheck: true },\n    extends: [cloudflare, zeroStack],");
  for (const rule of ['"no-console": "off"', 'curly: "off"', '"@nkzw/no-instanceof": "off"', '"typescript/no-unsafe-call": "off"', 'files: ["tests/**", "**/*.test.ts"]']) expect(vite).toContain(rule);
  expect(() => installLint(dir)).toThrow(/Anchor "extends: \[cloudflare\],"/); // run twice: the anchor is gone
  writeFileSync(join(dir, "vite.config.ts"), 'export default defineConfig({\n  lint: {},\n});\n');
  expect(() => installLint(dir)).toThrow(/Anchor "extends: \[cloudflare\]," not found in vite\.config\.ts \(create-void@\d/);
});
