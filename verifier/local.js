import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { fail, MAX_FILE, PROGRAM, sha256 } from "../shared/contract.js";
import { comparisonModules, exportRoots, parseScore } from "./modules.js";
import { requireContract, verifyContract } from "./identity.js";

const exec = promisify(execFile);
const source = fileURLToPath(new URL("./", import.meta.url));
const project = "/work/project/programs/quic-encode-rv64/verifier";
const prepare = `cp -a /opt/project /work/project; cd ${project}; `;
const candidate = "cp /input/Submission.lean lean/Mashu/Quic/Submission.lean; ";
const dockerEnv = () => ({ PATH: process.env.PATH, HOME: process.env.HOME });
async function imageName() {
  const bytes = await Promise.all(["Dockerfile", "Score.lean"].map((path) => readFile(join(source, path), "utf8")));
  return `mashu-verifier:${(await sha256(bytes.join("\n"))).slice(0, 20)}`;
}
export async function setupVerifier() {
  await verifyContract();
  const image = await imageName();
  await exec("docker", ["build", "--tag", image, source], { env: dockerEnv(), timeout: 3600000, maxBuffer: 1024 * 1024 });
  return { image, ready: true };
}
async function sandbox(image, directory, command, maxBuffer = 1024 * 1024) {
  const name = `mashu-${crypto.randomUUID()}`;
  try {
    return await exec("docker", ["run", "--rm", "--name", name, "--network=none", "--read-only",
      "--cap-drop=ALL", "--security-opt=no-new-privileges", "--pids-limit=128", "--memory=6g", "--memory-swap=6g",
      "--cpus=2", "--ulimit", "fsize=268435456:268435456", "--ulimit", "nofile=256:256",
      "--tmpfs", "/work:rw,exec,nosuid,size=1g,mode=1777", "--tmpfs", "/tmp:rw,nosuid,size=64m,mode=1777",
      "--mount", `type=bind,src=${directory},dst=/input,readonly`, image, "bash", "-euc", command],
    { env: dockerEnv(), timeout: 900000, maxBuffer, encoding: "utf8" });
  } finally {
    await exec("docker", ["rm", "--force", name], { env: dockerEnv(), timeout: 10000 }).catch(() => {});
  }
}
async function exportModule(image, directory, module, isCandidate) {
  const script = prepare + (isCandidate ? candidate : "") +
    `cp /input/${module}.lean lean/Mashu/Quic/${module}.lean; ` +
    `lake build +Mashu.Quic.${module} > /tmp/build.log 2>&1; lake env leanexport Mashu.Quic.${module} ` +
    `-- ${exportRoots}`;
  const { stdout } = await sandbox(image, directory, script, 256 * 1024 * 1024);
  await writeFile(join(directory, `${module}.ndjson`), stdout);
}
export async function verifyCandidate(content, verifierDigest = PROGRAM.verifierDigest) {
  requireContract(verifierDigest);
  await verifyContract();
  if (!content.length || content.length > MAX_FILE) fail("invalid_file_size");
  const image = await imageName();
  try { await exec("docker", ["image", "inspect", image], { env: dockerEnv(), maxBuffer: 65536 }); }
  catch { fail("verifier_missing_run_mashu_setup"); }
  const directory = await mkdtemp(join(tmpdir(), "mashu-verify-"));
  await chmod(directory, 0o755);
  try { return await verifyInDirectory(image, directory, content); }
  catch (error) { return { status: "rejected", reason: error.killed ? "resource_limit" : "proof_rejected", score: null, counts: null }; }
  finally { await rm(directory, { recursive: true, force: true }); }
}
async function verifyInDirectory(image, directory, content) {
  await writeFile(join(directory, "Submission.lean"), content);
  const { stdout } = await sandbox(image, directory, prepare + candidate + "../verify.sh");
  const verdict = parseScore(stdout);
  const modules = comparisonModules(verdict.counts);
  await writeFile(join(directory, "Challenge.lean"), modules.challenge);
  await writeFile(join(directory, "Solution.lean"), modules.solution);
  await writeFile(join(directory, "comparator.json"), JSON.stringify(modules.config));
  await exportModule(image, directory, "Challenge", false);
  await exportModule(image, directory, "Solution", true);
  // Only validated NDJSON crosses into this fresh container. No candidate code or olean is executed.
  await sandbox(image, directory, `cd /opt/project/programs/quic-encode-rv64/verifier; lake comparator ` +
    "--inadvisably-no-sandbox --config /input/comparator.json " +
    "--challenge-from-export /input/Challenge.ndjson --solution-from-export /input/Solution.ndjson");
  return verdict;
}
