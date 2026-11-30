import { defineHead } from "void";

// Where the subscribe form on another site lands (POST /api/lists/subscribe answers 303 here), whoever the address belongs to.
// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Check your inbox" }));
