import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fail, readJSON } from "../shared/contract.js";

export function apiOrigin(value) {
  let url;
  try { url = new URL(value); } catch { fail("invalid_api_url"); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) fail("invalid_api_url");
  return url.origin;
}
export const credentialPath = () => join(process.env.MASHU_CONFIG_HOME ?? join(homedir(), ".config", "mashu"), "credential.json");
export async function saveCredential(value) {
  const path = credentialPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  if (!(await lstat(dirname(path))).isDirectory()) fail("unsafe_credential_directory");
  await chmod(dirname(path), 0o700);
  const temp = `${path}.${crypto.randomUUID()}`;
  const file = await open(temp, "wx", 0o600);
  try { await file.writeFile(JSON.stringify(value)); } finally { await file.close(); }
  await rename(temp, path);
}
export async function credential(api, { forLogout = false } = {}) {
  let file;
  try { file = await open(credentialPath(), constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (error) {
    if (forLogout && error.code === "ENOENT") return null;
    fail("login_required_run_mashu_login", 401);
  }
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o077) || stat.size > 4096) fail("unsafe_credential_permissions");
    const value = JSON.parse(await file.readFile("utf8"));
    if (value.api !== api || (!forLogout && value.expires <= Date.now() / 1000) || !/^msh_[a-f0-9-]{72}$/.test(value.credential)) fail("login_required_run_mashu_login", 401);
    return value;
  } finally { await file.close(); }
}
export async function apiRequest(api, path, options = {}, authenticated = false) {
  const user = authenticated ? await credential(api) : null;
  const response = await fetch(`${api}${path}`, { ...options, redirect: "error",
    signal: AbortSignal.timeout(20000), headers: { "content-type": "application/json",
      ...(user ? { authorization: `Bearer ${user.credential}` } : {}), ...options.headers } });
  const body = await readJSON(response, 1024 * 1024);
  if (!response.ok) fail(typeof body.error === "string" && /^[a-z_]+$/.test(body.error) ? body.error : "request_failed", response.status);
  return body;
}
export async function logout(api) {
  const user = await credential(api, { forLogout: true });
  if (!user) return { revoked: true };
  const response = await apiRequest(api, "/api/auth/revoke", { method: "POST", body: "{}",
    headers: { authorization: `Bearer ${user.credential}` } });
  if (response.revoked !== true) fail("invalid_auth_response");
  await unlink(credentialPath());
  return { revoked: true };
}
export async function deviceLogin(api, write = (text) => process.stderr.write(text)) {
  const { clientId } = await apiRequest(api, "/api/config");
  if (typeof clientId !== "string" || !/^[a-zA-Z0-9._-]{1,128}$/.test(clientId)) fail("auth_not_configured", 503);
  const origin = deviceOrigin(api);
  const device = await provider(`${origin}/login/device/code`, { client_id: clientId });
  validateDevice(device, origin);
  write(`Open ${device.verification_uri}\nEnter code: ${device.user_code}\nWaiting for GitHub approval…\n`);
  const token = await pollDevice(origin, clientId, device);
  const result = await apiRequest(api, "/api/auth/exchange", { method: "POST", body: JSON.stringify({ githubToken: token }) });
  if (!/^msh_[a-f0-9-]{72}$/.test(result.credential) || !Number.isSafeInteger(result.expires) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(result.login)) fail("invalid_auth_response");
  await saveCredential({ credential: result.credential, expires: result.expires, login: result.login, api });
  return { login: result.login, expires: result.expires };
}
function deviceOrigin(api) {
  const mock = process.env.MASHU_TEST_GITHUB_ORIGIN;
  if (!mock) return "https://github.com";
  if (!["localhost", "127.0.0.1"].includes(new URL(api).hostname) ||
    !["localhost", "127.0.0.1"].includes(new URL(mock).hostname)) fail("mock_provider_requires_loopback");
  return apiOrigin(mock);
}
async function provider(url, params) {
  const response = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  if (!response.ok) fail("github_unreachable", 502);
  return readJSON(response, 4096);
}
export function validateDevice(value, origin) {
  if (!value || typeof value.device_code !== "string" || !value.device_code.length || value.device_code.length > 256 ||
    !/^[A-Z0-9-]{6,16}$/.test(value.user_code) || value.verification_uri !== `${origin}/login/device` ||
    !Number.isInteger(value.interval) || value.interval < 1 || value.interval > 60 ||
    !Number.isInteger(value.expires_in) || value.expires_in < 1 || value.expires_in > 900) fail("invalid_device_response");
}
async function pollDevice(origin, clientId, device) {
  const deadline = Date.now() + device.expires_in * 1000;
  let interval = device.interval;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, interval * 1000));
    const value = await provider(`${origin}/login/oauth/access_token`, { client_id: clientId,
      device_code: device.device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" });
    if (typeof value.access_token === "string" && /^[\w-]{10,256}$/.test(value.access_token)) return value.access_token;
    if (value.error === "slow_down") { interval += 5; continue; }
    if (value.error !== "authorization_pending") fail("device_login_denied_or_expired", 401);
  }
  fail("device_login_expired", 401);
}
