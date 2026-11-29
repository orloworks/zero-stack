// The stats module: the counts this app reports about itself, never about a person. The admin Overview page reads them through readStats, and so will
// anything else that reports them; nothing else reads the tables for stats. Every value is a count, a date or a version: never a name, an email or an id.

import type { SQL } from "void/db";

// Bumped only on a breaking change to the shape below; adding a field is not breaking.
export const FORMAT = 1;
// The zero-stack release that made this file (written at scaffold time; an upgrade replaces it).
export const ZERO_STACK = "__ZERO_STACK__";

const DAY = 24 * 60 * 60 * 1000;

// void/db is imported on use, as in src/admin.ts.
const store = async () => ({ ...(await import("void/db")), ...(await import("../.void/better-auth-schema")) });

// Users: windows are rolling (now minus 7 or 30 days, UTC). "Signed in" is lastSignInAt in the window (written on every session create).
export async function usersStats(now: Date) {
  const { db, sql, count, eq, gte, userTable: u } = await store();
  const since = (days: number) => new Date(now.getTime() - days * DAY);
  const n = (where: SQL) => sql<number>`count(case when ${where} then 1 end)`.mapWith(Number);
  const [row] = await db
    .select({
      total: count(),
      verified: n(eq(u.emailVerified, true)),
      new7d: n(gte(u.createdAt, since(7))),
      new30d: n(gte(u.createdAt, since(30))),
      signedIn7d: n(gte(u.lastSignInAt, since(7))),
      signedIn30d: n(gte(u.lastSignInAt, since(30))),
      banned: n(eq(u.banned, true)),
    })
    .from(u);
  return row;
}

// The whole report. Sections for add-ons the app does not have are absent, never zeros.
export async function readStats(now: Date = new Date()) {
  return {
    format: FORMAT,
    zeroStack: ZERO_STACK,
    generatedAt: now.toISOString(),
    users: await usersStats(now),
    // zero-stack:stats-sections
  };
}

export type Stats = Awaited<ReturnType<typeof readStats>>;
