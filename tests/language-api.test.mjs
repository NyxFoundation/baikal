import assert from "node:assert/strict";
import { test } from "node:test";
import { localServer } from "./local-server.mjs";

test("should preserve language through real HTTP OAuth, errors, logout and legacy routing", async t => {
  const server = await localServer();
  t.after(server.close);
  const jar = new Map();
  const request = async path => {
    const response = await fetch(new URL(path, server.base), { redirect: "manual", headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
    for (const value of response.headers.getSetCookie()) {
      const [key, ...parts] = value.split(";")[0].split("=");
      if (/Max-Age=0(?:;|$)/.test(value)) jar.delete(key);
      else jar.set(key, parts.join("="));
    }
    return response;
  };
  for (const lang of ["ja", "en"]) {
    for (const next of ["/", "/programs/quic-encode-rv64#submit"]) {
      for (const result of ["success", "denied", "provider", "network", "exchange", "profile"]) {
        jar.set("mashu_oauth_result", result);
        const login = await request(`/login?${new URLSearchParams({ next, lang })}`);
        const provider = await request(login.headers.get("location"));
        const callback = await request(provider.headers.get("location"));
        assert.equal(callback.status, 303);
        const destination = new URL(callback.headers.get("location"), server.base);
        assert.equal(destination.origin, server.base);
        assert.equal(destination.pathname + destination.hash, next);
        assert.equal(destination.searchParams.get("lang"), lang);
        assert.equal(destination.searchParams.get("auth_error"), result === "success" ? null : result);
        assert.equal(jar.has("mashu_oauth_state"), false);
        assert.equal(jar.has("mashu_session"), result === "success");
        assert.equal((await request("/api/whoami")).status, result === "success" ? 200 : 401);
        const page = await request(destination.href);
        assert.equal(page.status, 200);
        assert.match(await page.text(), /<title>Mashu<\/title>/);
        const logout = await request(`/logout?${new URLSearchParams({ next, lang })}`);
        const back = new URL(logout.headers.get("location"), server.base);
        assert.equal(back.pathname + back.hash, next);
        assert.equal(back.searchParams.get("lang"), lang);
        assert.equal(jar.has("mashu_session"), false);
      }
    }
    const legacy = await request(`/program.html?lang=${lang}&code=private`);
    assert.equal(legacy.status, 308);
    assert.equal(legacy.headers.get("location"), `/programs/quic-encode-rv64?lang=${lang}`);
  }
});
