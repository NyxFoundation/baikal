import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createAuthApp } from "../auth/index.js";
test("should expose only the real program and share the visual system", async () => {
  for (const file of ["index.html", "programs/quic-encode-rv64.html"]) {
    const html = await readFile(new URL(`../design/${file}`, import.meta.url), "utf8");
    assert.match(html, /<mashu-header>/);
    assert.match(html, /href="\/site.css"/);
    assert.match(html, /446/);
    assert.doesNotMatch(html, /Illustrative|Sorting Network|The Dive|Ramsey|PFR/);
  }
});
test("should permanently redirect the old detail URL", async () => {
  const response = await createAuthApp()(new Request("https://site.test/program.html"), {});
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("location"), "/programs/quic-encode-rv64");
});
