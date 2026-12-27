"use strict";
// The sandbox of the #1682 extraction tests (feature-1682-companion-limits.js, -batch.js): a copy of the extraction, a
// fake gh first on PATH and a fake wip-state.sh beside the copy (./fake-gh.js). No case markers.
// world.run(store, opts) -> {status, stdout, stderr, rows, unreadable, rest, notices, codes, reasons, reported, gh, wip, log, ms}
//   store: see fake-gh.js; primary is #100 of acme/lantern. opts: {identifiers, limits, args, env}.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { copyExtraction } = require("./fixture-tree");

const REPO = "acme/lantern";
const PRIMARY = 100;
const RUN_LIMIT_MS = 50000;
const fwd = (p) => p.replace(/\\/g, "/");

const span = (from, count) => Array.from({ length: count }, (_, i) => from + i);
const refs = (numbers) => numbers.map((n) => `#${n}`).join(" ");
// issues(numbers, patch?) -> store.issues entries, one plain open issue per number.
const issues = (numbers, patch) => Object.fromEntries(numbers.map((n) => [n, { title: `Cedar note ${n}`, body: "", ...(patch || {}) }]));

function parseOutput(stdout) {
  const lines = stdout.split("\n").map((l) => l.replace(/\r$/, "")).filter(Boolean).map((l) => l.split("\t"));
  const of = (head) => lines.filter((c) => c[0] === head);
  return {
    rows: lines.filter((c) => /^\d+$/.test(c[0])).map(([n, title, reason, state, sibling, wip]) => ({ number: Number(n), title, reason, state, sibling, wip })),
    unreadable: of("UNREADABLE").map((c) => Number(c[1])),
    rest: of("UNREADABLE_REST").map((c) => Number(c[1])),
    notices: of("NOTICE"),
    codes: [...new Set(of("NOTICE").map((c) => c[1]))].sort(),
  };
}

function createWorld() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "companion-1682-"));
  const at = (...p) => path.join(dir, ...p);
  for (const d of ["bin", "tree", "target", "tmp"]) fs.mkdirSync(at(d));
  copyExtraction(at("tree"));
  const fake = fwd(path.join(__dirname, "fake-gh.js"));
  fs.writeFileSync(at("bin", "gh"), `#!/bin/bash\nexec node '${fake}' "$@"\n`, { mode: 0o755 });
  fs.mkdirSync(at("tree", "bin", "github-issues"), { recursive: true });
  fs.writeFileSync(at("tree", "bin", "github-issues", "wip-state.sh"), `#!/bin/bash\nexec node '${fake}' wip "$@"\n`, { mode: 0o755 });
  const main = at("tree", "bin", "github-issues", "find-companion-issues", "main.js");

  function run(store, opts) {
    const o = opts || {};
    assert.ok(fs.existsSync(main), "feature missing: bin/github-issues/find-companion-issues/main.js");
    fs.writeFileSync(at("store.json"), JSON.stringify({ repo: REPO, primary: PRIMARY, ...store }));
    fs.writeFileSync(at("calls.log"), "");
    // Windows may spell the variable `Path`; two spellings in one env block would hide the fake gh.
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== "PATH"));
    const env = {
      ...inherited, COMPANION_FAKE_STORE: at("store.json"), COMPANION_FAKE_LOG: at("calls.log"),
      PATH: `${at("bin")}${path.delimiter}${process.env.PATH}`, TMPDIR: fwd(at("tmp")), TEMP: at("tmp"), TMP: at("tmp"), ...(o.env || {}),
    };
    for (const k of ["COMPANION_PID_DIR", "COMPANION_NAME_PREFIX", "COMPANION_LIMITS"]) if (!(o.env && k in o.env)) delete env[k];
    if (o.limits) env.COMPANION_LIMITS = JSON.stringify(o.limits);
    const started = Date.now();
    const r = spawnSync(process.execPath, [main, "--primary", String(PRIMARY), ...(o.args || [])], {
      cwd: at("target"), env, input: (o.identifiers || []).map((s) => `${s}\n`).join(""), encoding: "utf8", timeout: RUN_LIMIT_MS, windowsHide: true,
    });
    const log = fs.readFileSync(at("calls.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const lastErr = String(r.stderr || "").trimEnd().split(/\r?\n/).pop();
    const count = /^\[companion\] GH_CALLS=(\d+)$/.exec(lastErr);
    return {
      status: r.status, stdout: r.stdout, stderr: r.stderr, ms: Date.now() - started, ...parseOutput(String(r.stdout || "")),
      reasons: [...new Set([...String(r.stderr || "").matchAll(/^\[companion\] REASON=([a-z-]+)/gm)].map((m) => m[1]))].sort(),
      reported: count ? Number(count[1]) : null, log,
      gh: (kind) => log.filter((l) => l.tool === "gh" && (kind === undefined || l.kind === kind)),
      wip: log.filter((l) => l.tool === "wip"),
    };
  }
  return { dir, main, tmp: at("tmp"), run, remove: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

module.exports = { createWorld, span, refs, issues, REPO, PRIMARY };
