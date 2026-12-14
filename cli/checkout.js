import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fail, MAX_FILE, PROGRAM, sha256 } from "../shared/contract.js";
import pins from "../shared/pins.json" with { type: "json" };

const exec = promisify(execFile);
export async function cloneProgram(program, target, source = PROGRAM.repository) {
  if (program !== PROGRAM.id) fail("unknown_program");
  const directory = resolve(target);
  await mkdir(directory, { recursive: false }).catch(() => fail("directory_unavailable_choose_new_path"));
  const git = (args) => exec("git", ["-c", "credential.helper=", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd: directory, timeout: 120000, env: { PATH: process.env.PATH, GIT_TERMINAL_PROMPT: "0" } });
  await git(["init", "--quiet"]);
  await git(["remote", "add", "origin", source]);
  await git(["fetch", "--quiet", "--depth=1", "origin", PROGRAM.base]);
  await git(["checkout", "--quiet", "--detach", "FETCH_HEAD"]);
  await writeFile(join(directory, ".mashu.json"), JSON.stringify({ program, base: PROGRAM.base, version: PROGRAM.version,
    verifierDigest: PROGRAM.verifierDigest }) + "\n", { flag: "wx" });
  await verifyCheckout(directory);
  return { directory, program, base: PROGRAM.base };
}
export async function linkedCheckout(start = process.cwd()) {
  let directory = resolve(start);
  for (;;) {
    const link = await readFile(join(directory, ".mashu.json"), "utf8").catch(() => null);
    if (link !== null) {
      let data;
      try { data = JSON.parse(link); } catch { fail("invalid_checkout_link"); }
      if (data.program !== PROGRAM.id || data.base !== PROGRAM.base || data.version !== PROGRAM.version ||
        data.verifierDigest !== PROGRAM.verifierDigest) fail("invalid_checkout_link");
      await verifyCheckout(directory);
      return directory;
    }
    const parent = dirname(directory);
    if (parent === directory) fail("linked_checkout_required_run_mashu_clone");
    directory = parent;
  }
}
export async function safeFile(root, path) {
  const full = join(root, path);
  const stat = await lstat(full).catch(() => null);
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > MAX_FILE || await realpath(full) !== full) fail("unsafe_checkout_file");
  return readFile(full);
}
export async function verifyCheckout(root) {
  for (const [path, hash] of Object.entries(pins)) {
    if (await sha256(await safeFile(root, path)) !== hash) fail("immutable_files_modified");
  }
}
