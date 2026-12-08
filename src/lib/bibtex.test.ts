/**
 * BibTeX parser (item 14) — pure, fixture-driven.
 */
import { describe, expect, it } from "vitest";
import { bibToCitation, parseBibtex } from "./bibtex";

describe("parseBibtex", () => {
  it("parses braced and quoted fields with nested braces", () => {
    const bib = `
      @article{smith2020,
        author = {Smith, Jane and Doe, John},
        title = {On {Writing} Well},
        year = 2020,
        publisher = "Acme Press",
      }
    `;
    const entries = parseBibtex(bib);
    expect(entries).toHaveLength(1);
    expect(entries[0].key).toBe("smith2020");
    expect(entries[0].type).toBe("article");
    expect(entries[0].fields.author).toBe("Smith, Jane and Doe, John");
    expect(entries[0].fields.title).toBe("On {Writing} Well");
    expect(entries[0].fields.year).toBe("2020");
    expect(entries[0].fields.publisher).toBe("Acme Press");
  });

  it("parses several entries and skips comments/strings", () => {
    const bib = `
      % a comment line
      @string{jam = "Journal of Things"}
      @book{a1, title = {First}, year = {1999}}
      @book{b2, title = {Second}, year = {2001}}
    `;
    const entries = parseBibtex(bib);
    expect(entries.map((entry) => entry.key)).toEqual(["a1", "b2"]);
  });

  it("throws on an entry without a key", () => {
    expect(() => parseBibtex("@book{, title = {X}}")).toThrow();
  });

  it("leaves plain text alone", () => {
    expect(parseBibtex("just some prose, no entries")).toEqual([]);
  });
});

describe("bibToCitation", () => {
  it("flattens fields into the citation record", () => {
    const [entry] = parseBibtex(
      `@misc{z23, author = {Zoë, A.}, title = {A {Title}}, year = {2023}, url = {https://x.test}}`,
    );
    const citation = bibToCitation(entry);
    expect(citation).toEqual({
      key: "z23",
      author: "Zoë, A.",
      title: "A Title",
      year: "2023",
      publisher: "",
      url: "https://x.test",
    });
  });
});
