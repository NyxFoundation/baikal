import assert from "node:assert/strict";
import { test } from "node:test";
import tar from "tar-stream";
import { gzipSync } from "node:zlib";
import { packCandidate, validateArchive } from "../shared/archive.js";
import { boundedBody, metadata, MAX_FILE, PROGRAM, scoreResult } from "../shared/contract.js";
import { apiOrigin, validateDevice } from "../cli/client.js";
import { comparisonModules, parseScore } from "../verifier/modules.js";

async function archive(header, content = Buffer.from("candidate"), duplicate = false) {
  const stream = tar.pack();
  stream.entry({ name: PROGRAM.editable, mode: 0o644, uid: 0, gid: 0, mtime: new Date(0), ...header }, content);
  if (duplicate) stream.entry({ name: PROGRAM.editable }, content);
  stream.finalize();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}
test("should preserve exactly the editable file when packing a submission", async () => {
  const content = Buffer.from("-- 日本語の証明\n");
  const result = await validateArchive(await packCandidate(content));
  assert.deepEqual(result.content, content);
  assert.match(result.artifactHash, /^[a-f0-9]{64}$/);
  assert.notEqual(result.artifactHash, result.fileHash);
});
test("should reject hostile paths and entry types when validating tar", async () => {
  for (const header of [
    { name: "../Submission.lean" }, { name: "/etc/passwd" }, { name: "C:\\candidate" },
    { name: "programs/../Submission.lean" }, { name: ".github/workflows/verify.yml" },
    { name: "verifier/manifest.sha256" }, { type: "symlink", linkname: "/etc/passwd" },
    { type: "link", linkname: PROGRAM.editable }, { type: "character-device" }, { type: "directory" },
    { pax: { comment: "hidden header" } },
  ]) await assert.rejects(validateArchive(await archive(header, header.type ? Buffer.alloc(0) : undefined)));
});
test("should reject extra files, compression, truncation, invalid UTF8 and oversized sources", async () => {
  const good = await packCandidate(Buffer.from("candidate"));
  for (const bad of [await archive({}, undefined, true), gzipSync(good), good.subarray(0, 540),
    Buffer.concat([good, Buffer.from("extra")]), await archive({}, Buffer.from([255])),
    await archive({}, Buffer.alloc(MAX_FILE + 1))]) await assert.rejects(validateArchive(bad));
  await assert.rejects(packCandidate(Buffer.alloc(0)));
});
test("should bound streamed bodies even when content-length is absent or false", async () => {
  await assert.rejects(boundedBody(new Request("http://test", { method: "POST", body: "123456" }), 5));
  assert.equal((await boundedBody(new Request("http://test", { method: "POST", body: "12345" }), 5)).length, 5);
});
test("should require separate public model and harness provenance and reject HTML", () => {
  const good = { note: "証明の変更点", model: "exact-model-2026-12", harness: "solver@1.0.0" };
  assert.deepEqual(metadata(good), good);
  for (const bad of [{ ...good, model: "" }, { ...good, harness: "" }, { ...good, note: "<script>" },
    { ...good, note: "\u0000" }, { ...good, claimedScore: 1 }, null]) assert.throws(() => metadata(bad));
});
test("should score eight exact bounded counts and refuse inconsistent results", () => {
  assert.equal(scoreResult({ status: "accepted", counts: PROGRAM.perVector, score: 446 }).score, 446);
  for (const value of [{ status: "running" }, { status: "accepted", counts: [1], score: 1 },
    { status: "accepted", counts: PROGRAM.perVector, score: 445 },
    { status: "accepted", counts: Array(8).fill(129), score: 1032 }, { status: "rejected", reason: "stack trace" }]) {
    assert.throws(() => scoreResult(value));
  }
});
test("should validate device-provider responses and prohibit insecure remote APIs", () => {
  assert.equal(apiOrigin("http://127.0.0.1:8787"), "http://127.0.0.1:8787");
  for (const origin of ["http://example.com", "https://user:token@example.com", "https://example.com/path"]) assert.throws(() => apiOrigin(origin));
  const device = { device_code: "code", user_code: "ABCD-EFGH", verification_uri: "https://github.com/login/device", interval: 5, expires_in: 900 };
  validateDevice(device, "https://github.com");
  for (const value of [{ ...device, interval: 0 }, { ...device, verification_uri: "https://evil.test" }]) assert.throws(() => validateDevice(value, "https://github.com"));
});
test("should pin comparator assertions to the proposed metric and reject malformed logs", () => {
  assert.match(comparisonModules(PROGRAM.perVector).solution, /decide \+kernel/);
  assert.match(comparisonModules(PROGRAM.perVector).challenge, /26, 26, 38, 38, 60, 60, 99, 99/);
  assert.throws(() => parseScore("verified: forged\nfinal score: 1"));
});
