import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture } from "./helpers.mjs";
import { packCandidate } from "../shared/archive.js";
import { credentialPath, logout, saveCredential } from "../cli/client.js";

const payload = async () => ({ metadata: { note: "Retry fixture", model: "human", harness: "test" },
  artifact: (await packCandidate(Buffer.from("candidate"))).toString("base64") });
const limits = async (db) => (await db.prepare("SELECT key, count FROM limits WHERE key LIKE 'submit:%' ORDER BY key").all()).results;

test("should charge once when concurrent identical submissions and a lost-response retry share a key", async (t) => {
  const f = await fixture(); t.after(f.close);
  const body = await payload();
  const headers = { "idempotency-key": "concurrent-retry-0001" };
  const responses = await Promise.all(Array.from({ length: 15 }, () => f.request("/api/submissions", body, f.credential, headers)));
  assert.deepEqual(responses.map((r) => r.status), Array(15).fill(202));
  const ids = await Promise.all(responses.map(async (r) => (await r.json()).id));
  assert.equal(new Set(ids).size, 1);
  // Treat all original responses as lost, then repeat the same operation.
  assert.equal((await (await f.request("/api/submissions", body, f.credential, headers)).json()).id, ids[0]);
  assert.deepEqual((await limits(f.DB)).map((r) => r.count), [1, 1]);
  assert.equal((await f.DB.prepare("SELECT count(*) AS n FROM submissions").first()).n, 1);
  const conflict = await f.request("/api/submissions", { ...body, metadata: { ...body.metadata, note: "Different" } }, f.credential, headers);
  assert.equal(conflict.status, 409);
  assert.deepEqual((await limits(f.DB)).map((r) => r.count), [1, 1]);
});
test("should count only inserted rows when distinct concurrent submissions exhaust the quota", async (t) => {
  const f = await fixture(); t.after(f.close);
  const body = await payload();
  const responses = await Promise.all(Array.from({ length: 15 }, (_, i) => f.request("/api/submissions", body,
    f.credential, { "idempotency-key": `distinct-request-${i}` })));
  assert.equal(responses.filter((r) => r.status === 202).length, 10);
  assert.equal(responses.filter((r) => r.status === 429).length, 5);
  assert.deepEqual((await limits(f.DB)).map((r) => r.count), [10, 10]);
  const index = responses.findIndex((r) => r.status === 202);
  const headers = { "idempotency-key": `distinct-request-${index}` };
  assert.equal((await f.request("/api/submissions", body, f.credential, headers)).status, 202);
  assert.equal((await f.request("/api/submissions", { ...body, metadata: { ...body.metadata, model: "changed" } }, f.credential, headers)).status, 409);
});
test("should revoke only the presented credential and allow repeat revocation after expiration", async (t) => {
  const f = await fixture(); t.after(f.close);
  assert.equal((await f.request("/api/auth/revoke", {})).status, 401);
  assert.equal((await f.request("/api/auth/revoke", {}, `msh_${crypto.randomUUID()}${crypto.randomUUID()}`)).status, 401);
  assert.equal((await f.request("/api/auth/revoke", {}, f.credential)).status, 200);
  await f.DB.prepare("UPDATE credentials SET expires = 1").run();
  assert.equal((await f.request("/api/auth/revoke", {}, f.credential)).status, 200);
  assert.equal((await f.request("/api/submissions", await payload(), f.credential, { "idempotency-key": "revoked-token-0001" })).status, 401);
});
test("should remove the local credential after retrying a revoke whose response was lost", async (t) => {
  const f = await fixture(); t.after(f.close);
  const directory = await mkdtemp(join(tmpdir(), "mashu-logout-"));
  const previous = process.env.MASHU_CONFIG_HOME;
  process.env.MASHU_CONFIG_HOME = directory;
  t.after(async () => {
    if (previous === undefined) delete process.env.MASHU_CONFIG_HOME;
    else process.env.MASHU_CONFIG_HOME = previous;
    await rm(directory, { recursive: true, force: true });
  });
  await saveCredential({ credential: f.credential, expires: Date.now() / 1000 + 100, api: "https://site.test" });
  let lost = true;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const response = await f.request("/api/auth/revoke", {}, options.headers.authorization.slice(7));
    if (lost) { lost = false; throw new TypeError("Lost response after server committed"); }
    return response;
  });
  await assert.rejects(logout("https://site.test"));
  assert.equal((await f.DB.prepare("SELECT revoked FROM credentials").first()).revoked, 1);
  assert.ok(await stat(credentialPath()));
  await saveCredential({ credential: f.credential, expires: 1, api: "https://site.test" });
  assert.deepEqual(await logout("https://site.test"), { revoked: true });
  await assert.rejects(stat(credentialPath()), { code: "ENOENT" });
  assert.deepEqual(await logout("https://site.test"), { revoked: true });
});
test("should enforce global admission atomically and reopen expired quota windows", async (t) => {
  const f = await fixture(); t.after(f.close);
  const body = await payload();
  await f.DB.prepare("INSERT INTO limits VALUES ('submit:global', 99, ?)").bind(Math.floor(Date.now() / 1000) + 100).run();
  const responses = await Promise.all(["global-race-key-01", "global-race-key-02"].map((key) =>
    f.request("/api/submissions", body, f.credential, { "idempotency-key": key })));
  assert.deepEqual(responses.map((r) => r.status).sort(), [202, 429]);
  assert.deepEqual((await limits(f.DB)).map((r) => r.count), [1, 100]);
  await f.DB.prepare("UPDATE limits SET expires = 1 WHERE key LIKE 'submit:%'").run();
  assert.equal((await f.request("/api/submissions", body, f.credential, { "idempotency-key": "fresh-window-key-01" })).status, 202);
  assert.deepEqual((await limits(f.DB)).map((r) => r.count), [1, 1]);
});
