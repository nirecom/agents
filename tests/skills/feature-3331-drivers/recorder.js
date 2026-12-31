"use strict";
// Shared by the driver tests whose stubs record their calls and whose printed commands really run (#3331).
// The stubs stay with each group: they record and answer differently. No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// makeRecorder(W, {dir, root, scripts, ghWrite}): dir holds the stubs' calls.jsonl, root is the tree the driver runs
// from, scripts is {name: {writes(args) -> bool}} and ghWrite matches a space-joined gh argv that writes.
function makeRecorder(W, { dir, root, scripts, ghWrite }) {
  const logFile = path.join(dir, "calls.jsonl");
  const log = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const reset = () => { fs.rmSync(logFile, { force: true }); W.gh.resetCalls(); };
  let count = 0;

  // drive(call): call() is one driver call. It may only read: r.did holds its stub calls, none of them a write.
  function drive(call) {
    reset();
    count += 1;
    const r = call();
    r.did = log();
    for (const c of r.did) assert.ok(!scripts[c.name].writes(c.args), `the driver itself ran ${c.name} ${c.args.join(" ")}\n${r.show}`);
    for (const c of W.gh.calls()) assert.ok(!ghWrite.test(c.args.join(" ")), `the driver itself ran gh ${c.args.join(" ")}`);
    return r;
  }
  // play(r, o): runs the printed commands as the skill would: RUN stops at a failure, RUN_CONTINUE goes on.
  // -> {did, gh, out}: the stub calls, the gh argvs and the whole stdout.
  function play(r, o = {}) {
    W.argvOf(r.runs, root);
    reset();
    let out = "";
    for (const c of r.cmds) {
      count += 1;
      const p = W.runPrinted(c.command, Object.assign({ root }, o));
      out += p.out;
      if (p.code !== 0 && c.kind === "RUN") break;
    }
    return { did: log(), gh: W.gh.calls().map((c) => c.args), out };
  }
  // input(value) -> a file (its path has a space, and backslashes on Windows) holding value, an object as JSON.
  let seq = 0;
  function input(value) {
    const file = path.join(dir, `input ${++seq}.txt`);
    fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
    return file;
  }
  // calls(): the driver calls and printed commands run since zero().
  return { drive, play, input, calls: () => count, zero: () => { count = 0; } };
}

module.exports = { makeRecorder };
