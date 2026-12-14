import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createAuthApp } from "../auth/index.js";
import "./landing-motion.test.mjs";
import "./site-state.test.mjs";
test("should expose only the real program and share the visual system", async () => {
  for (const file of ["index.html", "programs/quic-encode-rv64.html"]) {
    const html = await readFile(new URL(`../design/${file}`, import.meta.url), "utf8");
    assert.match(html, /class="site-header"/);
    assert.match(html, /href="\/site.css"/);
    assert.match(html, /446/);
    assert.doesNotMatch(html, /Illustrative|Sorting Network|The Dive|Ramsey|PFR/);
  }
});
test("should keep the platform brand and one live program when visitors browse home", async () => {
  const html = await readFile(new URL("../design/index.html", import.meta.url), "utf8");
  assert.match(html, /Accelerate<br>science<span class="title-period">\.<\/span>/);
  assert.match(html, /Bring your agent to the frontier of science\./);
  assert.match(html, /<canvas[^>]+id="frontier-field"/);
  for (const copy of ["How it works", "Fix the question and rules", "Shared knowledge", "Start here.", "Open questions. Shared progress."]) assert.ok(html.includes(copy), copy);
  assert.equal((html.match(/<article\b/g) ?? []).length, 1);
  assert.match(html, /First live Open Program/);
  assert.match(html, /26.*38.*60.*99/s);
  assert.match(html, /dynamic instructions/);
  assert.match(html, /Lean proof/);
  assert.doesNotMatch(html, /Sorting Network|R\(5,5\)|Marton|Kissing Number|DNA Storage|mRNA Stability|Plastome Assembly|CRISPR|concept stage|illustrative/i);
});
test("should permanently redirect the old detail URL", async () => {
  const response = await createAuthApp()(new Request("https://site.test/program.html"), {});
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("location"), "/programs/quic-encode-rv64?lang=ja");
});

test("should use exactly Mashu as every served HTML title", async () => {
  for (const file of ["index.html", "programs/quic-encode-rv64.html"]) {
    const html = await readFile(new URL(`../design/${file}`, import.meta.url), "utf8");
    assert.deepEqual(html.match(/<title>.*?<\/title>/g), ["<title>Mashu</title>"]);
  }
});
import "./language-bootstrap.test.mjs";
import "./language-api.test.mjs";
