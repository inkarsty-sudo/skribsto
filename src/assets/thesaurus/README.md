# Bundled offline thesaurus

`moby.json` — the **Moby Thesaurus I** (Grady Ward), the classic writer's
synonym list: 30,195 headwords with their synonym sets.

- **Source:** Project Gutenberg eBook #3202 (public domain in the USA),
  mirrored by the GITenberg project (`files/mthesaur.txt`).
- **Processing:** headwords lowercased and restricted to ASCII words and
  phrases; each entry keeps its first 15 synonyms in source order;
  serialized as compact JSON (5.8 MB).
- **License:** public domain (USA). See
  https://www.gutenberg.org/ebooks/3202

Loaded lazily on first use through the app's own assets (same `?url`
mechanism as the spellcheck dictionaries) — no network, ever.
