import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";
import { database, fixture, migrate } from "./helpers.mjs";
import { packCandidate, validateArchive } from "../shared/archive.js";
import { PROGRAM } from "../shared/contract.js";
import contract from "../shared/verifier-contract.json" with { type: "json" };
import { verifyContract } from "../verifier/identity.js";
import { validateJob } from "../verifier/job.js";
import { verifyCandidate } from "../verifier/local.js";

const payload = async () => ({ artifact: (await packCandidate(Buffer.from("candidate"))).toString("base64"),
  metadata: { note: "Contract identity fixture", model: "human", harness: "test" } });
test("should lock every local module transitively imported by the verifier", async () => {
  for (const path of Object.keys(contract.files).filter((path) => path.endsWith(".js"))) {
    const source = await readFile(path, "utf8");
    for (const match of source.matchAll(/(?:from\s+|import\s*)["'](\.[^"']+)["']/g)) {
      const dependency = normalize(join(dirname(path), match[1]));
      if (dependency === "shared/verifier-contract.json") continue;
      assert.ok(contract.files[dependency], `${path} imports unlocked ${dependency}`);
    }
  }
});
test("should retain the immutable verifier identity through intake, claim and authenticated results", async (t) => {
  const f = await fixture(); t.after(f.close);
  const submission = await (await f.request("/api/submissions", await payload(), f.credential,
    { "idempotency-key": "contract-identity-0001" })).json();
  assert.equal(submission.verifier_digest, contract.digest);
  await assert.rejects(f.DB.prepare("UPDATE submissions SET verifier_digest = ?, status = 'running' WHERE id = ?")
    .bind("f".repeat(64), submission.id).run(), /immutable_verifier_contract/);
  await assert.rejects(f.DB.prepare(`INSERT INTO submissions(id,program,version,base,verifier_digest,user_id,login,note,model,harness,
    idempotency_key,fingerprint,artifact,artifact_hash,file_hash,status,created)
    VALUES ('wrong', ?, ?, ?, ?, 1, 'test', 'note', 'human', 'test', 'new-key', 'hash', 'tar', 'hash', 'hash', 'queued', 1)`)
    .bind(PROGRAM.id, PROGRAM.version, PROGRAM.base, "f".repeat(64)).run(), /verifier_contract_mismatch/);
  const program = await (await f.request(`/api/programs/${PROGRAM.id}`)).json();
  assert.deepEqual(program.verifierContract, contract);
  assert.ok(contract.files["verifier/Score.lean"] && contract.files["verifier/modules.js"]);
  for (const digest of [undefined, "f".repeat(64)]) {
    assert.equal((await f.request("/api/verifier/claim", { verifierDigest: digest }, f.env.VERIFIER_KEY)).status, 409);
  }
  const job = await (await f.request("/api/verifier/claim", { verifierDigest: contract.digest }, f.env.VERIFIER_KEY)).json();
  assert.equal(job.verifierDigest, submission.verifier_digest);
  const result = { lease: job.lease, base: job.base, version: job.version, status: "accepted", score: 446, counts: PROGRAM.perVector };
  assert.equal((await f.request(`/api/verifier/${job.id}/result`, { ...result, verifierDigest: "f".repeat(64) }, f.env.VERIFIER_KEY)).status, 409);
  assert.equal((await f.request(`/api/submissions/${job.id}`)).status, 200);
  assert.equal((await f.request(`/api/verifier/${job.id}/result`, { ...result, verifierDigest: contract.digest }, f.env.VERIFIER_KEY)).status, 200);
  await assert.rejects(f.DB.prepare("UPDATE programs SET verifier_digest = ?").bind("f".repeat(64)).run(), /immutable_verifier_contract/);
  await assert.rejects(f.DB.prepare("UPDATE programs SET verifier_manifest = '{}'").run(), /immutable_verifier_contract/);
});
test("should refuse migration of legacy submissions without silently assigning a new contract", async (t) => {
  const f = await database(undefined, "0002_atomic_submission_quota.sql"); t.after(f.close);
  await f.DB.prepare(`INSERT INTO submissions(id,program,version,base,user_id,login,note,model,harness,
    idempotency_key,fingerprint,artifact,artifact_hash,file_hash,status,created)
    VALUES ('legacy', ?, ?, ?, 1, 'test', 'note', 'human', 'test', 'old-key', 'hash', 'tar', 'hash', 'hash', 'queued', 1)`)
    .bind(PROGRAM.id, PROGRAM.version, PROGRAM.base).run();
  await assert.rejects(migrate(f.DB), /CHECK constraint failed/);
  assert.equal((await f.DB.prepare("SELECT status FROM submissions WHERE id = 'legacy'").first()).status, "queued");
  assert.ok(!(await f.DB.prepare("PRAGMA table_info(submissions)").all()).results.some((r) => r.name === "verifier_digest"));
});
test("should reject queued jobs and candidate execution against a different installed contract", async () => {
  const bytes = await packCandidate(Buffer.from("candidate"));
  const hashes = await validateArchive(bytes);
  const job = { id: crypto.randomUUID(), lease: crypto.randomUUID(), base: PROGRAM.base, version: PROGRAM.version,
    artifact: bytes.toString("base64"), artifactHash: hashes.artifactHash, fileHash: hashes.fileHash, verifierDigest: contract.digest };
  assert.equal((await validateJob(job)).job.verifierDigest, contract.digest);
  await assert.rejects(validateJob({ ...job, verifierDigest: "f".repeat(64) }), /verifier_contract_mismatch/);
  await assert.rejects(verifyCandidate(Buffer.from("candidate"), "f".repeat(64)), /verifier_contract_mismatch/);
});
test("should detect drift in every installed scoring, proof and execution input before running a candidate", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "mashu-contract-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const path of Object.keys(contract.files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), await readFile(path));
  }
  assert.equal(await verifyContract(root), contract.digest);
  for (const path of Object.keys(contract.files)) {
    const original = await readFile(join(root, path));
    await writeFile(join(root, path), Buffer.concat([original, Buffer.from("\nchanged")]));
    await assert.rejects(verifyContract(root), /verifier_contract_mismatch/, path);
    await writeFile(join(root, path), original);
  }
});
