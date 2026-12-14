import { fail, sha256 } from "../shared/contract.js";
import { now, rateLimit, statement } from "./store.js";

export function validProfile(profile) {
  return profile && Number.isSafeInteger(profile.id) && profile.id > 0 &&
    typeof profile.login === "string" && /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(profile.login);
}
export async function exchange(env, token, fetchImpl) {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) fail("auth_not_configured", 503);
  if (typeof token !== "string" || !/^[\w-]{10,256}$/.test(token)) fail("invalid_github_token");
  let response;
  try {
    response = await fetchImpl(`https://api.github.com/applications/${encodeURIComponent(env.GITHUB_CLIENT_ID)}/token`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}`,
        "content-type": "application/json", accept: "application/vnd.github+json", "user-agent": "mashu-cli-auth" },
      body: JSON.stringify({ access_token: token }),
    });
  } catch { fail("auth_unreachable", 502); }
  if (!response.ok) fail("github_token_rejected", 401);
  const body = await response.json().catch(() => null);
  if (!validProfile(body?.user) || !Array.isArray(body.scopes) || body.scopes.length) fail("github_token_rejected", 401);
  await rateLimit(env.DB, `login:${body.user.id}`, 20);
  const credential = `msh_${crypto.randomUUID()}${crypto.randomUUID()}`;
  const expires = now() + 86400;
  await statement(env.DB, "INSERT INTO credentials(hash, user_id, login, expires) VALUES (?, ?, ?, ?)",
    await sha256(credential), body.user.id, body.user.login, expires).run();
  return { credential, expires, login: body.user.login };
}
export async function authenticate(request, db) {
  const hash = await credentialHash(request);
  const user = await statement(db, "SELECT * FROM credentials WHERE hash = ? AND expires > ? AND revoked = 0", hash, now()).first();
  if (!user) fail("credential_expired_or_revoked", 401);
  return user;
}
async function credentialHash(request) {
  const auth = request.headers.get("authorization") ?? "";
  if (!/^Bearer msh_[a-f0-9-]{72}$/.test(auth)) fail("unauthenticated", 401);
  return sha256(auth.slice(7));
}
export async function revoke(request, db) {
  const hash = await credentialHash(request);
  const user = await statement(db, "UPDATE credentials SET revoked = 1 WHERE hash = ? RETURNING hash", hash).first();
  if (!user) fail("unauthenticated", 401);
}
export async function authenticateVerifier(request, env) {
  if (!env.VERIFIER_KEY || env.VERIFIER_KEY.length < 32) fail("verifier_not_configured", 503);
  const auth = request.headers.get("authorization") ?? "";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.VERIFIER_KEY),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`Bearer ${env.VERIFIER_KEY}`));
  if (!await crypto.subtle.verify("HMAC", key, signature, new TextEncoder().encode(auth))) fail("unauthenticated", 401);
}
