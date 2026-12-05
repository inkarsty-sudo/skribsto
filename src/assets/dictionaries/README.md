# Bundled spellcheck dictionaries

Every language the spellcheck picker offers ships with the app — no
system packages (`hunspell-en-us` & friends), no first-run download, no
network. Each folder holds one hunspell pair (`index.aff` + `index.dic`)
plus the upstream license.

| Folder | Language | Source (npm) | License |
|---|---|---|---|
| `en-US` | English (US) | [`typo-js`](https://www.npmjs.com/package/typo-js) (vendored inside node_modules, bundled by Vite) | see typo-js |
| `fr` | Français | [`dictionary-fr`](https://www.npmjs.com/package/dictionary-fr) | MPL-2.0 |
| `de` | Deutsch | [`dictionary-de`](https://www.npmjs.com/package/dictionary-de) | GPL-2.0 OR GPL-3.0 |
| `es-MX` | Español (México) | [`dictionary-es-mx`](https://www.npmjs.com/package/dictionary-es-mx) | GPL-3.0 OR LGPL-3.0 OR MPL-1.1 |
| `it` | Italiano | [`dictionary-it`](https://www.npmjs.com/package/dictionary-it) | GPL-3.0 |
| `pt` | Português | [`dictionary-pt`](https://www.npmjs.com/package/dictionary-pt) | LGPL-3.0 OR MPL-2.0 |
| `nl` | Nederlands | [`dictionary-nl`](https://www.npmjs.com/package/dictionary-nl) | BSD-3-Clause OR CC-BY-3.0 |
| `ru` | Русский | [`dictionary-ru`](https://www.npmjs.com/package/dictionary-ru) | BSD-3-Clause |
| `cs` | Čeština | [`dictionary-cs`](https://www.npmjs.com/package/dictionary-cs) | GPL-2.0 |
| `pl` | Polski | [`dictionary-pl`](https://www.npmjs.com/package/dictionary-pl) | GPL-3.0 OR LGPL-3.0 OR MPL-2.0 |

All packages are the [wooorm/dictionaries](https://github.com/wooorm/dictionaries)
project (mirrors of the LibreOffice/SCOWL and native-language dictionary
projects). The files are redistributed **unmodified**, each under its own
license — the `LICENSE` file beside every pair is the upstream text.

To update a pair: download the package tarball from the npm registry,
replace `index.aff` / `index.dic` / `LICENSE`, and run `npm test` (the
bundled-dictionaries test parses every pair and checks sample words).
