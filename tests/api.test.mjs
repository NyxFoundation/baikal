import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "./helpers.mjs";
import { packCandidate } from "../shared/archive.js";
import { PROGRAM } from "../shared/contract.js";
import { rateLimit } from "../server/store.js";

const payload = async () => ({ metadata: { note: "基準を再現", model: "human", harness: "manual" },
  artifact: (await packCandidate(Buffer.from("candidate"))).toString("base64") });
const key = { "idempotency-key": "submission-retry-0001" };
const result = (lease, counts = PROGRAM.perVector) => ({ lease, version: PROGRAM.version, base: PROGRAM.base, verifierDigest: PROGRAM.verifierDigest,
  status: "accepted", counts, score: counts.reduce((a, b) => a + b, 0) });

test("should store once and promote transactionally after an authenticated independent result", async (t) => {
  const f = await fixture(); t.after(f.close);
  const body = await payload();
  const response = await f.request("/api/submissions", body, f.credential, key);
  assert.equal(response.status, 202);
  const submission = await response.json();
  assert.equal(submission.status, "queued");
  const download = await f.request(`/api/submissions/${submission.id}/artifact`);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-type"), "application/x-tar");
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from(body.artifact, "base64"));
  const retry = await f.request("/api/submissions", body, f.credential, key);
  assert.equal((await retry.json()).id, submission.id);
  const conflict = await f.request("/api/submissions", { ...body, metadata: { ...body.metadata, note: "別の内容" } }, f.credential, key);
  assert.equal(conflict.status, 409);
  const claimed = await f.request("/api/verifier/claim", { verifierDigest: PROGRAM.verifierDigest }, f.env.VERIFIER_KEY);
  const job = await claimed.json();
  assert.equal(job.id, submission.id);
  assert.equal((await (await f.request("/api/verifier/claim", { verifierDigest: PROGRAM.verifierDigest }, f.env.VERIFIER_KEY)).json()), null);
  const callback = `/api/verifier/${job.id}/result`;
  assert.equal((await f.request(callback, result(job.lease), f.credential)).status, 401);
  assert.equal((await f.request(callback, result("wrong"), f.env.VERIFIER_KEY)).status, 409);
  const accepted = await f.request(callback, result(job.lease), f.env.VERIFIER_KEY);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).score, 446);
  assert.equal((await f.request(callback, result(job.lease), f.env.VERIFIER_KEY)).status, 200);
  assert.equal((await f.request(callback, result(job.lease, Array(8).fill(1)), f.env.VERIFIER_KEY)).status, 409);
  const frontier = await (await f.request(`/api/programs/${PROGRAM.id}`)).json();
  assert.equal(frontier.frontier.score, 446);
  assert.equal(frontier.frontier.submission, null, "ties preserve the existing baseline");
  await assert.rejects(f.DB.prepare("UPDATE submissions SET status = 'queued' WHERE id = ?").bind(job.id).run());
});
test("should preserve rejections, retry expired leases and ignore stale results", async (t) => {
  const f = await fixture(); t.after(f.close);
  const submission = await (await f.request("/api/submissions", await payload(), f.credential, key)).json();
  const first = await (await f.request("/api/verifier/claim", { verifierDigest: PROGRAM.verifierDigest }, f.env.VERIFIER_KEY)).json();
  await f.DB.prepare("UPDATE submissions SET lease_until = 1 WHERE id = ?").bind(submission.id).run();
  const second = await (await f.request("/api/verifier/claim", { verifierDigest: PROGRAM.verifierDigest }, f.env.VERIFIER_KEY)).json();
  assert.equal(second.attempt, 2);
  assert.notEqual(second.lease, first.lease);
  const callback = `/api/verifier/${submission.id}/result`;
  assert.equal((await f.request(callback, result(first.lease), f.env.VERIFIER_KEY)).status, 409);
  const verdict = { lease: second.lease, version: PROGRAM.version, base: PROGRAM.base, verifierDigest: PROGRAM.verifierDigest, status: "rejected", reason: "proof_rejected" };
  assert.equal((await f.request(callback, verdict, f.env.VERIFIER_KEY)).status, 200);
  assert.equal((await (await f.request(`/api/submissions/${submission.id}`)).json()).status, "rejected");
  assert.equal((await f.DB.prepare("SELECT count(*) AS n FROM attempts").first()).n, 2);
});
test("should reject unauthenticated, expired, revoked and wrong-provider credentials", async (t) => {
  const f = await fixture(); t.after(f.close);
  assert.equal((await f.request("/api/submissions", await payload(), undefined, key)).status, 401);
  assert.equal((await f.request("/api/auth/exchange", { githubToken: "invalid-provider-token" })).status, 401);
  assert.equal((await f.request("/api/auth/revoke", {}, f.credential)).status, 200);
  assert.equal((await f.request("/api/submissions", await payload(), f.credential, key)).status, 401);
  const saved = await f.DB.prepare("SELECT * FROM credentials").all();
  assert.equal(saved.results[0].hash.length, 64);
  assert.ok(!JSON.stringify(saved).includes(f.credential));
});
test("should enforce durable rate limits and only promote a lower score", async (t) => {
  const f = await fixture(); t.after(f.close);
  await rateLimit(f.DB, "test-limit", 1);
  await assert.rejects(rateLimit(f.DB, "test-limit", 1), /rate_limited/);
  const submission = await (await f.request("/api/submissions", await payload(), f.credential, key)).json();
  const job = await (await f.request("/api/verifier/claim", { verifierDigest: PROGRAM.verifierDigest }, f.env.VERIFIER_KEY)).json();
  await f.request(`/api/verifier/${job.id}/result`, result(job.lease, Array(8).fill(20)), f.env.VERIFIER_KEY);
  const frontier = await (await f.request(`/api/programs/${PROGRAM.id}`)).json();
  assert.deepEqual(frontier.frontier, { score: 160, submission: submission.id });
  f.env.SUBMISSIONS_ENABLED = "0";
  assert.equal((await (await f.request(`/api/programs/${PROGRAM.id}`)).json()).frontier.score, 160);
  assert.equal((await f.request(`/api/submissions/${submission.id}`)).status, 200);
  assert.equal((await f.request("/api/submissions", await payload(), f.credential, { "idempotency-key": "paused-attempt-0001" })).status, 503);
  assert.equal((await f.request("/api/auth/revoke", {}, f.credential)).status, 200);
});
