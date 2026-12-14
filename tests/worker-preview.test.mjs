import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const fixture = await mkdtemp(join(tmpdir(), "mashu-preview-"));
let server;
let base;

async function preparePreview() {
  for (const file of ["package.json", "cloudflare.config.ts", "vite.config.ts"]) {
    await cp(join(root, file), join(fixture, file));
  }
  await cp(join(root, ".cloudflare/output"), join(fixture, ".cloudflare/output"), { recursive: true });
  await symlink(join(root, "node_modules"), join(fixture, "node_modules"), "junction");
  // Only generated assets are available: no source design/, .env or .dev.vars.
  return spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"),
    "preview", "--host", "127.0.0.1", "--port", "0", "--strictPort"], {
    cwd: fixture,
    env: { PATH: process.env.PATH, CF_SEND_TELEMETRY: "false", DO_NOT_TRACK: "1", CI: "true" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function waitForAddress(child) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Preview startup timed out: ${output}`)), 20_000);
    const collect = (data) => {
      output = stripVTControlCharacters(output + data).slice(-8000);
      const address = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (!address) return;
      clearTimeout(timer);
      resolve(address);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Preview exited (${code}): ${output}`));
    });
  });
}

before(async () => {
  server = await preparePreview();
  base = await waitForAddress(server);
});

after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill("SIGTERM");
    const timer = setTimeout(() => server.kill("SIGKILL"), 5000);
    await stopped;
    clearTimeout(timer);
  }
  await rm(fixture, { recursive: true, force: true });
});

const request = (path, options = {}) => fetch(new URL(path, base), {
  redirect: "manual", signal: AbortSignal.timeout(5000), ...options,
});

test("should serve real HTML, CSS, JavaScript and SVG from generated assets", async () => {
  for (const [route, file, contentType] of [
    ["/", "index.html", "text/html"],
    ["/programs/quic-encode-rv64", "programs/quic-encode-rv64.html", "text/html"],
    ["/site.css", "site.css", "text/css"],
    ["/site.js", "site.js", "javascript"],
    ["/language.js", "language.js", "javascript"],
    ["/landing.css", "landing.css", "text/css"],
    ["/landing.js", "landing.js", "javascript"],
    ["/tokens.css", "tokens.css", "text/css"],
    ["/assets/mashu-mark.svg", "assets/mashu-mark.svg", "image/svg+xml"],
  ]) {
    const response = await request(route);
    assert.equal(response.status, 200, route);
    assert.ok(response.headers.get("content-type").includes(contentType), route);
    assert.equal(await response.text(), await readFile(join(root, "design", file), "utf8"), route);
    if (contentType !== "text/html") continue;
    const policy = response.headers.get("content-security-policy");
    for (const directive of ["default-src 'self'", "style-src 'self' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"]) {
      assert.ok(policy.includes(directive), directive);
    }
    assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
  }
});

test("should preserve HTML canonical redirects and return 404 for unknown routes", async () => {
  for (const [route, location] of [["/index.html", "/?lang=en"]]) {
    const response = await request(route);
    assert.equal(response.status, 307, route);
    assert.equal(response.headers.get("location"), location, route);
  }
  const legacy = await request("/program.html");
  assert.equal(legacy.status, 308);
  assert.equal(legacy.headers.get("location"), "/programs/quic-encode-rv64?lang=ja");
  const missing = await request("/missing-page");
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), "");
});

test("should route login and callback to the Worker when OAuth is unconfigured", async () => {
  for (const route of ["/login", "/auth/callback?code=test&state=test"]) {
    const response = await request(route);
    assert.equal(response.status, 303, route);
    assert.equal(response.headers.get("location"), "/?lang=en&auth_error=unavailable");
    assert.equal(response.headers.get("cache-control"), "no-store");
    if (route.startsWith("/login")) assert.equal(response.headers.get("set-cookie"), null);
  }
});

test("should reject unauthenticated sessions and expire the cookie on logout", async () => {
  for (const cookie of ["", "mashu_session=tampered"]) {
    const response = await request("/api/whoami", { headers: { cookie } });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, "unauthenticated");
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  const logout = await request("/logout");
  assert.equal(logout.status, 303);
  assert.equal(logout.headers.get("location"), "/?lang=en");
  assert.match(logout.headers.get("set-cookie"), /mashu_session=;.*HttpOnly;.*Max-Age=0/);
});

test("should keep both languages and fixed titles through generated Worker redirects", async () => {
  for (const lang of ["ja", "en"]) {
    for (const path of ["/", "/programs/quic-encode-rv64"]) {
      const page = await request(`${path}?lang=${lang}`);
      assert.deepEqual((await page.text()).match(/<title>.*?<\/title>/g), ["<title>Mashu</title>"]);
      const login = await request(`/login?${new URLSearchParams({ next: path, lang })}`);
      assert.equal(login.headers.get("location"), `${path}?lang=${lang}&auth_error=unavailable`);
      const logout = await request(`/logout?${new URLSearchParams({ next: path, lang })}`);
      assert.equal(logout.headers.get("location"), `${path}?lang=${lang}`);
    }
    for (const path of ["/index", "/index/", "/index.html"]) {
      const response = await request(`${path}?lang=${lang}&state=private`);
      assert.equal(response.headers.get("location"), `/?lang=${lang}`);
    }
    for (const path of ["/program.html", "/programs/quic-encode-rv64.html", "/programs/quic-encode-rv64/"]) {
      const response = await request(`${path}?lang=${lang}&code=private&next=//untrusted.invalid`);
      assert.equal(response.headers.get("location"), `/programs/quic-encode-rv64?lang=${lang}`);
    }
  }
});
