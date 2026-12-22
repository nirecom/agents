"use strict";
// Fake gh / git of tests/bin/feature-3328-qcd-kpi-daily.js (#3328 S9), free of load-time side effects. No case markers.
// gitStub(o) is the in-process git stub (world.js re-exports it as git()). fakeCliDir(dir) fills dir with node-shebang
// `gh` / `git` and, on Windows, gh.exe / git.exe copies of the node binary (Node's shell-less spawn resolves only .exe /
// .com); fakeCliEnv's NODE_OPTIONS preloads this file, which turns those copies into the stubs answering from the JSON
// fixture QCD_FAKE_FIXTURE ({gh: {issues, prs}, git: {ledger, rootAt}}). Every call is appended to QCD_FAKE_LOG.
const fs = require("node:fs");
const path = require("node:path");
const { gh: ghStub } = require("../feature-3228-qcd-kpi/gh-stub");

const ROOT_SHA = "f0000000000000000000000000000000000000aa";
const tsvRow = (p) => `xfail\tlocal\t${p}\tc1\tpinned\tbaseline\t-\t-\t0\t-`;
const tsv = (paths) => ["# test-debt-ledger v1", ...paths.map(tsvRow), ""].join("\n");

// gitStub({ledger: [{sha, at, paths}], headLedger, rootAt, fail}) -> stub(args) -> stdout; .calls keeps each args array.
// rev-list --max-parents=0 -> the root sha; log/show naming the root sha -> rootAt; log of the ledger file ->
// "<sha>\t<ISO>" newest first, from `ledger` when it names origin/main, else from `headLedger` (HEAD's history);
// show <sha>:tests/test-debt-ledger.tsv -> that commit's TSV; fetch -> "".
function gitStub(o = {}) {
  const ledger = o.ledger || [];
  const headLedger = o.headLedger || [];
  const fn = (args) => {
    const a = args.map(String);
    fn.calls.push(a);
    if (o.fail) throw new Error("fatal: git fixture failure");
    const j = a.join(" ");
    if (a.includes("rev-list")) return `${ROOT_SHA}\n`;
    if (a[0] === "fetch") return "";
    const show = a.find((x) => x.endsWith(":tests/test-debt-ledger.tsv"));
    if (a[0] === "show" && show) {
      const c = ledger.concat(headLedger).find((x) => x.sha === show.split(":")[0]);
      if (!c) throw new Error(`fatal: invalid object name ${show}`);
      return tsv(c.paths);
    }
    if (j.includes("tests/test-debt-ledger.tsv")) {
      return (a.includes("origin/main") ? ledger : headLedger).slice().sort((x, y) => Date.parse(y.at) - Date.parse(x.at)).map((c) => `${c.sha}\t${c.at}`).join("\n") + "\n";
    }
    if (j.includes(ROOT_SHA)) return `${o.rootAt}\n`;
    throw new Error(`git fixture: unhandled ${j}`);
  };
  fn.calls = [];
  return fn;
}

function main(name, args) {
  const log = process.env.QCD_FAKE_LOG;
  if (log) fs.appendFileSync(log, `${JSON.stringify({ cmd: name, args })}\n`);
  const fx = JSON.parse(fs.readFileSync(process.env.QCD_FAKE_FIXTURE, "utf8"));
  try {
    const out = name === "gh" ? ghStub(fx.gh || {})(args) : gitStub(fx.git || {})(args);
    fs.writeSync(1, out);
    process.exit(0);
  } catch (e) {
    fs.writeSync(2, `${(e && e.message) || e}\n`);
    process.exit(1);
  }
}

const self = path.basename(process.execPath).replace(/\.exe$/i, "").toLowerCase();
if ((self === "gh" || self === "git") && process.env.QCD_FAKE_FIXTURE) {
  // node took the first argument as its script path and resolved it; give back the bare word.
  const args = process.argv.slice(1);
  if (args.length > 0) args[0] = path.basename(args[0]);
  main(self, args);
}

const fwd = (p) => p.replace(/\\/g, "/");

function fakeCliDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ["gh", "git"]) {
    fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env node\nrequire(${JSON.stringify(fwd(__filename))}).main(${JSON.stringify(name)}, process.argv.slice(2));\n`, { mode: 0o755 });
    if (process.platform === "win32") {
      const exe = path.join(dir, `${name}.exe`);
      try { fs.linkSync(process.execPath, exe); } catch (_e) { fs.copyFileSync(process.execPath, exe); }
    }
  }
  return dir;
}

// fakeCliEnv(dir, fixture, log, base) -> a copy of base with the fakes first on PATH (every spelling of PATH replaced) and armed.
function fakeCliEnv(dir, fixture, log, base = process.env) {
  const pathKey = Object.keys(base).find((k) => k.toUpperCase() === "PATH") || "PATH";
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => k.toUpperCase() !== "PATH"));
  return Object.assign(env, { PATH: `${dir}${path.delimiter}${base[pathKey] || ""}`, NODE_OPTIONS: `--require "${fwd(__filename)}"`,
    QCD_FAKE_FIXTURE: fixture, QCD_FAKE_LOG: log });
}

module.exports = { gitStub, tsv, main, fakeCliDir, fakeCliEnv };
