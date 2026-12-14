import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createAuthApp, createSession } from "../auth/index.js";
import { database, profile, providerMock } from "./helpers.mjs";

// Test-only HTTP adapter. Production never imports this module or its provider.
export async function localServer({ persist, port = 0 } = {}) {
  const db = await database(persist);
  const env = { DB: db.DB, SUBMISSIONS_ENABLED: "1", GITHUB_CLIENT_ID: "test-client",
    GITHUB_CLIENT_SECRET: crypto.randomUUID(), VERIFIER_KEY: crypto.randomUUID(),
    SESSION_SIGNING_KEY: crypto.randomUUID(), COOKIE_INSECURE: "1" };
  env.ASSETS = { fetch: serveAsset };
  const app = createAuthApp({ fetchImpl: providerMock() });
  let base;
  const server = createServer(async (incoming, outgoing) => {
    try {
      const url = new URL(incoming.url, base);
      const mock = await mockRoute(url, env, incoming.headers.cookie ?? "");
      const body = ["GET", "HEAD"].includes(incoming.method) ? undefined : incoming;
      const request = new Request(url, { method: incoming.method, headers: incoming.headers, body, duplex: "half" });
      const response = mock ?? await app(request, env);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch { outgoing.writeHead(500); outgoing.end("test_server_failed"); }
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return { base, env, DB: db.DB, close: async () => { await new Promise((resolve) => server.close(resolve)); await db.close(); } };
}
async function serveAsset(request) {
  const path = new URL(request.url).pathname;
  const file = path === "/" ? "index.html" : path === "/programs/quic-encode-rv64" ? "programs/quic-encode-rv64.html" : path.slice(1);
  if (!/^[a-zA-Z0-9_./-]+$/.test(file) || file.includes("..")) return new Response(null, { status: 404 });
  const data = await readFile(new URL(`../design/${file}`, import.meta.url)).catch(() => null);
  const type = file.endsWith(".html") ? "text/html" : file.endsWith(".css") ? "text/css" : file.endsWith(".js") ? "text/javascript" : "image/svg+xml";
  return new Response(data, { status: data ? 200 : 404, headers: { "content-type": type } });
}
async function mockRoute(url, env, cookie) {
  if (url.pathname === "/login") return new Response(null, { status: 303, headers: { location: "/__test/login" } });
  if (url.pathname === "/__test/scenario") {
    const auth = ["out", "in", "max", "error", "loading"].includes(url.searchParams.get("auth")) ? url.searchParams.get("auth") : "out";
    const state = ["queued", "running", "accepted", "rejected"].includes(url.searchParams.get("state")) ? url.searchParams.get("state") : "empty";
    return new Response(null, { status: 303, headers: { location: "/programs/quic-encode-rv64",
      "set-cookie": `mashu_test=${auth}:${state}; Path=/; SameSite=Lax` } });
  }
  const scenario = cookie.match(/mashu_test=(out|in|max|error|loading):(queued|running|accepted|rejected|empty)/);
  if (scenario && url.pathname === "/api/whoami") {
    if (scenario[1] === "loading") await new Promise((resolve) => setTimeout(resolve, 15000));
    if (scenario[1] === "max") return Response.json({ ...profile, login: "a".repeat(39) });
    return scenario[1] === "in" ? Response.json(profile) : Response.json({ error: "test_state" }, { status: scenario[1] === "out" ? 401 : 503 });
  }
  if (scenario && url.pathname === "/api/submissions") return Response.json(scenario[2] === "empty" ? [] : [{
    id: "00000000-0000-4000-8000-000000000001", status: scenario[2], login: profile.login,
    score: scenario[2] === "accepted" ? 446 : null, note: "表示テスト用fixture / UI test fixture", model: "human", harness: "ui-test",
    reason: scenario[2] === "rejected" ? "proof_rejected" : null,
  }]);
  if (url.pathname === "/login/device/code") return Response.json({ device_code: "test-device-code",
    user_code: "MOCK-CODE", verification_uri: `${url.origin}/login/device`, interval: 1, expires_in: 30 });
  if (url.pathname === "/login/oauth/access_token") return Response.json({ access_token: "mock-github-access-token" });
  if (url.pathname === "/login/device") return new Response("Mock provider: approved for the local test.");
  if (url.pathname === "/__test/login") {
    const session = await createSession(env, profile, Math.floor(Date.now() / 1000));
    return new Response(null, { status: 303, headers: { location: "/programs/quic-encode-rv64#submit",
      "set-cookie": `mashu_session=${session}; Path=/; HttpOnly; SameSite=Lax` } });
  }
  return null;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await localServer({ port: Number(process.env.PORT ?? 8788), persist: process.env.MASHU_TEST_STATE });
  process.stdout.write(`Local mock provider and API: ${server.base}\n`);
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => { await server.close(); process.exit(); });
}
