import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Miniflare } from "miniflare";
import { packCandidate } from "../shared/archive.js";
import { sha256 } from "../shared/contract.js";

test("should accept a bounded tar through the production Worker bundle and local D1", async (t) => {
  const source = await readFile(".cloudflare/output/v1/workers/default/bundle/index.js", "utf8");
  const mf = new Miniflare({ workers: [{ config: { name: "production-bundle", compatibilityDate: "2026-11-10",
    compatibilityFlags: ["nodejs_compat"],
    manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: source } } },
    env: { DB: { type: "d1", id: "bundle-test" }, SUBMISSIONS_ENABLED: { type: "text", value: "1" } } } }] });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  await db.exec((await readFile("migrations/0001_submissions.sql", "utf8")).replaceAll("\n", " "));
  const token = `msh_${crypto.randomUUID()}${crypto.randomUUID()}`;
  await db.prepare("INSERT INTO credentials(hash,user_id,login,expires) VALUES (?,1,'bundle-test',?)")
    .bind(await sha256(token), Math.floor(Date.now() / 1000) + 1000).run();
  const artifact = (await packCandidate(Buffer.from("-- candidate accepted for queuing, not for proof\n"))).toString("base64");
  const response = await mf.dispatchFetch("http://local/api/submissions", { method: "POST",
    headers: { authorization: `Bearer ${token}`, "idempotency-key": "bundle-test-00000001" },
    body: JSON.stringify({ artifact, metadata: { note: "Bundle integration fixture", model: "human", harness: "test" } }) });
  assert.equal(response.status, 202);
  const submission = await response.json();
  assert.equal(submission.status, "queued");
  const download = await mf.dispatchFetch(`http://local/api/submissions/${submission.id}/artifact`);
  assert.equal(Buffer.from(await download.arrayBuffer()).toString("base64"), artifact);
  const program = await (await mf.dispatchFetch("http://local/api/programs/quic-encode-rv64")).json();
  assert.equal(program.historyAvailable, true);
  assert.equal(program.frontier.score, 446);
});
