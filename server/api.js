import { Buffer } from "node:buffer";
import verifierContract from "../shared/verifier-contract.json" with { type: "json" };
import { boundedBody, fail, metadata, PROGRAM, PublicError, readJSON, scoreResult, sha256 } from "../shared/contract.js";
import { validateArchive } from "../shared/archive.js";
import { authenticate, authenticateVerifier, exchange, revoke } from "./credentials.js";
import { claim, complete, createSubmission, getSubmission, listSubmissions, rateLimit, statement } from "./store.js";

export const json = (value, status = 200) => new Response(JSON.stringify(value), { status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "x-content-type-options": "nosniff", ...(status === 429 ? { "retry-after": "3600" } : {}) } });

async function publicProgram(env) {
  const row = env.DB ? await statement(env.DB, "SELECT * FROM programs WHERE id = ?", PROGRAM.id).first() : null;
  const enabled = env.SUBMISSIONS_ENABLED === "1" && row?.verifier_digest === PROGRAM.verifierDigest;
  return { ...PROGRAM, verifierDigest: row?.verifier_digest ?? PROGRAM.verifierDigest,
    verifierContract: row ? JSON.parse(row.verifier_manifest) : verifierContract,
    enabled, historyAvailable: Boolean(env.DB), frontier: { score: row?.frontier_score ?? PROGRAM.baseline,
    submission: row?.frontier_id ?? null } };
}
async function submit(request, env) {
  const owner = await authenticate(request, env.DB);
  const key = request.headers.get("idempotency-key") ?? "";
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(key)) fail("invalid_idempotency_key");
  const body = await readJSON(request);
  if (!body || Object.keys(body).sort().join() !== "artifact,metadata") fail("invalid_submission");
  const meta = metadata(body.metadata);
  if (typeof body.artifact !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.artifact)) fail("invalid_archive");
  const bytes = Buffer.from(body.artifact, "base64");
  if (bytes.toString("base64") !== body.artifact) fail("invalid_archive");
  const { artifactHash, fileHash } = await validateArchive(bytes);
  return json(await createSubmission(env.DB, owner, key, meta, body.artifact, { artifactHash, fileHash }), 202);
}
async function verifier(request, env, path) {
  await authenticateVerifier(request, env);
  if (request.method !== "POST") fail("method_not_allowed", 405);
  const body = await readJSON(request, 4096);
  if (body?.verifierDigest !== PROGRAM.verifierDigest) fail("verifier_contract_mismatch", 409);
  if (path === "/api/verifier/claim") return json(await claim(env.DB));
  const match = path.match(/^\/api\/verifier\/([a-f0-9-]{36})\/result$/);
  if (!match) fail("not_found", 404);
  if (!body || typeof body.lease !== "string" || body.version !== PROGRAM.version || body.base !== PROGRAM.base) fail("invalid_result");
  return json(await complete(env.DB, match[1], body, scoreResult(body)));
}
export function createAPI({ fetchImpl = fetch } = {}) {
  return async (request, env) => {
    try { return await route(request, env, fetchImpl); }
    catch (error) {
      return json({ error: error instanceof PublicError ? error.message : "service_unavailable" },
        error instanceof PublicError ? error.status : 503);
    }
  };
}
async function route(request, env, fetchImpl) {
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === `/api/programs/${PROGRAM.id}`) return json(await publicProgram(env));
  if (request.method === "GET" && path === "/api/config") return json({ clientId: env.GITHUB_CLIENT_ID ?? null });
  if (!env.DB) fail("submissions_not_configured", 503);
  if (path.startsWith("/api/verifier/")) return verifier(request, env, path);
  if (request.method === "GET" && path === "/api/submissions") return json(await listSubmissions(env.DB));
  const download = path.match(/^\/api\/submissions\/([a-f0-9-]{36})\/artifact$/);
  if (request.method === "GET" && download) {
    const row = await statement(env.DB, "SELECT artifact, artifact_hash FROM submissions WHERE id = ?", download[1]).first();
    if (!row) fail("submission_not_found", 404);
    return new Response(Buffer.from(row.artifact, "base64"), { headers: { "content-type": "application/x-tar",
      "content-disposition": `attachment; filename="${download[1]}.tar"`, "x-content-type-options": "nosniff",
      "cache-control": "public, max-age=31536000, immutable", etag: `"${row.artifact_hash}"` } });
  }
  const match = path.match(/^\/api\/submissions\/([a-f0-9-]{36})$/);
  if (request.method === "GET" && match) return json(await getSubmission(env.DB, match[1]));
  if (request.method !== "POST") fail("not_found", 404);
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  await rateLimit(env.DB, `ip:${await sha256(ip)}`, 60);
  if (path === "/api/auth/exchange") {
    if (env.SUBMISSIONS_ENABLED !== "1") fail("submissions_paused", 503);
    await rateLimit(env.DB, "exchange:global", 1000);
    const body = await readJSON(request, 4096);
    return json(await exchange(env, body?.githubToken, fetchImpl));
  }
  if (path === "/api/auth/revoke") {
    await boundedBody(request, 64);
    await revoke(request, env.DB);
    return json({ revoked: true });
  }
  if (path === "/api/submissions") {
    if (env.SUBMISSIONS_ENABLED !== "1") fail("submissions_paused", 503);
    return submit(request, env);
  }
  fail("not_found", 404);
}
