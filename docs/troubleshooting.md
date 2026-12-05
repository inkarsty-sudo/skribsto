# Troubleshooting

| Symptom | Fix |
|---|---|
| `Could not get lock … dpkg` while installing | `unattended-upgrades` is still running after boot — the installer waits up to 10 minutes for it. If it never clears: `sudo systemctl stop apt-daily-upgrade.service`, then `sudo dpkg --configure -a`, then re-run. In a hurry? `install.sh --appimage` skips apt entirely. **Never delete the lock file.** |
| Installer says checksum mismatch | The download was corrupted (or the release is being re-cut). Re-run the installer; if it persists, the `SHA256SUMS` on the release and the asset disagree — please open a bug report with the tag name. |
| Installer seems to ignore new behaviour | `raw.githubusercontent.com` caches the script for a few minutes after a push — wait and re-run, or append `?v=2` to the URL to bypass the cache |
| AppImage warns about webkit | install the runtime the warning names (`libwebkit2gtk-4.1-0 …` on Debian/Ubuntu) |
| Keyring unavailable | keys fall back to a 0600 file under the project; nothing breaks |
| Search or counts look stale | **Re-index** in the top bar rebuilds the index from disk |
| Index seems corrupt | close the book, delete `index.db`, reopen — it rebuilds from the Markdown |
| A provider answers 4xx | check the profile's model name and key with **test**. 429 = rate limit; the chat shows the provider's own message (use **Inspect prompt** to see what was sent) |
| Ollama not detected | make sure its server is running (`ollama serve`, port 11434) |
| A plugin misbehaves | Ctrl+K → **Manage plugins** → disable it; plugins are local scripts with full trust, so only install ones you wrote or trust |
| Editor spellcheck underlines everything | pick the dictionary language in settings; the ignore list is per-project (`spell_ignores`) |

Still stuck? Open a bug report with the version, distro, and terminal
output — see the [issue templates](../.github/ISSUE_TEMPLATE/).
