import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, evaluate, origin, output, screenshot, viewport } from "./browser-driver.mjs";

const evidence = [];
const detail = "/programs/quic-encode-rv64";
function recordLayout(label) {
  const result = evaluate(`({width:innerWidth, scroll:document.documentElement.scrollWidth,
    auth:document.querySelector('#auth').innerText, submissions:document.querySelector('#submissions')?.innerText})`);
  assert.ok(result.scroll <= result.width, JSON.stringify(result));
  screenshot(label);
  evidence.push({ label, ...result });
  writeFileSync(join(output, "participation.json"), JSON.stringify(evidence, null, 2));
  return result;
}
for (const [auth, state] of [["out", "queued"], ["in", "running"], ["in", "accepted"], ["error", "rejected"]]) {
  evaluate("(localStorage.clear(), true)");
  call("goto", "--url", `${origin}/__test/scenario?auth=${auth}&state=${state}`);
  call("wait", "--text", state);
  for (const width of [320, 768, 1440]) {
    viewport(width);
    evaluate("document.querySelector('#submissions').scrollIntoView({block:'center'})");
    const result = recordLayout(`${state}-${width}`);
    assert.ok(result.submissions.includes(state));
  }
  viewport(320);
  evaluate("(document.documentElement.style.zoom='2')");
  recordLayout(`${state}-320-zoom2`);
  evaluate("(document.documentElement.style.zoom='1')");
}
evaluate("(localStorage.clear(), true)");
  call("goto", "--url", `${origin}/__test/scenario?auth=loading&state=empty`);
assert.match(evaluate("document.querySelector('#auth').innerText"), /確認中/);
screenshot("auth-loading");
evaluate("(localStorage.clear(), true)");
  call("goto", "--url", `${origin}/__test/scenario?auth=out&state=empty`);
assert.match(evaluate("document.querySelector('#submissions').innerText"), /提出はまだありません/);

// Inject only local test responses to exercise unavailable and not-open UI.
evaluate(`(window.fetch=async path => path.includes('/api/programs/')
  ? Response.json({enabled:false,historyAvailable:false,frontier:{score:446}})
  : Response.json({}, {status:401}), true)`);
call("click", "--selector", "#refresh");
assert.match(evaluate("document.querySelector('#participation-status').innerText"), /準備中/);
screenshot("submissions-not-open");
evaluate("(window.fetch=async () => {throw new Error('test offline')}, true)");
call("click", "--selector", "#refresh");
assert.match(evaluate("document.querySelector('#submissions').innerText"), /状態を取得できません/);
screenshot("submissions-unavailable");

call("goto", "--url", `${origin}${detail}?lang=ja`);
evaluate("(document.cookie='mashu_test=; Max-Age=0; Path=/', true)");
call("reload");
call("click", "--selector", "#auth a");
assert.match(evaluate("document.querySelector('#auth').innerText"), /@mashu-participant/);
call("click", "--selector", "#auth a[href^='/logout?']");
assert.equal(evaluate("document.querySelector('#auth').innerText"), "Sign in");
call("goto", "--url", `${origin}${detail}?lang=ja`);
for (const target of ["run-commands", "submit-commands"]) {
  call("click", "--selector", `[data-copy='${target}']`);
  assert.match(evaluate("document.querySelector('#notice').textContent"), /コピーしました|コピーできません/);
}
call("click", "--selector", ".language");
assert.equal(evaluate("document.documentElement.lang"), "en");
assert.match(evaluate("document.querySelector('#submit').innerText"), /Submit directly/);
call("click", "--selector", "#refresh");
assert.match(evaluate("document.querySelector('#submissions').innerText"), /No submissions yet/);

for (const path of ["/", detail]) {
  call("goto", "--url", `${origin}${path}`);
  viewport(768);
  const keyboard = [];
  const count = evaluate("document.querySelectorAll('a, button, summary, [tabindex=\"0\"]').length");
  for (let index = 0; index <= count; index++) {
    call("keypress", "--key", "Tab");
    const focused = evaluate(`({tag:document.activeElement.tagName,text:document.activeElement.innerText?.slice(0,60),
      visible:document.activeElement.matches(':focus-visible'), outline:getComputedStyle(document.activeElement).outlineWidth})`);
    if (focused.tag === "BODY") break;
    assert.ok(focused.visible && focused.outline !== "0px", JSON.stringify(focused));
    keyboard.push(focused);
  }
  evidence.push({ path, keyboard });
  call("focus", "--selector", ".site-menu summary");
  call("keypress", "--key", "Enter");
  assert.equal(evaluate("document.querySelector('.site-menu').open"), true);
  call("keypress", "--key", "Escape");
  assert.equal(evaluate("document.querySelector('.site-menu').open"), false);
  assert.equal(evaluate("document.activeElement.tagName"), "SUMMARY");
}
call("goto", "--url", `${origin}/`);
call("set", "media", "--reduced-motion", "reduce");
assert.equal(evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
const still = evaluate("document.querySelector('canvas').toDataURL()");
screenshot("home-reduced-motion");
assert.ok(evaluate("document.querySelector('canvas').toDataURL()") === still, "Reduced motion must remain still");
call("set", "media", "--reduced-motion", "no-preference");
assert.equal(evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"), false);
const moving = evaluate("document.querySelector('canvas').toDataURL()");
screenshot("home-motion");
assert.ok(evaluate("document.querySelector('canvas').toDataURL()") !== moving, "Visible motion must resume");
writeFileSync(join(output, "participation.json"), JSON.stringify(evidence, null, 2));
process.stdout.write(`Participation, keyboard and motion checks passed; evidence: ${output}\n`);
