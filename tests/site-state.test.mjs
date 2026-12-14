import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const languageSource = await readFile(new URL("../design/language.js", import.meta.url), "utf8");
const source = await readFile(new URL("../design/site.js", import.meta.url), "utf8");
class Element {
  children = [];
  textContent = "";
  dataset = {};
  listeners = {};
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  get text() { return this.textContent + this.children.map(child => child.text).join(" "); }
}
async function page({ auth = "out", state = "empty", enabled = true, available = true, error = false } = {}) {
  const selectors = ["#auth", "#auth-alert", "#participation-status", "#frontier-score", "#frontier-caption", "#submissions", "#refresh", ".language"];
  const elements = new Map(selectors.map(selector => [selector, new Element()]));
  const location = new URL(`https://site.test/programs/quic-encode-rv64${error ? "?keep=1&auth_error=denied#submit" : ""}`);
  const fetch = async (path) => {
    if (path === "/api/whoami" && auth === "loading") return new Promise(() => {});
    if (path === "/api/whoami") return auth === "in" ? Response.json({ id: 1, login: "a".repeat(39) })
      : Response.json({}, { status: auth === "out" ? 401 : 503 });
    if (!available) throw new Error("offline");
    if (path.startsWith("/api/programs/")) return Response.json({ enabled, historyAvailable: enabled, frontier: { score: 446 } });
    return Response.json(state === "empty" ? [] : [{ id: "00000000-0000-4000-8000-000000000001", status: state,
      login: "researcher", score: state === "accepted" ? 446 : null, note: "<img src=x onerror=alert(1)>", model: "human", harness: "manual" }]);
  };
  const context = { URL, URLSearchParams, AbortSignal, location, fetch,
    history: { state: null, replaceState: (_state, _title, url) => { location.href = new URL(url, location); } },
    document: { documentElement: { lang: "en", setAttribute() {}, removeAttribute() {} }, createElement: () => new Element(),
      addEventListener() {}, querySelector: selector => elements.get(selector), querySelectorAll: () => [] } };
  context.window = context;
  runInNewContext(languageSource, context);
  runInNewContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  return { elements, location, context };
}

test("should show the pending identity state while authentication is loading", async () => {
  const { elements } = await page({ auth: "loading" });
  assert.equal(elements.get("#auth").text, "Checking…");
});
test("should retain sign-in and the program return URL when signed out", async () => {
  const { elements } = await page();
  assert.equal(elements.get("#auth").text, "Sign in");
  assert.equal(elements.get("#auth").children[0].href, "/login?next=%2Fprograms%2Fquic-encode-rv64%23submit&lang=en");
  assert.match(elements.get("#submissions").text, /No submissions yet/);
});
test("should display an avatar, complete login and logout when signed in", async () => {
  const { elements } = await page({ auth: "in" });
  const auth = elements.get("#auth");
  assert.equal(auth.children[0].src, "https://avatars.githubusercontent.com/u/1?s=56");
  assert.match(auth.text, new RegExp(`@${"a".repeat(39)} Log out`));
  assert.equal(auth.children[2].href, "/logout?next=%2Fprograms%2Fquic-encode-rv64&lang=en");
  assert.match(elements.get("#participation-status").text, /mashu login/);
});
test("should retain visible OAuth errors and retry while removing only auth_error", async () => {
  const { elements, location } = await page({ error: true, auth: "error" });
  assert.match(elements.get("#auth-alert").text, /Sign-in failed/);
  assert.match(elements.get("#auth").text, /Retry/);
  assert.equal(location.search, "?keep=1&lang=en");
  assert.equal(location.hash, "#submit");
});
for (const [state, message] of [["queued", "Waiting for verification"], ["running", "Independent verification is running"],
  ["accepted", "Independent verification passed"], ["rejected", "submit a revised candidate"]]) {
  test(`should show the verdict and next action when a submission is ${state}`, async () => {
    const { elements } = await page({ state });
    const submissions = elements.get("#submissions");
    assert.ok(submissions.text.includes(message));
    assert.ok(submissions.text.includes("<img src=x onerror=alert(1)>"), "notes stay plain text");
    assert.equal(submissions.children[0].children[5].href, "/api/submissions/00000000-0000-4000-8000-000000000001/artifact");
    assert.equal(elements.get("#refresh").disabled, false);
  });
}
test("should explain local verification when direct submission is not open", async () => {
  const { elements } = await page({ enabled: false });
  assert.match(elements.get("#participation-status").text, /not open yet/);
  assert.match(elements.get("#submissions").text, /when direct submissions open/);
});
test("should keep retry available and label stale values when the API fails", async () => {
  const { elements } = await page({ available: false });
  assert.match(elements.get("#submissions").text, /Refresh status/);
  assert.match(elements.get("#frontier-caption").text, /last known value/);
  assert.equal(elements.get("#refresh").disabled, false);
});
