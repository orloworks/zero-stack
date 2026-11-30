// Your mailing lists: declare one by adding it to LISTS, with a lower-case name, a label and a description. People join a list on the subscribe page and
// leave it from the link in a mail; the label and description are what they are shown and what the consent record keeps as the wording they agreed to.
// Every address needs a confirmation from its own inbox before it receives anything. Marketing mail never goes through the sign-in mail sender.
// This file holds only the lists, so an upgrade never conflicts with it. Rows for a list that is no longer declared are ignored.
import type { ListDecl } from "../lib/consent-core";

export const LISTS = [{ name: "newsletter", label: "Newsletter", description: "Product news from us, now and then." }] as const satisfies readonly ListDecl[];

// The other sites allowed to post the subscribe form (the snippet in AGENTS.md), each an origin: scheme and host, no path, such as "https://www.acme.com".
// None by default. Add each one's hostname to the Turnstile widget too (docs/setup.md). Keep this declaration last in the file: the setup check reads from here.
export const FORM_ORIGINS: ReadonlyArray<string> = [];
