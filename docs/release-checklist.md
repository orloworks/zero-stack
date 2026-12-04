# Release checklist

zero-stack is published to npm as `create-zero-stack` (`bun create zero-stack <dir>`), and every release is also a git tag that `bunx github:orloworks/zero-stack#v<version> <dir>` runs. It is published from the owner's machine only, never from GitHub Actions. Do these in order. Stop at the first failure.

1. On a release branch, bump `version` in `package.json`, add a `CHANGELOG.md` entry, and update the tag in the README's usage line.
2. `bun scripts/ci-full.ts --force` is green on the release commit, with a clean tree.
3. `bun scripts/bump-void.ts --check` prints nothing: the `create-void` pin is the latest release. If it prints a newer version, bump it (`bun scripts/bump-void.ts`, then read the Void docs pages it lists that this repo relies on, and re-check `docs/cloudflare-routing.md`), then re-run step 2. Releasing on an older pin needs a reason written in the release notes.
4. Merge the release PR. Then tag the merge commit and create the release (neither triggers Actions):
   `git tag v<version> <sha> && git push origin v<version> && gh release create v<version> --notes-file <notes>`
5. Smoke-test the tag from an empty temp dir: `bunx github:orloworks/zero-stack#v<version> app --framework svelte --auth`, then run `bun run verify` in `app`.
6. Move the upgrade baseline (`UPGRADE_BASELINE` in `src/versions.ts`) to the PREVIOUS release: the newest tag, older than the one being cut, whose scaffold writes a manifest. Never to the release being cut: the baseline would then equal this code, the upgrade would change nothing, and the gate fails ("too new"). Use that tag's commit sha, on a branch, and run `bun scripts/gate.ts --framework svelte --admin --baseline` before merging it (the gate fetches the baseline from GitHub). At the first release that carries the seam, leave the current commit pin (the merge of #101) as it is; at the release after it, move the pin to that first tag.
   The first time `UPGRADE_BASELINE` moves to a release containing #220, `baselineGate` in `scripts/gate/checks/upgrade.ts` fails by design because the baseline already writes unpadded `AGENTS.md` tables and the #220 positive control finds no padded row. In the same change that moves the baseline, remove the #220 padded-to-unpadded assertions from `baselineGate` and keep the fresh-scaffold and `vp check --fix` checks.
7. Publish from the owner's machine, on the tagged commit with a clean tree (after step 2's uncached `ci:full` and step 4's tag). First time, or after the token expires, store the token: `! bash scripts/release-wizard.sh npm-token`. Then `git checkout v<version> && npm publish` (enter the one-time code when asked). Never publish from GitHub Actions.
8. `npm view create-zero-stack version` prints `<version>`, the tag without its `v`.
9. Post-release check, done by the owner on a clean machine (Bun and real Node on `PATH`, no zero-stack checkout): in an empty temp dir, `bun create zero-stack@<version> smoke --framework svelte --auth`, then `bun run verify` in `smoke`; again in a second empty dir with `npm create zero-stack@<version> -- smoke --framework svelte --auth` (npm keeps flags before `--` for itself).
10. Optional, done by the owner: deploy that app to a throwaway Cloudflare account and sign up.

A tag is never moved. A bad release gets a new patch version.
