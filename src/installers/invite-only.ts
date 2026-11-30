import { cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { editFile, replaceAnchor } from "../anchor";

const here = join(dirname(fileURLToPath(import.meta.url)), "../../template/auth/invite-only");
const EMAIL_TEST = "tests/auth-email.test.ts";
const PAGE = "pages/sign-up.svelte";
const SERVER = "pages/sign-up.server.ts";
const PASSWORD_FIELD =
  '    <label for="password">Password</label>\n    <input id="password" bind:value={form.data.password} name="password" type="password" autocomplete="new-password" minlength="8" required aria-invalid={invalid || undefined} aria-describedby={message ? "password-hint form-error" : "password-hint"} />\n    <p id="password-hint">At least 8 characters</p>\n';
const SIGN_IN = "src/lib/auth-form.ts"; // signInAction
// One message for "not verified yet" and "wrong password", so sign-in can't tell a probe who is on the list (an uninvited address has no user row, so it can only ever say wrong password).
const SIGN_IN_MESSAGE = "Wrong email or password, or the email isn't verified yet. If you just signed up, check your inbox for the link.";
const DEFINE = "define({ defaults: { emailAndPassword: { enabled: true } }, env: {} });";

// --invite-only on svelte: the matcher and its test, and the sign-up and sign-in actions' answers. The check itself is a part of the composed auth.ts, the key a part of env.ts.
// Sign-up needs a verified email and asks for no password (the set-password link does), so it never signs in: the page shows one notice after an invited sign-up and after a refused one (Better Auth answers the
// refused one with a 200 and a placeholder user; a 403 SIGNUP_INVITE_ONLY, from any other route to the hook, is shown the same), so it never reveals who is on the list.
// The email add-on's test signs a user up through the real hook, so it gets an allowlist (an empty one would refuse the sign-up).
export function installInviteOnly(dir: string): void {
  cpSync(here, dir, { recursive: true, force: false, errorOnExist: true });
  editFile(dir, SERVER, (s) => {
    // The inbox owner picks the password through the mailed set-password link; the server replaces whatever a sign-up sends with a random one.
    s = replaceAnchor(s, 'password: f.password ?? ""', 'password: ""', SERVER);
    return replaceAnchor(s, "outcome.set(c, res.ok ? { sent: true }", 'outcome.set(c, res.ok || res.code === "SIGNUP_INVITE_ONLY" ? { sent: true }', SERVER);
  });
  editFile(dir, PAGE, (s) => {
    s = replaceAnchor(s, '{ name: "", email: "", password: ""', '{ name: "", email: ""', PAGE); // with or without Turnstile's field after it
    return replaceAnchor(s, PASSWORD_FIELD, "", PAGE);
  });
  editFile(dir, SIGN_IN, (s) =>
    replaceAnchor(
      s,
      "signInOutcome.set(c, { code: res.code, message: res.message });",
      `signInOutcome.set(c, { code: res.code, message: res.code === "EMAIL_NOT_VERIFIED" || res.code === "INVALID_EMAIL_OR_PASSWORD" ? "${SIGN_IN_MESSAGE}" : res.message });`,
      SIGN_IN,
    ),
  );
  // --invite-only implies --email (validateFlags), so the email add-on's test is always there.
  editFile(dir, EMAIL_TEST, (s) => {
    for (const decl of ["const { emailAndPassword } = ", "const options = "])
      s = replaceAnchor(s, decl + DEFINE, decl + DEFINE.replace("env: {}", 'env: { SIGNUP_ALLOWLIST: "@example.com" }'), EMAIL_TEST);
    return s;
  });
}
