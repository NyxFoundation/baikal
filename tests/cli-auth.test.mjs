import assert from "node:assert/strict";
import { test } from "node:test";
import { chmod, mkdtemp, readFile, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credential, credentialPath, deviceLogin } from "../cli/client.js";

for (const outcome of ["approved", "access_denied", "expired_token", "timeout"]) {
  test(`should handle device ${outcome} without storing the GitHub token`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "mashu-device-"));
    const previous = process.env.MASHU_CONFIG_HOME;
    process.env.MASHU_CONFIG_HOME = directory;
    t.after(async () => {
      if (previous === undefined) delete process.env.MASHU_CONFIG_HOME;
      else process.env.MASHU_CONFIG_HOME = previous;
      await rm(directory, { recursive: true, force: true });
    });
    let clock = 100000;
    const sleeps = [];
    const pending = [{ error: "authorization_pending" }, { error: "slow_down" }];
    t.mock.method(Date, "now", () => clock);
    t.mock.method(globalThis, "setTimeout", (callback, ms) => { sleeps.push(ms); clock += ms; callback(); return 0; });
    t.mock.method(globalThis, "fetch", async (url) => {
      if (url.endsWith("/api/config")) return Response.json({ clientId: "mock-app" });
      if (url.endsWith("/device/code")) return Response.json({ device_code: "test-device", user_code: "MOCK-CODE",
        verification_uri: "https://github.com/login/device", interval: 1, expires_in: 20 });
      if (url.endsWith("/access_token")) return Response.json(pending.shift() ?? (outcome === "approved" ?
        { access_token: "test-github-token" } : { error: outcome === "timeout" ? "authorization_pending" : outcome }));
      if (url.endsWith("/api/auth/exchange")) return Response.json({ credential: `msh_${crypto.randomUUID()}${crypto.randomUUID()}`,
        expires: 1000, login: "test-user", unexpected: "must-not-persist" });
      throw new Error("Unexpected provider request");
    });
    const output = [];
    if (outcome !== "approved") {
      await assert.rejects(deviceLogin("https://mashu.test", (value) => output.push(value)), /device_login/);
      await assert.rejects(stat(credentialPath()), { code: "ENOENT" });
      return;
    }
    assert.equal((await deviceLogin("https://mashu.test", (value) => output.push(value))).login, "test-user");
    assert.deepEqual(sleeps, [1000, 1000, 6000]);
    const stored = await readFile(credentialPath(), "utf8");
    assert.doesNotMatch(stored + output.join(""), /test-github-token|must-not-persist/);
    assert.equal((await stat(credentialPath())).mode & 0o777, 0o600);
    assert.equal((await credential("https://mashu.test")).login, "test-user");
    await chmod(credentialPath(), 0o644);
    await assert.rejects(credential("https://mashu.test"), /unsafe_credential_permissions/);
    await rm(credentialPath());
    await symlink("/dev/null", credentialPath());
    await assert.rejects(credential("https://mashu.test"), /login_required/);
  });
}
