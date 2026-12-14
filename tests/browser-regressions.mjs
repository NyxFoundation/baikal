import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, evaluate, origin, output, screenshot, viewport } from "./browser-driver.mjs";

const evidence = [];
for (const [name, path] of [["home", "/"], ["program", "/programs/quic-encode-rv64"]]) {
  for (const error of ["provider", "denied", "state", "unknown", ""]) {
    call("goto", "--url", `${origin}${path}?keep=1&auth_error=${error}#submit`);
    viewport(320);
    screenshot(`${name}-auth-error-${error || "empty"}`);
    const result = evaluate(`({url:location.href,text:document.querySelector('[role=alert]')?.innerText,
      height:document.querySelector('[role=alert]')?.getBoundingClientRect().height,
      retry:document.querySelector('[role=alert] a')?.getAttribute('href')})`);
    assert.match(result.text, /ログインに失敗しました|Sign-in failed/);
    assert.ok(result.height > 0);
    assert.ok(result.retry.startsWith("/login?next="));
    assert.ok(!new URL(result.url).searchParams.has("auth_error"));
    assert.equal(new URL(result.url).searchParams.get("keep"), "1");
    assert.equal(new URL(result.url).hash, "#submit");
    evidence.push({ name, error, ...result });
  }
  call("goto", "--url", `${origin}/__test/scenario?auth=max&state=accepted`);
  call("goto", "--url", `${origin}${path}`);
  for (const [width, zoom] of [[320, 1], [768, 1], [1440, 1], [320, 2], [768, 2], [1440, 2]]) {
    viewport(width);
    evaluate(`(document.documentElement.style.zoom='${zoom}')`);
    screenshot(`${name}-max-login-${width}-zoom${zoom}`);
    const result = evaluate(`({width:innerWidth,scroll:document.documentElement.scrollWidth,
      login:document.querySelector('.auth-login')?.innerText,
      controls:[...document.querySelectorAll('#auth img,#auth .auth-login,#auth a')].map(e=>({
        tag:e.tagName,left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right,
        height:e.getBoundingClientRect().height,width:e.getBoundingClientRect().width}))})`);
    assert.equal(result.width, width);
    assert.equal(result.login, `@${"a".repeat(39)}`);
    assert.ok(result.scroll <= width, JSON.stringify(result));
    for (const control of result.controls) {
      assert.ok(control.left >= 0 && control.right <= width, JSON.stringify(control));
      if (control.tag === "A") assert.ok(control.width >= 44 && control.height >= 44);
    }
    evidence.push({ name, width, zoom, ...result });
  }
  evaluate("(document.documentElement.style.zoom='1')");
}
writeFileSync(join(output, "regressions.json"), JSON.stringify(evidence, null, 2));
process.stdout.write(`Browser regressions passed; evidence: ${output}\n`);
