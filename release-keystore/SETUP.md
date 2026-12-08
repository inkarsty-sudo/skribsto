# Stable APK signing — one-time setup

Release APKs are currently **debug-signed** (each CI run uses a fresh
throwaway key, so a new version cannot install over the previous one).
The project keystore for stable, updatable signatures is generated and
kept here — it is excluded from git. Two repository secrets activate it:

```bash
# from the repository root, with GitHub CLI authenticated as a repo admin
gh secret set ANDROID_KEYSTORE_B64 < release-keystore/skribsto.p12.b64
printf '%s' "$(cat release-keystore/password.txt)" | gh secret set ANDROID_KEYSTORE_PASSWORD
```

Or in the GitHub UI: **Settings → Secrets and variables → Actions →
New repository secret**, once with the contents of
`skribsto.p12.b64`, once with the contents of `password.txt`.

After that, every release builds the APK in release mode, signed with
this key, and each version updates the previous install. Until then the
workflow keeps the old debug-signed fallback so releases never break.

**Lose this folder and the secrets, and no future build can update an
installed app** — back the two files up somewhere safe and offline.
