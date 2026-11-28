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
};

`;

// Runs for every framework: create-void 1.12's lint block extends Cloudflare's config, which the generated code would not pass as is.
export function installLint(dir: string): void {
  const f = "vite.config.ts";
  editFile(dir, f, (s) => {
    s = replaceAnchor(s, "export default defineConfig(", `${LAYER}export default defineConfig(`, f);
    return replaceAnchor(s, "extends: [cloudflare],", "extends: [cloudflare, zeroStack],", f);
  });
}
