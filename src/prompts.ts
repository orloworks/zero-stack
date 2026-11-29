import { cancel, confirm, isCancel, select, text } from "@clack/prompts";
import { FEATURE_LIST, FRAMEWORKS, type Framework, type FlagInput, impliedKeys } from "./flags";

export type Ui = {
  text(message: string): Promise<string>;
  confirm(message: string): Promise<boolean>;
  select<T extends string>(message: string, options: readonly T[], initial: T): Promise<T>;
};

const guard = <T>(v: T | symbol): T => {
  if (isCancel(v)) {
    cancel("Cancelled.");
    process.exit(1);
  }
  return v as T;
};

export const clackUi: Ui = {
  text: async (message) => guard<string>(await text({ message })),
  confirm: async (message) => guard<boolean>(await confirm({ message, initialValue: false })),
  // clack's Option<T> is a conditional type TypeScript can't resolve for a generic T; the value is always one of `options`.
  select: async (message, options, initial) =>
    (guard<string>(await select<string>({ message, options: options.map((value) => ({ value, label: value })), initialValue: initial }))) as typeof initial,
};

// "Set up now?" defaults to yes, and a cancel there is a no: the app is already made, so init goes on to the handoff and exits 0.
export const setupUi: Pick<Ui, "confirm"> = { confirm: async (message) => (await confirm({ message, initialValue: true })) === true };

// Asks only for what flags left undefined; the result goes through validateFlags like flag-only input.
export async function fillPrompts(
  input: Partial<FlagInput>,
  ui: Ui,
): Promise<FlagInput> {
  const out = { ...input };
  out.name ??= await ui.text("Project name");
  out.framework ??= await ui.select<Framework>("Framework", FRAMEWORKS, "svelte");
  // On, or implied by a feature that is on, however many steps away (invite-only -> email -> auth).
  const implies = (g: (typeof FEATURE_LIST)[number], key: string) => (impliedKeys(g) as readonly string[]).includes(key);
  const isOn = (key: string): boolean => !!out[key as keyof typeof out] || FEATURE_LIST.some((g) => implies(g, key) && isOn(g.key));
  const needsAuth = (key: string): boolean => {
    const f = FEATURE_LIST.find((g) => g.key === key);
    return key === "auth" || (!!f && impliedKeys(f).some(needsAuth));
  };
  for (const f of FEATURE_LIST) {
    // Skipped when a feature already on implies this one, when the framework excludes it, or when auth (add-ons) is off.
    // shadcn is asked even when Tailwind was declined; choosing it implies Tailwind (validateFlags).
    const implied = FEATURE_LIST.some((g) => implies(g, f.key) && isOn(g.key));
    const allowed = !f.frameworks || f.frameworks.includes(out.framework);
    if (out[f.key] === undefined && !implied && allowed && (f.key === "auth" || !needsAuth(f.key) || isOn("auth")))
      (out as Record<string, unknown>)[f.key] = await ui.confirm(f.prompt);
  }
  return out as FlagInput;
}
