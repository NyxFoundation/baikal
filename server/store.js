import { fail, PROGRAM, sha256 } from "../shared/contract.js";

const PUBLIC = "id, program, version, base, verifier_digest, login, user_id, note, model, harness, artifact_hash, file_hash, status, created, finished, attempt, score, counts, reason";
export const statement = (db, sql, ...args) => db.prepare(sql).bind(...args);
export const now = () => Math.floor(Date.now() / 1000);
export async function requireProgramContract(db) {
  const program = await statement(db, "SELECT verifier_digest FROM programs WHERE id = ? AND version = ?", PROGRAM.id, PROGRAM.version).first();
  if (program?.verifier_digest !== PROGRAM.verifierDigest) fail("verifier_contract_mismatch", 409);
}

export async function rateLimit(db, key, max, window = 3600) {
  const at = now();
  const row = await statement(db, `INSERT INTO limits(key, count, expires) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET count = CASE WHEN expires <= ? THEN 1 ELSE count + 1 END,
    expires = CASE WHEN expires <= ? THEN excluded.expires ELSE expires END RETURNING count`,
  key, at + window, at, at).first();
  if (row.count > max) fail("rate_limited", 429);
}
export async function getSubmission(db, id) {
  const row = await statement(db, `SELECT ${PUBLIC} FROM submissions WHERE id = ?`, id).first();
  if (!row) fail("submission_not_found", 404);
  return { ...row, counts: row.counts ? JSON.parse(row.counts) : null };
}
export async function listSubmissions(db) {
  const { results } = await db.prepare(`SELECT ${PUBLIC} FROM submissions ORDER BY created DESC, id DESC LIMIT 50`).all();
  return results.map((row) => ({ ...row, counts: row.counts ? JSON.parse(row.counts) : null }));
}
export async function createSubmission(db, owner, key, meta, artifact, hashes) {
  await requireProgramContract(db);
  const fingerprint = await sha256(JSON.stringify({ ...meta, ...hashes, version: PROGRAM.version, verifierDigest: PROGRAM.verifierDigest }));
  const id = crypto.randomUUID();
  try { await statement(db, `INSERT INTO submissions
    (id, program, version, base, verifier_digest, user_id, login, note, model, harness, idempotency_key,
    fingerprint, artifact, artifact_hash, file_hash, status, created)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)
    ON CONFLICT(user_id, idempotency_key) DO NOTHING`, id, PROGRAM.id, PROGRAM.version,
  PROGRAM.base, PROGRAM.verifierDigest, owner.user_id, owner.login, meta.note, meta.model, meta.harness, key,
  fingerprint, artifact, hashes.artifactHash, hashes.fileHash, now()).run(); }
  catch (error) {
    if (String(error.message).includes("submission_rate_limited")) fail("rate_limited", 429);
    throw error;
  }
  const row = await statement(db, "SELECT id, fingerprint FROM submissions WHERE user_id = ? AND idempotency_key = ?", owner.user_id, key).first();
  return sameSubmission(db, row, fingerprint);
}
function sameSubmission(db, row, fingerprint) {
  if (row.fingerprint !== fingerprint) fail("idempotency_conflict", 409);
  return getSubmission(db, row.id);
}
export async function claim(db) {
  await requireProgramContract(db);
  const lease = crypto.randomUUID();
  const at = now();
  const results = await db.batch([
    statement(db, `UPDATE attempts SET finished = ?, outcome = 'lease_expired'
      WHERE finished IS NULL AND submission IN (SELECT id FROM submissions
      WHERE status = 'running' AND lease_until <= ?)`, at, at),
    statement(db, `UPDATE submissions SET status = 'rejected', finished = ?, reason = 'verifier_failed'
      WHERE status = 'running' AND lease_until <= ? AND attempt >= 3`, at, at),
    statement(db, `UPDATE submissions SET status = 'running', attempt = attempt + 1,
      lease = ?, lease_until = ? WHERE id = (SELECT id FROM submissions
      WHERE status = 'queued' OR (status = 'running' AND lease_until <= ?)
      ORDER BY created, id LIMIT 1) RETURNING *`, lease, at + 7200, at),
    statement(db, `INSERT INTO attempts(submission, attempt, lease, started)
      SELECT id, attempt, lease, ? FROM submissions WHERE lease = ?`, at, lease),
  ]);
  const row = results[2].results[0];
  if (!row) return null;
  return { id: row.id, attempt: row.attempt, lease, artifact: row.artifact,
    artifactHash: row.artifact_hash, fileHash: row.file_hash, version: row.version, base: row.base,
    verifierDigest: row.verifier_digest };
}
export async function complete(db, id, input, verdict) {
  await requireProgramContract(db);
  const hash = await sha256(JSON.stringify({ lease: input.lease, verifierDigest: input.verifierDigest, ...verdict }));
  const row = await statement(db, "SELECT status, lease, result_hash, verifier_digest FROM submissions WHERE id = ?", id).first();
  if (!row) fail("submission_not_found", 404);
  if (input.verifierDigest !== row.verifier_digest) fail("verifier_contract_mismatch", 409);
  if (row.result_hash === hash) return getSubmission(db, id);
  if (row.status !== "running" || row.lease !== input.lease) fail("invalid_transition", 409);
  const at = now();
  const results = await db.batch([
    statement(db, `UPDATE submissions SET status = ?, score = ?, counts = ?, reason = ?, finished = ?, result_hash = ?
      WHERE id = ? AND status = 'running' AND lease = ? AND lease_until > ? RETURNING id`,
    verdict.status, verdict.score, verdict.counts ? JSON.stringify(verdict.counts) : null,
    verdict.reason, at, hash, id, input.lease, at),
    statement(db, `UPDATE programs SET frontier_id = ?, frontier_score = ?
      WHERE id = ? AND frontier_score > ? AND EXISTS (SELECT 1 FROM submissions
      WHERE id = ? AND status = 'accepted' AND result_hash = ?)`,
    id, verdict.score ?? PROGRAM.baseline, PROGRAM.id, verdict.score ?? PROGRAM.baseline, id, hash),
    statement(db, `UPDATE attempts SET finished = ?, outcome = ? WHERE submission = ? AND lease = ?
      AND EXISTS (SELECT 1 FROM submissions WHERE id = ? AND result_hash = ?)`,
    at, verdict.status, id, input.lease, id, hash),
  ]);
  if (!results[0].results.length) {
    const retry = await statement(db, "SELECT result_hash FROM submissions WHERE id = ?", id).first();
    if (retry?.result_hash !== hash) fail("invalid_transition", 409);
  }
  return getSubmission(db, id);
}
