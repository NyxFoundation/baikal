import { Miniflare } from "miniflare";
import { readFile } from "node:fs/promises";
import { createAPI } from "../server/api.js";

export async function database(persist) {
  const mf = new Miniflare({ workers: [{ config: { name: "test", compatibilityDate: "2026-11-10",
    manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: "export default {fetch(){return new Response('test')}}" } } },
    env: { DB: { type: "d1", id: "mashu-test" } } } }], ...(persist ? { resourcePersistencePath: persist } : {}) });
  const DB = await mf.getD1Database("DB");
  const schema = await readFile(new URL("../migrations/0001_submissions.sql", import.meta.url), "utf8");
  const exists = await DB.prepare("SELECT name FROM sqlite_master WHERE name = 'programs'").first();
  if (!exists) await DB.exec(schema.replaceAll("\n", " "));
  return { DB, close: () => mf.dispose() };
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
