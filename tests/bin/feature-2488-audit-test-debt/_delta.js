"use strict";
// Private helpers of the #3291 audit cases (../feature-3291-audit-test-debt-targets.js, ./audit-generation.js,
// ./audit-run.js): trailer text, an audited repo whose audit branch tip records a done full generation (so the
// next run is a delta run), fake test abstract nodes (batch-logging, duration-planting), and one in-process audit().
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./_shared");

const BRANCH = "audit-test-debt/local";
const PASSING = "#!/usr/bin/env bash\nexit 0\n";

// trailers({head, complete, notRun, mode, started, startHead, state, doneHead}) -> the eight trailer lines.
function trailers(o) {
  return [`Audit-Head: ${o.head}`, `Audit-Complete: ${o.complete || "no"}`, `Audit-Not-Run: ${o.notRun || 0}`,
    `Audit-Mode: ${o.mode || "full"}`, `Audit-Full-Started: ${o.started}`, `Audit-Full-Start-Head: ${o.startHead || o.head}`,
    `Audit-Full-State: ${o.state || "done"}`, `Audit-Full-Done-Head: ${o.doneHead || o.head}`].join("\n");
}

// deltaRepo(files) -> f + {h0, h1, started, p}: origin's audit branch tip marks h0 with a done generation started
// an hour ago; origin's main then moves to h1, so h0 is a usable delta origin and the next run is a delta run.
function deltaRepo(files = {}, tip = {}) {
  const f = S.auditedRepo(Object.assign({ "tests/a.sh": PASSING, "tests/b.sh": PASSING }, files));
  const h0 = S.sh(f.repo, "rev-parse", "HEAD");
  const started = Math.floor(Date.now() / 1000) - 3600;
  S.sh(f.repo, "checkout", "-q", "-b", BRANCH);
  S.sh(f.repo, "commit", "-q", "--allow-empty", "-m", `marker\n\n${trailers(Object.assign({ head: h0, started }, tip))}`);
  S.sh(f.repo, "push", "-q", "origin", BRANCH);
  S.sh(f.repo, "checkout", "-q", "main");
  const h1 = S.commit(f.repo, { "docs/note.txt": "x\n" }, "next");
  S.sh(f.repo, "push", "-q", "origin", "main");
  const p = S.lib("state").statePaths({ cacheDir: f.cache, node: "local" });
  return Object.assign(f, { h0, h1, started, p });
}

// observeAll(f, paths, epoch) — observed.tsv rows for paths at h0 / epoch (default: now, inside the generation).
function observeAll(f, paths, epoch = Math.floor(Date.now() / 1000)) {
  fs.mkdirSync(f.p.root, { recursive: true });
  fs.writeFileSync(f.p.observed, paths.map((x) => `${x}\t${f.h0}\t${epoch}`).join("\n") + "\n");
}

// logTan(plan) — a node whose --print-plan lists plan and whose batch runs report each path PASS; .batches
// holds the paths of every batch it ran.
function logTan(plan, failing = []) {
  const batches = [];
  return { batches, runFile: () => 1,
    runSuite: (req) => {
      if (req.args.includes("--print-plan")) {
        return { status: 0, stderr: "", stdout: plan.map((x, i) => `plan\t${i + 1}\t1\t${req.cwd}/${x}\tTL2`).join("\n") + "\n" };
      }
      const ps = req.args.filter((a) => /\.sh$/.test(a)).map((a) => a.replace(/\\/g, "/"));
      batches.push(ps);
      const out = ps.map((x) => (failing.includes(x) ? `FAIL: ${req.cwd}/${x} (exit 1)` : `PASS: ${req.cwd}/${x}`));
      return { status: failing.length ? 1 : 0, stderr: "", stdout: out.concat(["Results: done"]).join("\n") + "\n" };
    } };
}
const ran = (tan) => [...new Set(tan.batches.flat())].sort();

// runAudit(f, o) -> {code, error, lines}: one in-process audit() of f with RUN_ALL_CACHE_DIR at the fixture cache;
// o = {tan, dryRun, full, force, forge, selectLaunch, git}. A throw is caught into error.
function runAudit(f, o) {
  const lines = [];
  const saved = process.env.RUN_ALL_CACHE_DIR;
  process.env.RUN_ALL_CACHE_DIR = f.cache;
  const forge = o.forge || { openPullRequestForBranch: () => null, createPullRequest: () => ({ number: 1, url: "https://example.invalid/1" }) };
  try {
    const code = S.lib("audit").audit({ repoDir: f.repo, node: "local", paths: f.p, dryRun: Boolean(o.dryRun), fileTimeout: 30,
      force: Boolean(o.force), full: Boolean(o.full), tan: o.tan, forgeOf: () => forge, out: (l) => lines.push(l),
      selectLaunch: o.selectLaunch, git: o.git || S.realGit, launchEnv: Object.assign({}, process.env) });
    return { code, error: null, lines };
  } catch (e) {
    return { code: null, error: e, lines };
  } finally {
    if (saved === undefined) delete process.env.RUN_ALL_CACHE_DIR; else process.env.RUN_ALL_CACHE_DIR = saved;
  }
}
// durFacts(checkout) -> {rid, tok, schema, osa}: what run-all would key this checkout's duration rows with.
function durFacts(checkout) {
  const fwd = (x) => x.replace(/\\/g, "/");
  const script = '. "$1/bin/lib/run-all-parallelism.sh"; . "$1/bin/lib/run-all-durations.sh"; '
    + 'run_all_dur_repo_id "$2" >/dev/null; run_all_dur_host_token >/dev/null; '
    + 'printf "%s\\t%s\\t%s\\t%s" "$RUN_ALL_DUR_REPO_ID" "$RUN_ALL_DUR_HOST_TOKEN" "$RUN_ALL_DUR_SCHEMA" "${RUN_ALL_DUR_OS_ATTR:-fixture}"';
  const r = spawnSync("bash", ["-c", script, "_", fwd(S.ROOT), fwd(checkout)], { encoding: "utf8", timeout: 60000 });
  const [rid, tok, schema, osa] = (r.stdout || "").split("\t");
  assert.ok(rid && tok && schema, `duration facts: ${r.stdout} ${r.stderr}`);
  return { rid, tok, schema, osa };
}
// plantingTan(secs) — a node whose suite run writes one v3 segment ({rel: seconds} x3, PASS) and prints PASS lines.
function plantingTan(secs) {
  return { runFile: () => assert.fail("nothing failed, so nothing is re-run"),
    runSuite: (req) => {
      if (req.args.includes("--print-plan")) {
        const plan = Object.keys(secs).map((rel, i) => `plan\t${i + 1}\t1\t${req.cwd}/${rel}\tTL2`);
        return { status: 0, stderr: "", stdout: plan.join("\n") + "\n" };
      }
      const d = durFacts(req.cwd);
      const dir = req.env.RUN_ALL_DUR_DIR;
      fs.mkdirSync(dir, { recursive: true });
      const rows = Object.entries(secs).flatMap(([rel, s]) => [s, s, s].map((x) => `${d.rid}|${x}|PASS|completed|${rel}`));
      fs.writeFileSync(path.join(dir, `dur.${d.schema}.${d.tok}.20200101T000001-1.log`), [`#os ${d.osa}`].concat(rows).join("\n") + "\n");
      const pass = Object.keys(secs).map((rel) => `PASS: ${req.cwd}/${rel}`);
      return { status: 0, stderr: "", stdout: pass.concat([`Results: ${pass.length} passed, 0 failed`]).join("\n") + "\n" };
    } };
}

const tipOf = (f) =>S.sh(f.bare, "rev-parse", BRANCH);
const noLaunch = () => assert.fail("the selection tool must not be called");

// mountForm(winPath) -> what Git Bash's `cygpath -u` prints for winPath when that is a mount form (not "/<drive>/..."),
// else null (not Windows, no cygpath, or no mount over the path): the caller skips then.
function mountForm(winPath) {
  if (process.platform !== "win32") return null;
  const r = spawnSync(require("../../../bin/lib/bash-path").bashPath(), ["-c", 'cygpath -u "$1"', "_", winPath],
    { encoding: "utf8", timeout: 30000, windowsHide: true });
  const out = String(r.stdout || "").trim();
  return r.status === 0 && out.startsWith("/") && !/^\/[A-Za-z](\/|$)/.test(out) ? out : null;
}

module.exports = { BRANCH, PASSING, trailers, deltaRepo, observeAll, logTan, plantingTan, ran, runAudit, tipOf, noLaunch,
  mountForm };
