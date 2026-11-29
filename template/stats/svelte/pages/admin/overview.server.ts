import { defineHandler, defineHead, type InferProps } from "void";
import { requireAdmin } from "../../src/admin";
import { readStats } from "../../src/stats";

export type Props = InferProps<typeof loader>;

// Read-only: no form and no action. `stats: null` is a failed load, shown as an alert, never as zeros. The numbers come from src/stats.ts, never from the tables here.
export const loader = defineHandler(async (c) => {
  requireAdmin(c);
  try {
    return { stats: await readStats() };
  } catch (e) {
    console.error("admin overview load failed", e);
    return { stats: null };
  }
});

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Admin: Overview" }));
