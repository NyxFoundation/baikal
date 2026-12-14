import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const binary = process.env.ORCA_CLI_COMMAND;
const page = process.env.MASHU_BROWSER_PAGE;
export const origin = process.env.MASHU_BROWSER_ORIGIN ?? "http://127.0.0.1:8788";
export const output = process.env.MASHU_BROWSER_EVIDENCE ?? "/tmp/mashu-review-evidence";
assert.ok(binary && page, "Set ORCA_CLI_COMMAND and MASHU_BROWSER_PAGE to an existing Orca browser page");
mkdirSync(output, { recursive: true });
export const call = (...args) => {
  const response = JSON.parse(execFileSync(binary, [...args, "--page", page, "--json"], { encoding: "utf8", maxBuffer: 2 ** 20 }));
  assert.equal(response.ok, true, JSON.stringify(response.error));
  return response.result;
};
export const evaluate = expression => JSON.parse(call("eval", "--expression", `JSON.stringify(${expression})`).result);
export const screenshot = name => copyFileSync(call("screenshot").path, join(output, `${name}.png`));
export const viewport = width => {
  for (let attempt = 0; attempt < 10; attempt++) {
    call("viewport", "--width", String(width), "--height", "1000");
    call("screenshot");
    if (evaluate("innerWidth") === width) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  assert.fail(`Browser viewport did not settle at ${width}`);
};
