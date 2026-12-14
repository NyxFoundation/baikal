import { readFile, lstat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import manifest from "../shared/verifier-contract.json" with { type: "json" };
import { fail, sha256 } from "../shared/contract.js";

export async function verifyContract(root = fileURLToPath(new URL("../", import.meta.url))) {
  const { digest, ...contract } = manifest;
  if (await sha256(JSON.stringify(contract)) !== digest) fail("verifier_contract_mismatch");
  for (const [path, expected] of Object.entries(contract.files)) {
    const source = join(root, path);
    const info = await lstat(source).catch(() => null);
    if (!info?.isFile() || await sha256(await readFile(source)) !== expected) fail("verifier_contract_mismatch");
  }
  return digest;
}
export function requireContract(digest) {
  if (digest !== manifest.digest) fail("verifier_contract_mismatch", 409);
}
