// GitHub OAuth web login for the Mashu participation flow.
//
// Boundaries of this feature:
// - Browsing and local program verification stay public: every non-auth
//   request falls through to the static assets unchanged.
// - Web login identifies the reader; direct submissions use a separate revocable CLI credential.
// - The session identifies the participant only. The GitHub access token is
//   used once inside the callback to read the public profile and is then
//   discarded; it is never stored, sent to the browser, or written to logs.
// - Scopes are minimal: the authorize request carries no scope, so the app
//   can only read the public profile the browser session already exposes.
//
// Secrets stay outside git: GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and
// SESSION_SIGNING_KEY are runtime secrets (see auth/README.md). When they are
// absent, browser auth returns a visible localized error on the originating
// page; public browsing and the API remain available.

import { createAPI } from "../server/api.js";
import { validProfile } from "../server/credentials.js";
import { canonicalRedirect, destination, readState, returnContext } from "./navigation.js";
export { safeNext } from "./navigation.js";

const SESSION_COOKIE = "mashu_session";
const STATE_COOKIE = "mashu_oauth_state";
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const STATE_TTL_SECONDS = 10 * 60;

const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_USER_URL = "https://api.github.com/user";

export function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function encodeUtf8(text) {
  return new TextEncoder().encode(text);
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    encodeUtf8(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function cookie(options) {
  const parts = [`${options.name}=${options.value}`, "Path=/", "SameSite=Lax", "HttpOnly"];
  if (options.secure) parts.push("Secure");
  parts.push(`Max-Age=${options.maxAge}`);
  return parts.join("; ");
}

function expireCookie(name, secure) {
  return cookie({ name, value: "", maxAge: 0, secure });
}

function respond(status, message, lines = [], statusOverride) {
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const line of lines) headers.append("set-cookie", line);
  const body = message === undefined ? null : JSON.stringify(message);
  return new Response(body, { status: statusOverride ?? status, headers });
}

function redirect(location, lines = [], status = 303) {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const line of lines) headers.append("set-cookie", line);
  return new Response(null, { status, headers });
}

export function parseCookies(header) {
  const jar = new Map();
  if (!header) return jar;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    let value = part.slice(index + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      value = value.replace(/%/g, "%25");
    }
    if (name) jar.set(name, value);
  }
  return jar;
}

function cookieSecure(env, requestUrl) {
  if (env.COOKIE_INSECURE === "1") return false;
  return new URL(requestUrl).protocol === "https:";
}

function configured(env) {
  return Boolean(
    env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.SESSION_SIGNING_KEY,
  );
}

export async function createSession(env, profile, atSeconds) {
  const payload = {
    v: 1,
    login: profile.login,
    id: profile.id,
    avatar_url: profile.avatar_url,
    html_url: profile.html_url,
    iat: atSeconds,
    exp: atSeconds + SESSION_TTL_SECONDS,
  };
  const body = bytesToBase64Url(encodeUtf8(JSON.stringify(payload)));
  const key = await hmacKey(env.SESSION_SIGNING_KEY);
  const signature = bytesToBase64Url(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, encodeUtf8(body))),
  );
  return `${body}.${signature}`;
}

export async function readSession(env, cookieValue, atSeconds) {
  if (!cookieValue) return null;
  const dot = cookieValue.indexOf(".");
  const body = cookieValue.slice(0, dot);
  const signature = cookieValue.slice(dot + 1);
  if (!body || !signature || !env.SESSION_SIGNING_KEY) return null;
  const key = await hmacKey(env.SESSION_SIGNING_KEY);
  let valid;
  try {
    valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(signature),
      encodeUtf8(body),
    );
  } catch {
    return null;
  }
  if (!valid) return null;
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(body)));
  } catch {
    return null;
  }
  if (payload.v !== 1) return null;
  if (typeof payload.exp !== "number" || payload.exp <= atSeconds) return null;
  if (!validProfile(payload)) return null;
  return payload;
}

async function startLogin(url, env, secure) {
  const { next, lang } = returnContext(url.searchParams);
  if (!configured(env)) return redirect(destination(next, lang, "unavailable"));
  const state = `${randomToken()}.${lang}.${next}`;
  const authorize = new URL(GITHUB_AUTHORIZE_URL);
  authorize.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", `${url.origin}/auth/callback`);
  authorize.searchParams.set("state", state);
  return redirect(authorize.toString(), [
    cookie({ name: STATE_COOKIE, value: state, maxAge: STATE_TTL_SECONDS, secure }),
  ]);
}

async function providerProfile(url, env, code, fetchImpl) {
  let tokenResponse;
  try {
    tokenResponse = await fetchImpl(GITHUB_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET,
        code, redirect_uri: `${url.origin}/auth/callback` }).toString(),
    });
  } catch { return { error: "network" }; }
  const token = tokenResponse.ok ? await tokenResponse.json().catch(() => null) : null;
  if (typeof token?.access_token !== "string" || !token.access_token) return { error: "exchange" };
  let response;
  try {
    response = await fetchImpl(GITHUB_USER_URL, { headers: { authorization: `Bearer ${token.access_token}`,
      accept: "application/vnd.github+json", "user-agent": "mashu-participation-login" } });
  } catch { return { error: "network" }; }
  const profile = response.ok ? await response.json().catch(() => null) : null;
  return validProfile(profile) ? { profile } : { error: "profile" };
}

async function finishLogin(request, url, env, secure, fetchImpl) {
  const cookieState = parseCookies(request.headers.get("cookie")).get(STATE_COOKIE);
  const context = readState(cookieState);
  const { next, lang } = context ?? { next: "/", lang: "en" };
  const dropState = expireCookie(STATE_COOKIE, secure);
  const failure = error => redirect(destination(next, lang, error), [dropState]);
  if (!configured(env)) return failure("unavailable");
  // Only the browser-held state selects the return path and language, including
  // denial/failure paths. Callback query parameters cannot override either.
  if (!context || url.searchParams.getAll("state").length !== 1 || cookieState !== url.searchParams.get("state")) return failure("state");
  if (url.searchParams.has("error")) return failure(url.searchParams.get("error") === "access_denied" ? "denied" : "provider");
  const code = url.searchParams.get("code");
  if (!code || url.searchParams.getAll("code").length !== 1) return failure("request");
  const result = await providerProfile(url, env, code, fetchImpl);
  if (result.error) return failure(result.error);
  const session = await createSession(env, result.profile, nowSeconds());
  return redirect(destination(next, lang), [
    cookie({ name: SESSION_COOKIE, value: session, maxAge: SESSION_TTL_SECONDS, secure }), dropState,
  ]);
}

/** Deterministic OAuth client; tests inject `fetchImpl` to stand in for GitHub. */
export function createAuthApp({ fetchImpl = globalThis.fetch } = {}) {
  const api = createAPI({ fetchImpl });
  return async function handleRequest(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const secure = cookieSecure(env, request.url);
    const canonical = canonicalRedirect(url);
    if (canonical) return redirect(canonical.location, [], canonical.status);
    if (path.startsWith("/api/") && path !== "/api/whoami") return api(request, env);
    if (path === "/login" || path === "/login/") return startLogin(url, env, secure);
    if (path === "/auth/callback") return finishLogin(request, url, env, secure, fetchImpl);
    if (path === "/logout") {
      const { next, lang } = returnContext(url.searchParams);
      return redirect(destination(next, lang), [expireCookie(SESSION_COOKIE, secure)]);
    }

    if (path === "/api/whoami") {
      const jar = parseCookies(request.headers.get("cookie"));
      const session = await readSession(env, jar.get(SESSION_COOKIE), nowSeconds());
      if (!session) return respond(401, { error: "unauthenticated" });
      return respond(200, {
        login: session.login,
        id: session.id,
        avatar_url: session.avatar_url,
        html_url: session.html_url,
        exp: session.exp,
      });
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return respond(500, { error: "auth_assets_missing" });
  };
}

const handler = createAuthApp();

export default {
  async fetch(request, env, ctx) {
    return handler(request, env, ctx);
  },
};
