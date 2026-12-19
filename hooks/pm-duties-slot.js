#!/usr/bin/env node
"use strict";
// Claude Code SessionStart / UserPromptSubmit hook, registered N times as `pm-duties-slot.js <k>` (#3056 p3 S1-4):
// slot k prints part k of the PM duties in the same event whose body hook prints part 0, so the whole duties reach
// one turn within the per-output byte limit. Gate: pm-duties-slot/gate.js; output and mark: pm-duties-slot/emit.js.
// Fail-open: any error, a bad stdin or a bad k prints nothing and exits 0.

function main() {
  const arg = process.argv[2];
  if (!/^[1-9]\d{0,2}$/.test(String(arg || ""))) return;
  const k = Number(arg);
  const r = require("./lib/read-stdin").readHookInput();
  if (r.kind !== "ok") return;
  const gate = require("./pm-duties-slot/gate").gateOf(r.input, k);
  if (!gate) return;
  const out = require("./pm-duties-slot/emit").emit(r.input, k, gate);
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
}

try {
  main();
} catch (_e) { /* fail-open: print nothing */ }
