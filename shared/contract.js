export const PROGRAM = Object.freeze({
  id: "quic-encode-rv64",
  version: "quic-encode-rv64/v1",
  base: "00c87ca7b20c3a8e019c56171794669c3b223bd9",
  repository: "https://github.com/NyxFoundation/mashu.git",
  editable: "programs/quic-encode-rv64/verifier/lean/Mashu/Quic/Submission.lean",
  metric: "rv64-dynamic-instructions-equal-width",
  baseline: 446,
  perVector: [26, 26, 38, 38, 60, 60, 99, 99],
  claimedScoreRequired: false,
});
export const MAX_FILE = 128 * 1024;
export const MAX_ARCHIVE = MAX_FILE + 4096;
export const MAX_BODY = 192 * 1024;
export class PublicError extends Error {
  constructor(code, status = 400) { super(code); this.status = status; }
}
export const fail = (code, status = 400) => { throw new PublicError(code, status); };
export async function sha256(bytes) {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))]
    .map((value) => value.toString(16).padStart(2, "0")).join("");
}
export function publicText(value, max, field) {
  if (typeof value !== "string" || !value.trim() || value.length > max ||
    /[\u0000-\u0008\u000b-\u001f\u007f<>\u202a-\u202e\u2066-\u2069]/u.test(value)) fail(`invalid_${field}`);
  return value.trim().normalize("NFC");
}
export function metadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).some((key) => !["note", "model", "harness"].includes(key))) fail("invalid_metadata");
  return { note: publicText(value.note, 2000, "note"),
    model: publicText(value.model, 160, "model"), harness: publicText(value.harness, 160, "harness") };
}
export function scoreResult(value) {
  if (!value || !["accepted", "rejected"].includes(value.status)) fail("invalid_result");
  if (value.status === "rejected") {
    if (!["proof_rejected", "resource_limit", "verifier_failed"].includes(value.reason)) fail("invalid_result");
    return { status: "rejected", reason: value.reason, score: null, counts: null };
  }
  if (!Array.isArray(value.counts) || value.counts.length !== 8 ||
    !value.counts.every((n) => Number.isSafeInteger(n) && n > 0 && n <= 128)) fail("invalid_score");
  const score = value.counts.reduce((sum, n) => sum + n, 0);
  if (value.score !== score) fail("invalid_score");
  return { status: "accepted", reason: null, score, counts: value.counts };
}
export async function boundedBody(request, limit = MAX_BODY) {
  if (Number(request.headers.get("content-length")) > limit) fail("body_too_large", 413);
  if (!request.body) fail("empty_body");
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) fail("body_too_large", 413);
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
export async function readJSON(request, limit) {
  const bytes = await boundedBody(request, limit);
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { fail("invalid_json"); }
}
