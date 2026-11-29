import { defineHandler } from "void";

// The pattern for a route that exists only for tests: the `.dev` suffix makes Void serve it under `vp dev` and leave it out of every build,
// so it never reaches production. Copy this file for a real test route (a forced failure, a planted row); delete it once you have one.
export const GET = defineHandler(() => ({ ok: true }));
