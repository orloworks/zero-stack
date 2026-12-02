import { argv, FEATURE_LIST, FRAMEWORKS } from "../src/flags";

// The ci:full permutations. Every framework with all flags valid for it (derived from FEATURE_LIST), plus single-flag and bare runs.
// Add-on runs that exercise an installed add-on are added by the ticket that implements it.
const all = (fw: string) => FEATURE_LIST.filter((f) => !f.frameworks || f.frameworks.includes(fw)).flatMap(argv);
export const MATRIX: { name: string; args: string[] }[] = [
  ...FRAMEWORKS.map((fw) => ({ name: `${fw}-all`, args: ["--framework", fw, ...all(fw)] })),
  { name: "bare", args: [] },
  { name: "auth", args: ["--auth"] },
  { name: "svelte-auth", args: ["--framework", "svelte", "--auth"] },
  { name: "svelte-account-deletion", args: ["--framework", "svelte", "--account-deletion"] },
  { name: "svelte-email", args: ["--framework", "svelte", "--auth", "--email"] },
  { name: "svelte-turnstile", args: ["--framework", "svelte", "--auth", "--turnstile"] },
  { name: "svelte-invite-only", args: ["--framework", "svelte", "--auth", "--invite-only"] },
  { name: "svelte-admin", args: ["--framework", "svelte", "--admin"] },
  { name: "svelte-admin-storage", args: ["--framework", "svelte", "--admin", "--storage"] },
  { name: "svelte-admin-invite-only", args: ["--framework", "svelte", "--admin", "--invite-only"] },
  { name: "svelte-upgrade", args: ["--framework", "svelte", "--admin", "--upgrade"] }, // gate-only flag: the upgrade honesty test (#101)
  { name: "svelte-upgrade-payments", args: ["--framework", "svelte", "--auth", "--payments", "--admin", "--upgrade"] }, // the same, with the plans list and plan features (#105)
  { name: "svelte-upgrade-baseline", args: ["--framework", "svelte", "--admin", "--baseline"] }, // gate-only flag: upgrade from the pinned baseline (#102)
  { name: "svelte-upgrade-add", args: ["--framework", "svelte", "--admin", "--add", "payments", "--add", "marketing"] }, // gate-only flag: add-ons turned on later equal a fresh scaffold and pass its checks (#162)
  { name: "svelte-marketing", args: ["--framework", "svelte", "--marketing", "--account-deletion"] }, // joining, confirming, leaving and deleting (#113)
  { name: "svelte-upgrade-marketing", args: ["--framework", "svelte", "--marketing", "--stats", "--upgrade"] }, // the honesty scenario edits the lists file too (#113); a --stats app upgrades with no conflict (#189)
  { name: "svelte-stats", args: ["--framework", "svelte", "--stats", "--marketing", "--payments"] }, // the admin Overview and the stats module (#189), with the marketing (#192) and payments (#191) sections
  { name: "svelte-payments", args: ["--framework", "svelte", "--auth", "--payments", "--account-deletion"] }, // deletion without --admin (#84)
  { name: "svelte-payments-admin", args: ["--framework", "svelte", "--auth", "--payments", "--admin"] }, // admin removal without self-service deletion (#84)
  { name: "svelte-guided", args: ["--framework", "svelte", "--guided"] }, // gate-only flag: guided init in a pseudo-terminal, "Set up now?" answered no (#174)
  { name: "svelte-deploy-workflow", args: ["--framework", "svelte", "--deploy-workflow"] }, // the GitHub deploy workflow file and its setup step (#168)
  { name: "storage", args: ["--storage"] },
  { name: "svelte-secrets", args: ["--framework", "svelte", ...argv(FEATURE_LIST.find((f) => f.flag === "secrets")!)] },
  { name: "svelte-storage-deletion", args: ["--framework", "svelte", "--storage", "--account-deletion"] },
  { name: "tailwind", args: ["--tailwind"] },
  { name: "zod-rpc", args: ["--zod-rpc"] },
];
