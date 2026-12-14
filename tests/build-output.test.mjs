import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const output = new URL(".cloudflare/output/v1/", root);
const worker = new URL("workers/default/", output);
const readJson = async (url) => JSON.parse(await readFile(url, "utf8"));

test("should retain the production account and mode in Build Output", async () => {
  const config = await readJson(new URL("config.json", output));
  assert.equal(config.settings.accountId, "29b9aa8031009acda1162543a1eae706");
  assert.deepEqual(config.buildContext, { isPreview: false, mode: "production" });
});

test("should retain the Worker identity, runtime and assets routing after building", async () => {
  const config = await readJson(new URL("worker.config.json", worker));
  assert.equal(config.name, "mashu");
  assert.equal(config.compatibilityDate, "2026-11-10");
  assert.deepEqual(config.assets, {
    runWorkerFirst: ["/api/*", "/program.html", "/index.html", "/index", "/index/", "/programs/quic-encode-rv64", "/programs/quic-encode-rv64.html", "/programs/quic-encode-rv64/"],
    htmlHandling: "auto-trailing-slash",
    notFoundHandling: "none",
  });
  assert.equal(config.env.ASSETS.type, "assets");
  assert.equal(config.env.SUBMISSIONS_ENABLED.value, process.env.MASHU_D1_ID && process.env.MASHU_SUBMISSIONS_ENABLED === "1" ? "1" : "0");
  assert.deepEqual(config.compatibilityFlags, ["nodejs_compat"]);
  assert.equal(config.workersDev ?? true, true);
  assert.deepEqual(config.triggers ?? [], []);
  const bundle = await readFile(new URL(`bundle/${config.manifest.mainModule}`, worker));
  assert.ok(bundle.length > 0, "the deployment must include executable Worker code");
});

test("should package every original static file without changing its bytes", async () => {
  const design = new URL("design/", root);
  const entries = await readdir(design, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  assert.ok(files.length >= 8);
  for (const entry of files) {
    const source = join(entry.parentPath, entry.name);
    const path = relative(fileURLToPath(design), source);
    if (path === "_headers") continue;
    const asset = new URL(`assets/${path}`, worker);
    assert.deepEqual(await readFile(asset), await readFile(source), path);
  }
});

test("should exclude local credentials and source files from public assets", async () => {
  const assets = new URL("assets/", worker);
  const paths = await readdir(assets, { recursive: true });
  for (const path of paths) {
    assert.doesNotMatch(path, /(^|\/)(\.env[^/]*|\.dev\.vars[^/]*|node_modules|auth|\.git)(\/|$)/);
  }
});

test("should package only Mashu titles in every served HTML page", async () => {
  const assets = new URL("assets/", worker);
  const pages = (await readdir(assets, { recursive: true })).filter(path => path.endsWith(".html"));
  assert.deepEqual(pages.sort(), ["index.html", "programs/quic-encode-rv64.html"]);
  for (const path of pages) {
    const html = await readFile(new URL(path, assets), "utf8");
    assert.deepEqual(html.match(/<title>.*?<\/title>/g), ["<title>Mashu</title>"]);
    assert.ok(html.indexOf('src="/language.js"') < html.indexOf("<body"));
  }
});
