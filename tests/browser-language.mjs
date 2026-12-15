import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, evaluate, origin, output, screenshot, viewport } from "./browser-driver.mjs";
import { homeCopy } from "./home-copy.mjs";

const detail = "/programs/quic-encode-rv64";
const evidence = [];
const cookie = value => evaluate(`(document.cookie=${JSON.stringify(value)}, true)`);
function check(path, lang, label) {
  const value = evaluate(`({path:location.pathname,search:location.search,hash:location.hash,lang:document.documentElement.lang,
    saved:localStorage.getItem('mashu-language'),title:document.title,pending:document.documentElement.hasAttribute('data-language-pending'),
    visible:getComputedStyle(document.body).visibility,auth:document.querySelector('#auth').innerText,
    alert:document.querySelector('#auth-alert').innerText,run:document.querySelector('#run h2')?.textContent,
    links:[...document.querySelectorAll('a[href]')].map(a=>a.getAttribute('href'))})`);
  assert.equal(value.path,path,label); assert.equal(value.lang,lang,label); assert.equal(value.saved,lang,label);
  assert.equal(value.title,"Mashu"); assert.equal(value.pending,false); assert.equal(value.visible,"visible");
  if (path === "/") {
    const copies = evaluate(`${JSON.stringify(homeCopy)}.map(([selector])=>{
      const node=document.querySelector(selector); return [node.textContent,node.closest('[lang]').lang];
    })`);
    assert.deepEqual(copies, homeCopy.map(([, ja, en]) => [lang === "ja" ? ja : en, lang]), label);
  }
  const params = new URLSearchParams(value.search);
  assert.equal(params.get("lang"),lang);
  for(const key of ["code","state","error","error_description","auth_error"]) assert.equal(params.has(key),false,label);
  if(path===detail) assert.match(value.run,lang === "en" ? /Run locally/ : /手元で検証/);
  for(const href of value.links.filter(href=>href.startsWith("/") && !href.startsWith("/api/"))) {
    assert.equal(new URL(href,origin).searchParams.get("lang"),lang,href);
  }
  evidence.push({label,...value});
  writeFileSync(join(output,"language.json"),JSON.stringify(evidence,null,2));
}
function logout(path,lang) {
  call("click","--selector","#auth a[href^='/logout?']");
  call("wait","--text","Sign in");
  check(path,lang,"logout");
}
call("goto","--url",origin);
cookie("mashu_test=; Max-Age=0; Path=/");
for(const lang of ["ja","en"]) {
 for(const path of ["/",detail]) {
  evaluate(`(localStorage.setItem('mashu-language','${lang==="en"?"ja":"en"}'),true)`);
  call("goto","--url",`${origin}${path}?lang=${lang}`);
  call("wait","--text","Sign in");check(path,lang,"explicit overrides storage");
  call("reload");check(path,lang,"reload");
  evaluate("(history.replaceState(null,'',location.pathname+location.hash),true)");
  call("reload");check(path,lang,"saved preference");
  cookie("mashu_oauth_result=; Max-Age=0; Path=/");
  call("click","--selector","#auth a");call("wait","--text","@mashu-participant");
  check(path,lang,"OAuth success");logout(path,lang);
  for(const result of ["denied","provider"]) {
   cookie(`mashu_oauth_result=${result}; Path=/`);
   call("click","--selector","#auth a");
   call("wait","--text",lang==="en"?"Sign-in failed":"ログインに失敗しました");
   check(path,lang,result);
   cookie("mashu_oauth_result=; Max-Age=0; Path=/");
   call("click","--selector","#auth-alert a");call("wait","--text","@mashu-participant");
   check(path,lang,"auth retry success");logout(path,lang);
  }
  for(const width of [320,768,1440]) {
   viewport(width);check(path,lang,`layout ${width}`);
   assert(evaluate("document.documentElement.scrollWidth<=innerWidth"));
   screenshot(`${path==="/"?"home":"detail"}-${lang}-${width}`);
  }
 }
 call("goto","--url",`${origin}/?lang=${lang}`);
 call("click","--selector",".card a");check(detail,lang,"home to detail");
 call("click","--selector",".brand");check("/",lang,"detail to home");
 call("click","--selector",".language");check("/",lang==="en"?"ja":"en","switch language on home");
 call("goto","--url",`${origin}${detail}?lang=${lang}`);
 call("click","--selector",".language");check(detail,lang==="en"?"ja":"en","switch language on detail");
 for(const failure of ["network","exchange","profile"]) {
  call("goto","--url",`${origin}${detail}?lang=${lang}`);
  cookie(`mashu_oauth_result=${failure}; Path=/`);
  call("click","--selector","#auth a");
  call("wait","--text",lang==="en"?"Sign-in failed":"ログインに失敗しました");
  check(detail,lang,failure);
 }
 cookie("mashu_oauth_result=; Max-Age=0; Path=/");
 for(const path of ["/program.html",`${detail}.html`,`${detail}/`]) {
  call("goto","--url",`${origin}${path}?lang=${lang}&code=private&state=private#submit`);
  check(detail,lang,"legacy/canonical redirect");
  assert.equal(evaluate("location.hash"),"#submit");
 }
 call("goto","--url",`${origin}/logout?lang=${lang}&next=${encodeURIComponent('//untrusted.invalid/')}`);
 check("/",lang,"malicious next");
}
for(const lang of ["fr","JA","en&lang=ja","en%26next%3Dhttps://untrusted.invalid"]) {
 call("goto","--url",`${origin}${detail}?lang=${lang}`);check(detail,"ja","invalid language");
}
// Retry of an unavailable identity lookup also leaves the language untouched.
call("goto","--url",`${origin}/__test/scenario?auth=error&state=empty`);
call("goto","--url",`${origin}${detail}?lang=en`);
call("wait","--text","Sign-in status unavailable");
cookie("mashu_test=; Max-Age=0; Path=/");call("click","--selector","#auth button");
call("wait","--text","Sign in");check(detail,"en","identity retry");
process.stdout.write(`Language browser checks passed (${evidence.length}); evidence: ${output}\n`);
