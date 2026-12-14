// Mock-provider suite for the GitHub OAuth participation login.
// Deterministic and offline: the GitHub endpoints are the in-process mock.
// Live verification against github.com is an operator step (auth/README.md).
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createAuthApp,
  createSession,
  parseCookies,
  randomToken,
  readSession,
  safeNext,
} from "../index.js";
import { createMockGitHub } from "./mock-github.mjs";

const SECRET = "test-session-signing-key-0123456789abcdef";
const ENV_WITH_SECRET = { GITHUB_CLIENT_ID: "cid-123", GITHUB_CLIENT_SECRET: "csecret-456", SESSION_SIGNING_KEY: SECRET };

function siteRequest(path, { headers } = {}) {
  return new Request(`https://site.test${path}`, { headers, redirect: "manual" });
}

function getSetCookie(response) {
  return response.headers.getSetCookie();
}

function sessionFrom(response) {
  // The signed session plus the state-drop cookie; the request layer must keep
  // them separate, which getSetCookie() guarantees.
  const lines = getSetCookie(response);
  return lines.find((line) => line.startsWith("mashu_session="));
}

test("should return a visible error while secrets are missing and assets still serve", async () => {
  const app = createAuthApp({});
  const env = {};
  for (const path of ["/login", "/auth/callback?code=a&state=b"]) {
    const response = await app(siteRequest(path), env, {});
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "/?lang=en&auth_error=unavailable");
  }
  // Browsing stays public: unknown routes fall through to the ASSETS binding.
  let assetsServed = 0;
  const envWithAssets = { ASSETS: { fetch: async (request) => (assetsServed++, new Response("asset:" + new URL(request.url).pathname)) } };
  const page = await app(siteRequest("/"), envWithAssets, {});
  assert.equal(assetsServed, 1);
  assert.equal(await page.text(), "asset:/");
});

test("login redirects to the GitHub authorize page with a state cookie and the fixed callback URL", async () => {
  const app = createAuthApp({});
  const response = await app(siteRequest("/login"), ENV_WITH_SECRET, {});
  assert.equal(response.status, 303);
  const [stateCookie] = getSetCookie(response);
  assert.match(stateCookie, /^mashu_oauth_state=[A-Za-z0-9_-]+\./);
  assert.match(stateCookie, /HttpOnly/);
  assert.match(stateCookie, /Secure/);
  assert.match(stateCookie, /SameSite=Lax/);
  assert.match(stateCookie, /Max-Age=600/);
  const location = new URL(response.headers.get("location"));
  assert.equal(location.origin, "https://github.com");
  assert.equal(location.pathname, "/login/oauth/authorize");
  assert.equal(location.searchParams.get("client_id"), "cid-123");
  assert.equal(location.searchParams.get("redirect_uri"), "https://site.test/auth/callback");
  assert.equal(location.searchParams.get("scope"), null, "no scope is requested: identity only");
  assert.ok(location.searchParams.get("state"));
});

test("login keeps only allowlisted next targets and falls back to / otherwise", async () => {
  for (const [next, stored, finalTarget] of [
    ["/programs/quic-encode-rv64", "/programs/quic-encode-rv64", "/programs/quic-encode-rv64"],
    ["/", "/", "/"],
    ["//evil.test", "/", "/"],
    ["https://evil.test", "/", "/"],
  ]) {
    const app = createAuthApp({});
    const response = await app(siteRequest(`/login?next=${encodeURIComponent(next)}`), ENV_WITH_SECRET, {});
    const state = new URL(response.headers.get("location")).searchParams.get("state");
    const dot = state.indexOf(".");
    const carried = state.slice(state.indexOf(".", dot + 1) + 1);
    assert.equal(carried, stored, `next=${next} is ${stored === "" ? "not stored" : "stored"}`);
    assert.equal(safeNext(carried), finalTarget);
  }
});

test("the full happy path exchanges the code server-side, sets a signed session and drops the state", async () => {
  const mock = createMockGitHub({ clientId: "cid-123", clientSecret: "csecret-456" });
  const app = createAuthApp({ fetchImpl: mock });

  const login = await app(siteRequest("/login?next=/programs/quic-encode-rv64"), ENV_WITH_SECRET, {});
  const stateCookie = getSetCookie(login)[0];
  const stateValue = stateCookie.split(";")[0].split("=")[1];
  const state = new URL(login.headers.get("location")).searchParams.get("state");
  assert.equal(state, stateValue, "the cookie state and the authorize state agree");

  const callback = await app(
    siteRequest(`/auth/callback?code=mock-code-ok&state=${encodeURIComponent(state)}`, {
      headers: { cookie: `mashu_oauth_state=${stateValue}` },
    }),
    ENV_WITH_SECRET,
    {},
  );
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get("location"), "/programs/quic-encode-rv64?lang=ja");

  const sessionCookie = sessionFrom(callback);
  assert.ok(sessionCookie, "a session cookie is set");
  assert.match(sessionCookie, /HttpOnly/);
  assert.match(sessionCookie, /Secure/);
  assert.match(sessionCookie, /SameSite=Lax/);
  assert.match(sessionCookie, /Max-Age=604800/);
  const [cookiePair] = getSetCookie(callback).filter((line) => line.startsWith("mashu_oauth_state="));
  assert.match(cookiePair, /Max-Age=0/, "the single-use state cookie is dropped");

  const me = await app(
    siteRequest("/api/whoami", { headers: { cookie: sessionCookie.split(";")[0] } }),
    ENV_WITH_SECRET,
    {},
  );
  assert.equal(me.status, 200);
  const identity = await me.json();
  assert.equal(identity.login, "mashu-participant");
  assert.equal(identity.html_url, "https://github.com/mashu-participant");
  assert.equal(JSON.stringify(identity).includes("token"), false, "no token in the identity response");
});

test("whoami never exposes an access token and the session payload carries none", async () => {
  const mock = createMockGitHub({ clientId: "cid-123", clientSecret: "csecret-456" });
  const session = await createSession(ENV_WITH_SECRET, mock.profile, 1_700_000_000);
  const payload = Buffer.from(session.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString();
  assert.ok(!payload.includes("mock-token"), "the stored session holds identity fields only");
  assert.deepEqual(Object.keys(JSON.parse(payload)).sort(), [
    "avatar_url", "exp", "html_url", "iat", "id", "login", "v",
  ]);
});

test("a tampered or expired session is rejected", async () => {
  const app = createAuthApp({});
  const profile = { login: "x", id: 1, avatar_url: "https://a", html_url: "https://u" };
  const session = await createSession(ENV_WITH_SECRET, profile, 1_700_000_000);
  const tamperedCookie = `mashu_session=${session.slice(0, -2)}zz`;
  const tampered = await app(siteRequest("/api/whoami", { headers: { cookie: tamperedCookie } }), ENV_WITH_SECRET, {});
  assert.equal(tampered.status, 401);
  // Signatures are keyed, not just encoded: a resigned body with another key fails too.
  const otherEnv = { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "s", SESSION_SIGNING_KEY: "another-key-at-least-32-bytes--" };
  const foreign = await createSession(otherEnv, profile, 1_700_000_000);
  const rejected = await app(
    siteRequest("/api/whoami", { headers: { cookie: `mashu_session=${foreign}` } }),
    ENV_WITH_SECRET,
    {},
  );
  assert.equal(rejected.status, 401);
  const expired = await createSession(ENV_WITH_SECRET, profile, 0);
  const stale = await app(siteRequest("/api/whoami", { headers: { cookie: `mashu_session=${expired}` } }), ENV_WITH_SECRET, {});
  assert.equal(stale.status, 401);
  const body = await stale.json();
  assert.equal(body.error, "unauthenticated");
});

test("denied consent returns to / without a session and without echoing provider text", async () => {
  const mock = createMockGitHub({ clientId: "cid-123", clientSecret: "csecret-456" });
  const app = createAuthApp({ fetchImpl: mock });
  const denial = await app(siteRequest("/auth/callback?error=access_denied&error_description=User%20cancelled"), ENV_WITH_SECRET, {});
  assert.equal(denial.status, 303);
  assert.equal(denial.headers.get("location"), "/?lang=en&auth_error=state");
  assert.equal(getSetCookie(denial).filter((l) => l.startsWith("mashu_session=")).length, 0);
  assert.ok(!denial.headers.get("location").includes("cancelled"), "provider strings are not echoed");
  const other = await app(siteRequest("/auth/callback?error=redirect_uri_mismatch"), ENV_WITH_SECRET, {});
  assert.equal(other.headers.get("location"), "/?lang=en&auth_error=state");
});

test("a missing, stale or forged state is rejected before any token exchange", async () => {
  const mock = createMockGitHub({ clientId: "cid-123", clientSecret: "csecret-456" });
  const app = createAuthApp({ fetchImpl: mock });
  const noState = await app(siteRequest("/auth/callback?code=mock-code-ok"), ENV_WITH_SECRET, {});
  assert.equal(noState.status, 303);
  assert.equal(getSetCookie(noState).filter((l) => l.startsWith("mashu_session=")).length, 0);

  const forged = await app(
    siteRequest("/auth/callback?code=mock-code-ok&state=forged./", {
      headers: { cookie: `mashu_oauth_state=${randomToken()}.en./` },
    }),
    ENV_WITH_SECRET,
    {},
  );
  assert.equal(forged.status, 303);
  assert.equal(forged.headers.get("location"), "/?lang=en&auth_error=state");
  assert.equal(mock.issuedTokens.size, 0, "no token was exchanged without a matching state");

  const missingCookieState = await app(
    siteRequest("/auth/callback?code=mock-code-ok&state=stale./"),
    ENV_WITH_SECRET,
    {},
  );
  assert.equal(missingCookieState.status, 303);
});

test("should return fixed visible provider errors without a session", async () => {
  const app = createAuthApp({ fetchImpl: createMockGitHub({ clientId: "cid-123", clientSecret: "csecret-456", failToken: true }) });
  const state = `${randomToken()}.en./`;
  const tokenFailure = await app(
    siteRequest("/auth/callback?code=mock-code-ok&state=" + encodeURIComponent(state), {
      headers: { cookie: `mashu_oauth_state=${state}` },
    }),
    ENV_WITH_SECRET,
    {},
  );
  assert.equal(tokenFailure.status, 303);
  assert.equal(tokenFailure.headers.get("location"), "/?lang=en&auth_error=exchange");
  assert.equal(getSetCookie(tokenFailure).filter((l) => l.startsWith("mashu_session=")).length, 0);

  const appProfileFail = createAuthApp({ fetchImpl: createMockGitHub({ clientId: "cid-123", clientSecret: "csecret-456", failProfile: true }) });
  const state2 = `${randomToken()}.en./`;
  const profileFailure = await appProfileFail(
    siteRequest("/auth/callback?code=mock-code-ok&state=" + encodeURIComponent(state2), {
      headers: { cookie: `mashu_oauth_state=${state2}` },
    }),
    ENV_WITH_SECRET,
    {},
  );
  assert.equal(profileFailure.status, 303);
  assert.equal(profileFailure.headers.get("location"), "/?lang=en&auth_error=profile");

  const appNet = createAuthApp({ fetchImpl: async () => { throw new TypeError("network down"); } });
  const state3 = `${randomToken()}.en./`;
  const networkFailure = await appNet(
    siteRequest("/auth/callback?code=mock-code-ok&state=" + encodeURIComponent(state3), {
      headers: { cookie: `mashu_oauth_state=${state3}` },
    }),
    ENV_WITH_SECRET,
    {},
  );
  assert.equal(networkFailure.status, 303);
  assert.equal(networkFailure.headers.get("location"), "/?lang=en&auth_error=network");
});

test("a wrong client secret never gets a token from the provider", async () => {
  const mock = createMockGitHub({ clientId: "cid-123", clientSecret: "csecret-456" });
  const app = createAuthApp({ fetchImpl: mock });
  const env = { GITHUB_CLIENT_ID: "cid-123", GITHUB_CLIENT_SECRET: "wrong-secret", SESSION_SIGNING_KEY: SECRET };
  const state = `${randomToken()}.en./`;
  const response = await app(
    siteRequest("/auth/callback?code=mock-code-ok&state=" + encodeURIComponent(state), {
      headers: { cookie: `mashu_oauth_state=${state}` },
    }),
    env,
    {},
  );
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/?lang=en&auth_error=exchange");
  assert.equal(mock.issuedTokens.size, 0);
});

test("logout clears the session cookie and whoami then rejects", async () => {
  const mock = createMockGitHub({ clientId: "cid-123", clientSecret: "csecret-456" });
  const app = createAuthApp({ fetchImpl: mock });
  const login = await app(siteRequest("/login"), ENV_WITH_SECRET, {});
  const state = new URL(login.headers.get("location")).searchParams.get("state");
  const callback = await app(
    siteRequest(`/auth/callback?code=mock-code-ok&state=${encodeURIComponent(state)}`, {
      headers: { cookie: `mashu_oauth_state=${state}` },
    }),
    ENV_WITH_SECRET,
    {},
  );
  const sessionCookie = sessionFrom(callback).split(";")[0];
  const logout = await app(siteRequest("/logout", { headers: { cookie: sessionCookie } }), ENV_WITH_SECRET, {});
  assert.equal(logout.status, 303);
  assert.equal(logout.headers.get("location"), "/?lang=en");
  const cleared = getSetCookie(logout).find((l) => l.startsWith("mashu_session="));
  assert.match(cleared, /Max-Age=0/);
  const after = await app(siteRequest("/api/whoami", { headers: { cookie: cleared } }), ENV_WITH_SECRET, {});
  assert.equal(after.status, 401, "the expired cookie no longer authenticates");
});

test("cookie parsing is strict about malformed input", () => {
  const jar = parseCookies("a=1; mashu_session=abc%2B; broken; %zz=1; empty=");
  assert.equal(jar.get("a"), "1");
  assert.equal(jar.get("mashu_session"), "abc+");
  assert.equal(jar.has("broken"), false);
  assert.equal(jar.has("%zz"), true, "percent noise is kept raw rather than thrown");
  assert.equal(jar.get("empty"), "");
  assert.equal(parseCookies(undefined).size, 0);
});

import "./language.test.mjs";
