import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const program = JSON.parse(await readFile("shared/program.json", "utf8"));
const pins = JSON.parse(await readFile("shared/pins.json", "utf8"));
const paths = [...Object.keys(pins), "package.json", "package-lock.json", ".nvmrc",
  ".github/workflows/submissions.yml", "scripts/lock-verifier.mjs", "cli/client.js"];
for (const directory of ["shared", "verifier"]) {
  for (const name of await readdir(directory)) {
    if (name !== "verifier-contract.json" && /\.(js|json|lean)$|^Dockerfile$/.test(name)) paths.push(`${directory}/${name}`);
  }
}
const files = Object.fromEntries(await Promise.all(paths.sort().map(async (path) => [path, hash(await readFile(path))])));
const contract = { format: 1, version: "quic-encode-rv64/direct-v1", program: program.id, base: program.base, files };
const digest = hash(JSON.stringify(contract));
const manifest = JSON.stringify({ ...contract, digest }, null, 2) + "\n";
const migrationPath = "migrations/0003_verifier_contract.sql";
const migration = `CREATE TABLE verifier_installation_guard (legacy_count INTEGER CHECK (legacy_count = 0));
INSERT INTO verifier_installation_guard SELECT count(*) FROM submissions;
DROP TABLE verifier_installation_guard;
ALTER TABLE programs ADD COLUMN verifier_digest TEXT NOT NULL DEFAULT '${digest}';
ALTER TABLE programs ADD COLUMN verifier_manifest TEXT NOT NULL DEFAULT '${JSON.stringify({ ...contract, digest })}';
ALTER TABLE submissions ADD COLUMN verifier_digest TEXT NOT NULL DEFAULT '${digest}';
CREATE TRIGGER program_contract_immutable BEFORE UPDATE ON programs
WHEN NEW.verifier_digest <> OLD.verifier_digest OR NEW.version <> OLD.version OR NEW.verifier_manifest <> OLD.verifier_manifest
BEGIN SELECT RAISE(ABORT, 'immutable_verifier_contract'); END;
CREATE TRIGGER submission_contract_insert BEFORE INSERT ON submissions
WHEN NOT EXISTS (SELECT 1 FROM programs WHERE id = NEW.program
  AND verifier_digest = NEW.verifier_digest AND version = NEW.version)
BEGIN SELECT RAISE(ABORT, 'verifier_contract_mismatch'); END;
CREATE TRIGGER submission_contract_immutable BEFORE UPDATE ON submissions
WHEN NEW.verifier_digest <> OLD.verifier_digest
BEGIN SELECT RAISE(ABORT, 'immutable_verifier_contract'); END;
`;
if (process.argv[2] === "--write") {
  await writeFile("shared/verifier-contract.json", manifest);
  await writeFile(migrationPath, migration);
} else {
  if (await readFile("shared/verifier-contract.json", "utf8") !== manifest ||
    await readFile(migrationPath, "utf8") !== migration) throw new Error("Verifier contract drift: freeze this program and create a successor");
}
process.stdout.write(`Verifier contract: ${digest}\n`);
