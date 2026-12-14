import { Buffer } from "node:buffer";
import { PROGRAM, fail } from "../shared/contract.js";
import { validateArchive } from "../shared/archive.js";
import { requireContract, verifyContract } from "./identity.js";

export async function validateJob(job, root) {
  if (!job || !/^[a-f0-9-]{36}$/.test(job.id) || !/^[a-f0-9-]{36}$/.test(job.lease) ||
    job.version !== PROGRAM.version || job.base !== PROGRAM.base || typeof job.artifact !== "string") fail("invalid_job");
  requireContract(job.verifierDigest);
  await verifyContract(root);
  const artifact = await validateArchive(Buffer.from(job.artifact, "base64"));
  if (artifact.artifactHash !== job.artifactHash || artifact.fileHash !== job.fileHash) fail("artifact_checksum_mismatch");
  return { job, artifact };
}
