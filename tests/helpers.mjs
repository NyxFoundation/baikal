import { Miniflare } from "miniflare";
import { readFile, readdir } from "node:fs/promises";
import { createAPI } from "../server/api.js";

export async function database(persist, through) {
  const mf = new Miniflare({ workers: [{ config: { name: "test", compatibilityDate: "2026-11-10",
    manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: "export default {fetch(){return new Response('test')}}" } } },
    env: { DB: { type: "d1", id: "mashu-test" } } } }], ...(persist ? { resourcePersistencePath: persist } : {}) });
  const DB = await mf.getD1Database("DB");
  await migrate(DB, through);
  return { DB, close: () => mf.dispose() };
}
export async function migrate(db, through) {
  await db.exec("CREATE TABLE IF NOT EXISTS test_migrations (name TEXT PRIMARY KEY)");
  for (const name of (await readdir(new URL("../migrations/", import.meta.url))).filter((name) => name.endsWith(".sql")).sort()) {
    if (through && name > through) break;
    if (await db.prepare("SELECT name FROM test_migrations WHERE name = ?").bind(name).first()) continue;
    await db.exec((await readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8")).replaceAll("\n", " "));
    await db.prepare("INSERT INTO test_migrations VALUES (?)").bind(name).run();
  }
}
export const profile = { id: 90210, login: "mashu-participant", avatar_url: "https://avatars.githubusercontent.com/u/90210", html_url: "https://github.com/mashu-participant" };
export function providerMock() {
  return async (url, options) => {
    if (url === "https://api.github.com/applications/test-client/token" && options.method === "POST" &&
      JSON.parse(options.body).access_token === "mock-github-access-token") return Response.json({ user: profile, scopes: [] });
    return Response.json({ error: "invalid_token" }, { status: 401 });
  };
}
export async function fixture() {
  const db = await database();
  const env = { DB: db.DB, SUBMISSIONS_ENABLED: "1", GITHUB_CLIENT_ID: "test-client",
    GITHUB_CLIENT_SECRET: crypto.randomUUID(), VERIFIER_KEY: crypto.randomUUID() };
  const api = createAPI({ fetchImpl: providerMock() });
  const request = (path, body, token, headers = {}) => api(new Request(`https://site.test${path}`, {
    method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env);
  const login = await request("/api/auth/exchange", { githubToken: "mock-github-access-token" });
  const { credential } = await login.json();
  return { ...db, env, request, credential };
}
