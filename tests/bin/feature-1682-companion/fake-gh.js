"use strict";
// Fake `gh` and fake `wip-state.sh` of the #1682 js tests, both driven by one JSON file ($COMPANION_FAKE_STORE) that
// ./world.js writes; every start appends one JSON line to $COMPANION_FAKE_LOG. `fake-gh.js wip …` is the WIP part.
// rules [{kind, tok?, number?, do: "fail"|"garbage"|"hang"|"cut", ms?}]: a matching gh call exits 1, prints no JSON,
// sleeps ms and then logs "gh-finished" (a stopped call never logs it), or exits 1 with its last line cut before the
// last column. wip {default, byNumber, ghCalls, noCount, stopAfter,
// stopReason, rc, hangMs}: stopAfter answers only that many numbers, noCount leaves GH_CALLS out of stderr.
const fs = require("node:fs");

const store = JSON.parse(fs.readFileSync(process.env.COMPANION_FAKE_STORE, "utf8"));
const log = (o) => fs.appendFileSync(process.env.COMPANION_FAKE_LOG, `${JSON.stringify({ ...o, pid: process.pid })}\n`);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const finish = (code, stdout, stderr) => {
  if (stdout) fs.writeSync(1, stdout);
  if (stderr) fs.writeSync(2, stderr);
  process.exit(code);
};

function gh(argv) {
  const { answer } = require("./gh-core");
  const issues = store.issues || {};
  const r = answer(argv, argv.includes("--input") ? fs.readFileSync(0, "utf8") : "", {
    repo: store.repo, primary: store.primary,
    issue: (n) => issues[n] || null,
    search: (tok) => (store.search || {})[tok] || [],
    children: (n) => (store.children || {})[n] || [],
  });
  log({ tool: "gh", kind: r.kind, numbers: r.numbers || [], tok: r.tok });
  const rule = (store.rules || []).find((x) => x.kind === r.kind && (x.tok === undefined || x.tok === r.tok)
    && (x.number === undefined || (r.numbers || []).includes(x.number)));
  if (rule && rule.do === "hang") {
    sleep(rule.ms);
    log({ tool: "gh-finished" });
    finish(1, "", "fake gh: late\n");
  }
  if (rule && rule.do === "garbage") finish(0, "<html>not json</html>\n", "");
  if (rule && rule.do === "cut") finish(1, r.stdout.slice(0, r.stdout.lastIndexOf("\t")), "fake gh: HTTP 502\n");
  if (rule) finish(1, "","fake gh: HTTP 502\n");
  finish(r.code, r.stdout, r.stderr);
}

function wip(argv) {
  const conf = store.wip || {};
  const at = (flag) => { const i = argv.indexOf(flag); return i < 0 ? null : Number(argv[i + 1]); };
  const numbers = argv.slice(1).filter((a, i, all) => /^\d+$/.test(a) && !String(all[i - 1]).startsWith("--")).map(Number);
  log({ tool: "wip", verb: argv[0], need: at("--need"), ghMax: at("--gh-max"), ghTimeout: at("--gh-timeout"), numbers });
  if (argv[0] !== "check-many" || numbers.length === 0 || !(at("--need") > 0)) finish(2, "", "fake wip-state: usage\n");
  if (conf.rc) finish(conf.rc, "", "fake wip-state: preparation failed\nGH_CALLS=2\nSTOP_REASON=gh-failed\n");
  let judged = 0;
  let free = 0;
  for (const n of numbers) {
    if (free >= at("--need") || judged === conf.stopAfter) break;
    const state = (conf.byNumber || {})[n] || conf.default || "none";
    fs.writeSync(1, `${n}\t${state}\n`);
    judged++;
    if (state !== "other") free++;
  }
  if (conf.hangMs) { sleep(conf.hangMs); log({ tool: "wip-finished" }); }
  const count = conf.noCount ? "" : `GH_CALLS=${conf.ghCalls || 3}\n`;
  finish(0, "", `${count}${conf.stopReason ? `STOP_REASON=${conf.stopReason}\n` : ""}`);
}

const argv = process.argv.slice(2);
if (argv[0] === "wip") wip(argv.slice(1)); else gh(argv);
