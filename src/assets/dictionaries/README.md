# Bundled spellcheck dictionaries

All 33 languages the spellcheck picker offers ship with the app — no
system packages (`hunspell-en-us` & friends), no first-run download, no
network. Each folder holds one hunspell pair (`index.aff` + `index.dic`)
plus the upstream license.

| Folder | Language | License |
|---|---|---|
| `bg` | Български | GPL-2.0 OR LGPL-2.1 OR MPL-1.1 (npm metadata; file has no license text) |
| `ca` | Català | GPL · LGPL |
| `cs` | Čeština | GPL |
| `da` | Dansk | GPL · LGPL · MPL |
| `de` | Deutsch | GPL |
| `el` | Ελληνικά | GPL · LGPL · MPL |
| `en-GB` | English (UK) | BSD |
| `es` | Español (España) | GPL · LGPL · MPL |
| `es-MX` | Español (México) | GPL · LGPL · MPL |
| `et` | Eesti | LGPL-2.1 (npm metadata) |
| `fr` | Français | MPL |
| `hr` | Hrvatski | LGPL |
| `hu` | Magyar | GPL · LGPL · MPL |
| `is` | Íslenska | CC-BY |
| `it` | Italiano | GPL · LGPL |
| `ko` | 한국어 | GPL · LGPL · MPL · CC-BY |
| `lt` | Lietuvių | BSD |
| `lv` | Latviešu | LGPL |
| `mk` | Македонски | GPL · LGPL |
| `nb` | Norsk (bokmål) | GPL |
| `nl` | Nederlands | BSD · CC-BY |
| `pl` | Polski | GPL · LGPL · MPL · CC-BY |
| `pt` | Português | LGPL · MPL |
| `ro` | Română | GPL · LGPL · MPL |
| `ru` | Русский | BSD |
| `sk` | Slovenčina | GPL · LGPL · MPL |
| `sl` | Slovenščina | GPL · LGPL |
| `sr` | Српски | LGPL · MPL · CC-BY |
| `sv` | Svenska | GPL · LGPL |
| `tr` | Türkçe | MIT |
| `uk` | Українська | GPL · LGPL |
| `vi` | Tiếng Việt | GPL-3.0 |
| *(typo-js)* | English (US) | SCOWL (permissive, via typo-js) |

All packages are the [wooorm/dictionaries](https://github.com/wooorm/dictionaries)
project (mirrors of the LibreOffice/SCOWL and native-language dictionary
projects). The files are redistributed **unmodified**, each under its own
license — the `LICENSE` file beside every pair is the upstream text.

To update a pair: download the package tarball from the npm registry,
replace `index.aff` / `index.dic` / `LICENSE`, and run `npm test` (the
bundled-dictionaries test parses every pair and checks sample words).
