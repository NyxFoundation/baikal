import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthApp } from "../index.js";
import { createMockGitHub } from "./mock-github.mjs";

const detail = "/programs/quic-encode-rv64";
const env = { GITHUB_CLIENT_ID: "cid-123", GITHUB_CLIENT_SECRET: "csecret-456", SESSION_SIGNING_KEY: "test-only-language-key" };
const request = (path, cookie = "") => new Request(`https://site.test${path}`, { headers: { cookie } });
const target = (path, lang, error) => {
  const url = new URL(path, "https://site.test");
  url.searchParams.set("lang", lang);
  if (error) url.searchParams.set("auth_error", error);
  return url.pathname + url.search + url.hash;
};
async function start(app, next, lang) {
  const response = await app(request(`/login?${new URLSearchParams({ next, lang })}`), env);
  const state = new URL(response.headers.get("location")).searchParams.get("state");
  const cookie = response.headers.getSetCookie()[0].split(";")[0];
  return { state, cookie };
}
for (const lang of ["ja", "en"]) {
  for (const path of ["/", `${detail}#submit`]) {
    test(`should retain ${lang} and the originating ${path} through OAuth success and logout`, async () => {
      const app = createAuthApp({ fetchImpl: createMockGitHub({ clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET }) });
      const { state, cookie } = await start(app, path, lang);
      const response = await app(request(`/auth/callback?${new URLSearchParams({ code: "mock-code-ok", state, lang: lang === "ja" ? "en" : "ja" })}`, cookie), env);
      assert.equal(response.status, 303);
      assert.equal(response.headers.get("location"), target(path, lang));
      assert.ok(response.headers.getSetCookie().some(value => value.startsWith("mashu_session=")));
      const logout = await app(request(`/logout?${new URLSearchParams({ next: path, lang })}`), env);
      assert.equal(logout.headers.get("location"), target(path, lang));
      assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
    });
    for (const error of ["access_denied", "server_error"]) {
      test(`should return ${lang} to ${path} with a visible error when OAuth reports ${error}`, async () => {
        const app = createAuthApp();
        const { state, cookie } = await start(app, path, lang);
        const response = await app(request(`/auth/callback?${new URLSearchParams({ state, error, error_description: "private-provider-detail", code: "private-code", next: "//untrusted.invalid", lang: "invalid" })}`, cookie), env);
        assert.equal(response.headers.get("location"), target(path, lang, error === "access_denied" ? "denied" : "provider"));
        assert.equal(response.headers.getSetCookie().filter(value => value.startsWith("mashu_session=")).length, 0);
      });
    }
  }
  for (const [failure, expected] of [["failToken", "exchange"], ["failProfile", "profile"], ["network", "network"]]) {
    test(`should retain ${lang} and offer retry when the provider has a ${failure} failure`, async () => {
      const fetchImpl = failure === "network" ? async () => { throw new Error("offline"); }
        : createMockGitHub({ clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET, [failure]: true });
      const app = createAuthApp({ fetchImpl });
      const { state, cookie } = await start(app, `${detail}#submit`, lang);
      const response = await app(request(`/auth/callback?${new URLSearchParams({ code: "mock-code-ok", state })}`, cookie), env);
      assert.equal(response.headers.get("location"), target(`${detail}#submit`, lang, expected));
    });
  }
  test(`should keep ${lang} on missing configuration, invalid callback state and legacy redirects`, async () => {
    const app = createAuthApp({ fetchImpl: () => { assert.fail("invalid state must not reach GitHub"); } });
    const { state, cookie } = await start(app, detail, lang);
    for (const query of [{ code: "x", state: `${state}tampered` }, { code: "x" }]) {
      const response = await app(request(`/auth/callback?${new URLSearchParams(query)}`, cookie), env);
      assert.equal(response.headers.get("location"), target(detail, lang, "state"));
    }
    const missing = await app(request(`/login?${new URLSearchParams({ next: detail, lang })}`), {});
    assert.equal(missing.headers.get("location"), target(detail, lang, "unavailable"));
    for (const path of ["/program.html", `${detail}.html`, `${detail}/`]) {
      const response = await app(request(`${path}?lang=${lang}&code=private&next=https://untrusted.invalid`), {});
      assert.equal(response.headers.get("location"), target(detail, lang));
    }
    for (const path of ["/index.html", "/index", "/index/"]) {
      assert.equal((await app(request(`${path}?lang=${lang}&state=private`), {})).headers.get("location"), target("/", lang));
    }
  });
}
test("should reject arbitrary destinations and ambiguous or unknown language values", async () => {
  const app = createAuthApp();
  for (const next of ["//untrusted.invalid", "https://untrusted.invalid/", "/\\untrusted.invalid", "/?next=//untrusted.invalid", `${detail}?code=private`, `${detail}#arbitrary`, "/logout", "/%2f%2funtrusted.invalid"]) {
    const response = await app(request(`/logout?${new URLSearchParams({ next, lang: "en" })}`), {});
    assert.equal(response.headers.get("location"), "/?lang=en");
  }
  for (const lang of ["", "JA", "fr", "en%26next=https://untrusted.invalid", "en&lang=ja"]) {
    const response = await app(request(`/logout?next=${detail}&lang=${lang}`), {});
    assert.equal(response.headers.get("location"), `${detail}?lang=ja`);
  }
  assert.equal((await app(request("/logout"), {})).headers.get("location"), "/?lang=en");
  assert.equal((await app(request("/program.html"), {})).headers.get("location"), `${detail}?lang=ja`);
  const callback = await app(request("/auth/callback?error=access_denied&lang=ja&next=//untrusted.invalid"), env);
  assert.equal(callback.headers.get("location"), "/?lang=en&auth_error=state");
});

test("should reject malformed callback contexts before contacting the provider", async () => {
  const app = createAuthApp({ fetchImpl: () => { assert.fail("invalid state must not exchange a code"); } });
  for (const state of [`${"a".repeat(43)}.en.//untrusted.invalid`, `${"a".repeat(43)}.ja.${detail}?lang=en`, `${"a".repeat(43)}.fr./`, "short.en./"]) {
    const response = await app(request(`/auth/callback?${new URLSearchParams({ state, code: "private" })}`, `mashu_oauth_state=${state}`), env);
    assert.equal(response.headers.get("location"), "/?lang=en&auth_error=state");
  }
  for (const lang of ["ja", "en"]) {
    const { state, cookie } = await start(app, detail, lang);
    const missingCode = await app(request(`/auth/callback?${new URLSearchParams({ state })}`, cookie), env);
    assert.equal(missingCode.headers.get("location"), target(detail, lang, "request"));
    const duplicate = await app(request(`/auth/callback?${new URLSearchParams({ state, code: "private" })}&state=another`, cookie), env);
    assert.equal(duplicate.headers.get("location"), target(detail, lang, "state"));
  }
});
