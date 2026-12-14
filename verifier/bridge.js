import { readFile, writeFile, appendFile, stat } from "node:fs/promises";
import { Buffer } from "node:buffer";
import { apiOrigin } from "../cli/client.js";
import { PROGRAM, MAX_BODY, fail, scoreResult } from "../shared/contract.js";
import { validateArchive } from "../shared/archive.js";
import { setupVerifier, verifyCandidate } from "./local.js";

async function api(path, body) {
  const origin = apiOrigin(process.env.MASHU_API_ORIGIN);
  if (!process.env.MASHU_VERIFIER_KEY) fail("verifier_credential_required");
  const response = await fetch(`${origin}${path}`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.MASHU_VERIFIER_KEY}` }, body: JSON.stringify(body) });
  if (!response.ok) fail("verifier_api_failed");
  return response.json();
}
async function readJob() {
  if ((await stat("job.json")).size > MAX_BODY) fail("invalid_job");
  const job = JSON.parse(await readFile("job.json", "utf8"));
  if (!job || !/^[a-f0-9-]{36}$/.test(job.id) || !/^[a-f0-9-]{36}$/.test(job.lease) ||
    job.version !== PROGRAM.version || job.base !== PROGRAM.base || typeof job.artifact !== "string") fail("invalid_job");
  const artifact = await validateArchive(Buffer.from(job.artifact, "base64"));
  if (artifact.artifactHash !== job.artifactHash || artifact.fileHash !== job.fileHash) fail("artifact_checksum_mismatch");
  return { job, artifact };
}
async function claimJob() {
  const job = await api("/api/verifier/claim", {});
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `claimed=${Boolean(job)}\n`);
  if (job) await writeFile("job.json", JSON.stringify(job), { flag: "wx" });
}
async function verifyJob() {
  if (process.env.MASHU_VERIFIER_KEY) fail("verification_must_not_receive_callback_credential");
  const { artifact } = await readJob();
  await setupVerifier();
  const verdict = await verifyCandidate(artifact.content);
  await writeFile("result.json", JSON.stringify(verdict), { flag: "wx" });
}
async function reportJob() {
  const { job } = await readJob();
  const size = await stat("result.json").then((value) => value.size).catch(() => 0);
  const result = size > 0 && size < 4096 ? scoreResult(JSON.parse(await readFile("result.json", "utf8"))) :
    { status: "rejected", reason: "verifier_failed", score: null, counts: null };
  await api(`/api/verifier/${job.id}/result`, { ...result, lease: job.lease, version: PROGRAM.version, base: PROGRAM.base });
}
try {
  const actions = { claim: claimJob, verify: verifyJob, report: reportJob };
  const action = actions[process.argv[2]];
  if (!action) fail("invalid_verifier_action");
  await action();
} catch {
  process.stderr.write("verifier_bridge_failed\n");
  process.exitCode = 1;
}
