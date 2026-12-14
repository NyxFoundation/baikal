#!/usr/bin/env node
import { Command } from "commander";
import { readFile } from "node:fs/promises";
import { PROGRAM, metadata, PublicError, sha256 } from "../shared/contract.js";
import { packCandidate } from "../shared/archive.js";
import { apiOrigin, apiRequest, deviceLogin, logout } from "./client.js";
import { cloneProgram, linkedCheckout, safeFile } from "./checkout.js";
import { setupVerifier, verifyCandidate } from "../verifier/local.js";

const cli = new Command().name("mashu").description("Machine-verified research submissions. Local scores are not acceptance.")
  .version("0.1.0").option("--api <url>", "Mashu API origin", "https://mashu.shoukitsuda.workers.dev")
  .option("--json", "Print machine-readable JSON results");
const api = () => apiOrigin(cli.opts().api);
function output(value) {
  process.stdout.write(cli.opts().json ? JSON.stringify(value) + "\n" :
    Object.entries(value).map(([key, item]) => `${key}: ${typeof item === "object" ? JSON.stringify(item) : item}`).join("\n") + "\n");
}
cli.command("login").description("GitHub Device Flow; store a revocable 24-hour Mashu credential")
  .action(async () => output(await deviceLogin(api())));
cli.command("logout").description("Revoke this CLI credential and remove its local file")
  .action(async () => output(await logout(api())));
cli.command("clone <program> [directory]").description("Create a linked checkout at the immutable program base")
  .option("--source <repository>", "Public repository or local mirror with the pinned commit", PROGRAM.repository)
  .action(async (program, directory, options) => output(await cloneProgram(program, directory ?? program, options.source)));
cli.command("setup").description("Build the isolated, pinned verifier (requires Docker; public downloads only)")
  .action(async () => { await linkedCheckout(); output(await setupVerifier()); });
cli.command("run").description("Verify the candidate in isolation; does not submit or accept it")
  .action(async () => {
    const root = await linkedCheckout();
    const verdict = await verifyCandidate(await safeFile(root, PROGRAM.editable));
    output({ ...verdict, acceptance: "local-only" });
    if (verdict.status !== "accepted") process.exitCode = 1;
  });
cli.command("submit").description("Upload only Submission.lean; note, exact model and harness are public")
  .requiredOption("--note-file <path>", "UTF-8 public explanation (max 2000 characters)")
  .requiredOption("--model <model>", "Exact underlying model identifier (human for no model)")
  .requiredOption("--harness <harness>", "Exact solver tool/version (manual for no harness)")
  .option("--idempotency-key <key>", "Stable key for retry; default is content-derived")
  .action(async (options) => {
    const root = await linkedCheckout();
    const meta = metadata({ note: await readFile(options.noteFile, "utf8"), model: options.model, harness: options.harness });
    const artifact = (await packCandidate(await safeFile(root, PROGRAM.editable))).toString("base64");
    const body = JSON.stringify({ metadata: meta, artifact });
    const key = options.idempotencyKey ?? await sha256(body);
    output(await apiRequest(api(), "/api/submissions", { method: "POST", body,
      headers: { "idempotency-key": key } }, true));
  });
cli.command("status <id>").description("Read the server verdict for a submission")
  .action(async (id) => {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new PublicError("invalid_submission_id");
    output(await apiRequest(api(), `/api/submissions/${id}`));
  });
cli.command("submissions").description("List the 50 most recent public submissions")
  .action(async () => output({ submissions: await apiRequest(api(), "/api/submissions") }));
cli.command("program").description("Read the fixed rules and canonical Frontier")
  .action(async () => output(await apiRequest(api(), `/api/programs/${PROGRAM.id}`)));
try { await cli.parseAsync(); }
catch (error) {
  const message = error instanceof PublicError ? error.message : "operation_failed_check_setup_and_retry";
  process.stderr.write(JSON.stringify({ error: message }) + "\n");
  process.exitCode = error instanceof PublicError && error.status === 401 ? 3 : 2;
}
