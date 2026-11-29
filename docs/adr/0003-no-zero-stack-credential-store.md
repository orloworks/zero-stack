# No zero-stack credential store: a secrets manager is the only way to share secrets across apps

Guided init reuses what the machine already holds: the CLI logins for Cloudflare, `cf`, Stripe and `gh`. A value the owner enters by hand is reused across apps only through a secrets manager (Infisical, with `--secrets infisical`), which stays optional in the public scaffold. Without one, each app's setup wizard asks for its values once and stores them in that app's Void secrets. zero-stack keeps no token or key file of its own, in the home folder or the OS keychain. A second store would be one more place a secret can leak or go stale, built only for users who skipped the first. And the owner's rule is that every secret goes through a secrets manager and a wizard, never by hand (2026-11-28).

## Considered options

- **A zero-stack store** (`~/.zero-stack/` or the OS keychain): rejected for the reasons above.
- **Infisical required:** rejected because the scaffold is public, and an outside user may have no Infisical account.
