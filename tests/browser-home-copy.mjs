import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, evaluate, origin, output, screenshot, viewport } from "./browser-driver.mjs";
import { homeCopy } from "./home-copy.mjs";

const evidence = [];
const content = homeCopy.map(([selector]) => selector);
function checkCopy(lang) {
  assert.equal(evaluate("document.title"), "Mashu");
  const copies = evaluate(`${JSON.stringify(content)}.map(selector=>{
    const node=document.querySelector(selector); return [node.textContent,node.closest('[lang]').lang];
  })`);
  assert.deepEqual(copies, homeCopy.map(([, ja, en]) => [lang === "ja" ? ja : en, lang]));
  assert.equal(evaluate("document.querySelectorAll('article').length"), 1);
  assert.equal(evaluate("document.querySelector('.score').textContent"), "446");
  assert.equal(evaluate("document.querySelectorAll('h1').length"), 1);
}
function checkLayout(lang, width, zoom) {
  const result = evaluate(`({width:innerWidth, scroll:document.documentElement.scrollWidth,
    items:${JSON.stringify(content)}.map(selector=>{
      const node=document.querySelector(selector), rect=node.getBoundingClientRect(), style=getComputedStyle(node);
      return {selector,left:rect.left,right:rect.right,height:rect.height,overflow:style.overflow,
        clipped:node.scrollHeight>node.clientHeight+1 && style.overflow==='hidden'};
    }),ctas:[...document.querySelectorAll('.hero-bottom a')].map(a=>({
      height:a.getBoundingClientRect().height,width:a.getBoundingClientRect().width}))})`);
  assert.ok(result.scroll <= width, JSON.stringify(result));
  for (const item of result.items) {
    assert.ok(item.left >= 0 && item.right <= width + 1 && item.height > 0 && !item.clipped, JSON.stringify(item));
  }
  for (const link of result.ctas) assert.ok(link.width >= 44 && link.height >= 44);
  evidence.push({lang, width, zoom, ...result});
}
for (const lang of ["ja", "en"]) {
  call("goto", "--url", `${origin}/?lang=${lang}`);
  call("wait", "--selector", "html.has-field");
  call("set", "media", "--reduced-motion", "reduce");
  checkCopy(lang);
  for (const width of [320, 768, 1440]) {
    viewport(width);
    for (const zoom of [1, 2]) {
      evaluate(`(document.documentElement.style.zoom='${zoom}',window.scrollTo(0,0),true)`);
      checkLayout(lang, width, zoom);
      screenshot(`home-${lang}-${width}-zoom${zoom}`);
    }
    evaluate("(document.documentElement.style.zoom='1',true)");
  }
  viewport(1440);
  for (const [section, hash] of [["programs", "#programs"], ["quickstart", "#quickstart"]]) {
    call("focus", "--selector", `.hero-bottom a[href='${hash}']`);
    call("keypress", "--key", "Enter");
    assert.equal(evaluate("location.hash"), hash);
    assert.equal(evaluate("document.activeElement.id"), section);
    assert.equal(evaluate("new URL(location.href).searchParams.get('lang')"), lang);
  }
  for (const selector of ["#programs", "#frontier", "#quickstart"]) {
    evaluate(`(document.querySelector('${selector}').scrollIntoView(),true)`);
    screenshot(`${selector.slice(1)}-${lang}`);
  }
  call("click", "--selector", ".language");
  checkCopy(lang === "en" ? "ja" : "en");
  call("click", "--selector", ".language");
  checkCopy(lang);
  call("reload");
  checkCopy(lang);
}
call("set", "media", "--reduced-motion", "no-preference");
writeFileSync(join(output, "home-copy.json"), JSON.stringify(evidence, null, 2));
process.stdout.write(`Bilingual copy, CTA and wrapping checks passed (${evidence.length} layouts); evidence: ${output}\n`);
