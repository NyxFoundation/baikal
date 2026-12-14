import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
const source = await readFile(new URL("../design/language.js", import.meta.url), "utf8");
function bootstrap({ path = "/programs/quic-encode-rv64", query = "", saved, blocked = false } = {}) {
  const location = new URL(`https://site.test${path}${query}`);
  const attributes = new Map();
  const storage = new Map(saved ? [["mashu-language", saved]] : []);
  const root = { lang: path === "/" ? "en" : "ja", setAttribute: (k, v) => attributes.set(k, v), removeAttribute: k => attributes.delete(k) };
  const anchors = ["/", "/#programs", "/programs/quic-encode-rv64#submit", "https://github.com/NyxFoundation/mashu", "//untrusted.invalid/", "#run"].map(href => ({ href,
    getAttribute() { return this.href; }, setAttribute(_name, value) { this.href = value; } }));
  const context = { URL, URLSearchParams, Event, location,
    history: { replaceState: (_state, _title, value) => { location.href = new URL(value, location); } },
    localStorage: { getItem: k => { if (blocked) throw new Error(); return storage.get(k); }, setItem: (k, v) => { if (blocked) throw new Error(); storage.set(k, v); } },
    document: { documentElement: root, addEventListener() {}, dispatchEvent() {}, querySelectorAll: selector => selector === "a[href]" ? anchors : [] } };
  context.window = context;
  runInNewContext(source, context);
  return { context, root, storage, attributes, location, anchors };
}
for (const lang of ["ja", "en"]) {
  test(`should apply and persist explicit ${lang} before revealing the page`, () => {
    const page = bootstrap({ query: `?keep=1&lang=${lang}&code=private&state=private&error_description=private#submit`, saved: lang === "en" ? "ja" : "en" });
    assert.equal(page.root.lang, lang);
    assert.equal(page.storage.get("mashu-language"), lang);
    assert.equal(page.location.search, `?keep=1&lang=${lang}`);
    assert.equal(page.location.hash, "#submit");
    assert.ok(page.attributes.has("data-language-pending"));
    page.context.MashuLanguage.apply();
    assert.equal(page.attributes.has("data-language-pending"), false);
    assert.equal(page.anchors[0].href, `/?lang=${lang}`);
    assert.equal(page.anchors[1].href, `/?lang=${lang}#programs`);
    assert.equal(page.anchors[2].href, `/programs/quic-encode-rv64?lang=${lang}#submit`);
    assert.equal(page.anchors[3].href, "https://github.com/NyxFoundation/mashu");
    assert.equal(page.anchors[4].href, "//untrusted.invalid/");
    assert.equal(page.anchors[5].href, "#run");
    for (const action of ["login", "logout"]) {
      const url = new URL(page.context.MashuLanguage.authURL(action), page.location);
      assert.equal(url.searchParams.get("lang"), lang);
      assert.equal(url.searchParams.get("next"), `/programs/quic-encode-rv64${action === "login" ? "#submit" : ""}`);
    }
  });
  test(`should restore saved ${lang} on both pages and work with blocked storage`, () => {
    for (const path of ["/", "/programs/quic-encode-rv64"]) {
      assert.equal(bootstrap({ path, saved: lang }).root.lang, lang);
      assert.equal(bootstrap({ path, query: `?lang=${lang}`, blocked: true }).root.lang, lang);
    }
  });
}
test("should use each page's existing default for invalid or ambiguous language parameters", () => {
  for (const [path, expected] of [["/", "en"], ["/programs/quic-encode-rv64", "ja"]]) {
    for (const query of ["", "?lang=", "?lang=JA", "?lang=fr", "?lang=en&lang=ja", "?lang=ja%26next%3D%2F%2Funtrusted.invalid"]) {
      const page = bootstrap({ path, query, saved: query ? (expected === "en" ? "ja" : "en") : undefined });
      assert.equal(page.root.lang, expected);
      assert.equal(page.location.searchParams.getAll("lang").length, 1);
    }
  }
});
