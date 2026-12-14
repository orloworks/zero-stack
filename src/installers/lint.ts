import { editFile, replaceAnchor } from "../anchor";

// zero-stack's layer over create-void's Cloudflare lint config. Rules are off only where a deliberate repo convention conflicts.
const LAYER = `// zero-stack's lint layer, on top of Cloudflare's config.
const zeroStack = {
  rules: {
    "no-console": "off", // server code logs failures on purpose, never values
    curly: "off", // compact one-line guards
    "@nkzw/no-instanceof": "off", // APIError and Refuse are checked by class on purpose
  },
  overrides: [
    {
      files: ["tests/**", "**/*.test.ts"],
      rules: {
        // mocks and fakes cast on purpose
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/no-unnecessary-type-assertion": "off", // its fix strips the \`as any\` that loosens a fake, then the test fails the type check
        "quality/no-chained-type-assertions": "off",
        // fakes read rows back loosely and stand in for objects and requests; a helper stays beside the case that owns it
        "quality/no-unknown-returns": "off",
        "quality/no-unsafe-dictionary-type": "off",
        "quality/no-known-value-widening": "off",
        "quality/no-object-parameters": "off",
        "unicorn/consistent-function-scoping": "off",
      },
    },
  ],
} satisfies OxlintConfig; // keeps "off" a rule value, not a string, for the type check

`;

const CF_IMPORT = 'import cloudflare from "@cloudflare/oxlint-config/vite-plus";';

// Runs for every framework: create-void 1.12's lint block extends Cloudflare's config, which the generated code would not pass as is.
export function installLint(dir: string): void {
  const f = "vite.config.ts";
  editFile(dir, f, (s) => {
    s = replaceAnchor(s, "export default defineConfig(", `${LAYER}export default defineConfig(`, f);
    s = replaceAnchor(s, "extends: [cloudflare],", "extends: [cloudflare, zeroStack],", f);
    s = replaceAnchor(s, CF_IMPORT, `${CF_IMPORT}\nimport type { OxlintConfig } from "vite-plus/lint";`, f);
    // Cloudflare's config already lists type-aware rules (no-floating-promises, no-unsafe-*); this turns on the full type check, tests and config included.
    // create-void 1.15 writes this line itself; adding it again is a duplicate key.
    if (s.includes("options: { typeAware: true, typeCheck: true },")) return s;
    return replaceAnchor(s, "lint: {", "lint: {\n    options: { typeAware: true, typeCheck: true },", f);
  });
}
