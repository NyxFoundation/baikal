import { readFile, writeFile, appendFile, stat } from "node:fs/promises";
import { apiOrigin } from "../cli/client.js";
import { PROGRAM, MAX_BODY, fail, scoreResult } from "../shared/contract.js";
import { validateJob } from "./job.js";
import { verifyContract } from "./identity.js";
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
  return validateJob(JSON.parse(await readFile("job.json", "utf8")));
}
async function claimJob() {
  await verifyContract();
  const job = await api("/api/verifier/claim", { verifierDigest: PROGRAM.verifierDigest });
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `claimed=${Boolean(job)}\n`);
  if (job) await writeFile("job.json", JSON.stringify(job), { flag: "wx" });
}
async function verifyJob() {
  if (process.env.MASHU_VERIFIER_KEY) fail("verification_must_not_receive_callback_credential");
  const { job, artifact } = await readJob();
  await setupVerifier();
  const verdict = await verifyCandidate(artifact.content, job.verifierDigest);
  await writeFile("result.json", JSON.stringify({ ...verdict, verifierDigest: job.verifierDigest }), { flag: "wx" });
}
async function reportJob() {
  const { job } = await readJob();
  const size = await stat("result.json").then((value) => value.size).catch(() => 0);
  const value = size > 0 && size < 4096 ? JSON.parse(await readFile("result.json", "utf8")) : null;
  if (value && value.verifierDigest !== job.verifierDigest) fail("verifier_contract_mismatch");
  const result = value ? scoreResult(value) :
    { status: "rejected", reason: "verifier_failed", score: null, counts: null };
  await api(`/api/verifier/${job.id}/result`, { ...result, lease: job.lease, version: PROGRAM.version,
    base: PROGRAM.base, verifierDigest: job.verifierDigest });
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
