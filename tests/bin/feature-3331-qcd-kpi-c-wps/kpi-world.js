"use strict";
// World of tests/bin/feature-3331-qcd-kpi-c-wps.js. No case markers.
// bin/qcd-kpi works on the repo its own file is in, so its code is copied into a fixture repo below the temp dir.
// That repo has a bare repo as `origin`, no checkout, and HEAD on a branch that is not merged.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const W = require("../feature-3331-prompt-size/world");
const { gitInit } = require("../../lib/harness");
const { day, importHistory } = require("./history");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SETS = path.join(ROOT, "bin", "lib", "qcd-kpi", "sets");
const DIR = path.join(W.TMP, "kpi");
const PROJ = path.join(DIR, "proj");
const BARE = path.join(DIR, "origin.git");

const once = (make) => {
  let result = null;
  return () => {
    if (result === null) {
      try { result = { value: make() }; } catch (error) { result = { error }; }
    }
    if (result.error) throw result.error;
    return result.value;
  };
};

// The first shipped set that holds C-WPS, and the one before it: later sets change neither.
const introduced = once(() => {
  const sets = fs.readdirSync(SETS).map((f) => /^v(\d+)\.json$/.exec(f)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => a - b)
    .map((version) => ({ version, ...JSON.parse(fs.readFileSync(path.join(SETS, `v${version}.json`), "utf8")) }));
  const at = sets.findIndex((s) => s.kpis.some((k) => k.id === "C-WPS"));
  assert.ok(at > 0, "no shipped set holds C-WPS");
  return { file: path.join(SETS, `v${sets[at].version}.json`), set: sets[at], previous: sets[at - 1], row: sets[at].kpis.find((k) => k.id === "C-WPS") };
});

function git(dir, ...args) {
  const done = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 30000 });
  assert.equal(done.status, 0, `git ${args.join(" ")}: ${done.stderr || done.error}`);
}

const project = once(() => {
  for (const part of ["bin", "hooks"]) fs.cpSync(path.join(ROOT, part), path.join(PROJ, part), { recursive: true });
  gitInit(PROJ);
});

// The commits by name; needs the shipped C-WPS row, whose WARN line decides the size of one of them.
const history = once(() => {
  const { row } = introduced();
  project();
  const init = spawnSync("git", ["init", "-q", "--bare", BARE], { encoding: "utf8", timeout: 30000 });
  assert.equal(init.status, 0, init.stderr);
  git(BARE, "config", "core.hooksPath", "/dev/null");
  const sha = importHistory(BARE, row.warn[0].value);
  for (const [key, value] of [["gc.auto", "0"], ["maintenance.auto", "false"]]) git(PROJ, "config", key, value);
  git(PROJ, "remote", "add", "origin", BARE);
  git(PROJ, "fetch", "-q", "origin", "refs/heads/c/FEATURE:refs/heads/topic");
  git(PROJ, "symbolic-ref", "HEAD", "refs/heads/topic");
  fs.writeFileSync(path.join(DIR, "set.json"), JSON.stringify({ version: 9, adopted_at: "2026-01-05", kpis: [row] }));
  return sha;
});

const pushMain = (sha) => git(BARE, "update-ref", "refs/heads/main", sha);
function withoutOrigin(work) {
  fs.renameSync(BARE, `${BARE}.away`);
  try { return work(); } finally { fs.renameSync(`${BARE}.away`, BARE); }
}

const at = (n) => new Date(Date.parse(day(n)) - 86400000).toISOString();
// loadLines(n, { <prompt file>: times }) -> records of day n - 1, half of them Reads and half starts of the skill or agent.
function loadLines(n, counts) {
  const lines = [W.answer(at(n))];
  for (const [file, times] of Object.entries(counts)) {
    const start = /^skills\/(.+)\/SKILL\.md$/.exec(file) || /^agents\/(.+)\.md$/.exec(file);
    const starts = file.startsWith("skills/") ? W.skill : W.agent;
    for (let i = 0; i < times; i++) lines.push(start && i % 2 ? starts(start[1], at(n)) : W.read(`${PROJ.replace(/\\/g, "/")}/${file}`, at(n)));
  }
  return lines;
}
const loads = (n, counts, more = []) => W.transcripts({ "s1.jsonl": [...loadLines(n, counts), ...more] });

let serial = 0;
// newState(rows) -> a state root of its own, with rows already in the ledger.
function newState(rows = []) {
  const state = path.join(DIR, `state-${++serial}`);
  fs.mkdirSync(path.join(state, "logs"), { recursive: true });
  fs.writeFileSync(path.join(state, "logs", "qcd-kpi-ledger.jsonl"), rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
  return state;
}
const ledgerRows = (state) => fs.readFileSync(path.join(state, "logs", "qcd-kpi-ledger.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

function qcdKpi(args, { state, base = W.MISSING, env = {}, preload = [] }) {
  const full = {
    ...process.env, HOME: W.HOME, USERPROFILE: W.HOME, WORKTREE_BASE_DIR: W.OUTSIDE, AGENTS_MAIN_ROOT: PROJ,
    AGENTS_STATE_DIR: state, CLAUDE_TRANSCRIPT_BASE_DIR: base,
  };
  delete full.QCD_KPI_SOURCE_TIMEOUT_MS;
  const done = spawnSync(process.execPath, [...preload, path.join(PROJ, "bin", "qcd-kpi"), ...args], { cwd: PROJ, env: { ...full, ...env }, encoding: "utf8", timeout: 60000 });
  assert.equal(done.status, 0, `exit ${done.status}: ${done.stderr || done.error}`);
  return done.stdout;
}

// measure(state, n, base) -> the C-WPS ledger row the run of day n appended.
function measure(state, n, base, more = {}) {
  const before = ledgerRows(state).length;
  qcdKpi(["measure", "--now", day(n), "--set", path.join(DIR, "set.json")], { state, base, ...more });
  const added = ledgerRows(state).slice(before);
  assert.deepEqual(added.map((r) => [r.kpi_id, r.measured_at]), [["C-WPS", day(n)]]);
  return added[0];
}

module.exports = { W, DIR, PROJ, once, introduced, project, history, pushMain, withoutOrigin, loads, newState, ledgerRows, qcdKpi, measure };
