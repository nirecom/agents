"use strict";
// Fixture of the #3314 S4 ledger rescan tests: a main worktree and a linked worktree with real
// git history, a session bound to one of them, a ledger with one tagged concern, and the runners of
// bin/check-glossary-ledger-rescan and `concern-ledger accept`.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { isolate } = require("../../lib/harness");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "g3314-rescan-"));
// Every fixture repo lands under TMP, so one removal at exit clears them all.
for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = TMP;
const DECOY = path.join(TMP, "decoy-main");
const TRANSCRIPTS = path.join(TMP, "transcripts");
fs.mkdirSync(DECOY);
fs.mkdirSync(TRANSCRIPTS);
Object.assign(process.env, {
  DEFAULT_BRANCHES: "main", ENFORCE_WORKTREE: "on", ENFORCE_WORKTREE_EXCLUDE: "", ENFORCE_WORKTREE_EXCLUDE_REPOS: "",
  AGENTS_MAIN_ROOT: DECOY, CLAUDE_TRANSCRIPT_BASE_DIR: TRANSCRIPTS,
});
isolate();
process.on("exit", () => {
  process.chdir(os.homedir());
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
});
process.chdir(TMP);

const F = require("../../lib/glossary-check-fixture");
const { TERM, VARIANT, TARGET, targetBody, git, stageFile, writeFile, commit } = F;

const CLI = "bin/check-glossary-ledger-rescan";
const OTHER_VARIANT = "reviewscope"; // the merged form of the fixture glossary's other term
const STEP_OF = {
  "outline-plan": "outline", "detail-plan": "detail", "test-review": "review_tests", "review-security-shared": "review_security",
};
const PLAN_FORMATS = ["outline-plan", "detail-plan"];
const REVIEW_FORMATS = ["test-review", "review-security-shared"];
const targetOf = (format) => TARGET[STEP_OF[format]];
const bodyOf = (format, word) => targetBody(STEP_OF[format], word);
const intentWith = (row) => F.planBody("intent", TERM) + row;
const VARIANT_ROW = `| ${VARIANT} | session | add | The one-word name this fixture records. |\n`;

// scene(tag, format, opts): opts.cwd "wt" (default) or "repo" is the checkout the state records;
// opts.sessionWorktree adds the session_worktree field.
function scene(tag, format, opts) {
  const o = opts || {};
  const repo = F.mkRepo(tag);
  git(repo, ["branch", "-M", "main"]);
  if (o.onMain) o.onMain(repo);
  const wt = F.addWorktree(repo, tag);
  const cwd = o.cwd === "repo" ? repo : wt;
  const sid = F.seedSession(tag, STEP_OF[format], { cwd, planBody: o.planBody, intentBody: o.intentBody });
  if (o.sessionWorktree) editState(sid, (s) => { s.session_worktree = wt; });
  return { sid, format, repo, wt, at: wt };
}

function editState(sid, edit) {
  const state = JSON.parse(fs.readFileSync(F.statePath(sid), "utf8"));
  edit(state);
  fs.writeFileSync(F.statePath(sid), JSON.stringify(state));
}

const readOr = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "absent");

// The CLI run from s.at (or opts.cwd). A missing CLI reads as 127, never as node's own exit 1; the
// state file is unchanged by every run.
function rescan(s, opts) {
  const o = opts || {};
  if (!fs.existsSync(path.join(F.ROOT, CLI))) return { code: 127, out: "", err: `not implemented: ${CLI}` };
  const args = o.args || ["--session", s.sid, "--format", s.format, "--term", o.term || TERM];
  const before = readOr(F.statePath(s.sid));
  const r = F.runNode(CLI, args, { cwd: o.cwd || s.at, env: o.env });
  assert.equal(readOr(F.statePath(s.sid)), before, "the rescan writes nothing to state");
  return r;
}

const say = (r) => `code=${r.code} out=${r.out} err=${r.err}`;
function expectCode(s, code, label, opts) {
  const r = rescan(s, opts);
  assert.equal(r.code, code, `${s.format}: ${label} -> ${say(r)}`);
  return r;
}
// Exit 2 names its cause on stderr; `re` pins the part of it that the plan fixes.
function expectUndecided(s, label, re, opts) {
  const r = expectCode(s, 2, label, opts);
  assert.notEqual(r.err.trim(), "", `${s.format}: ${label} says why on stderr`);
  if (re) assert.match(r.err, re, `${s.format}: ${label}`);
  return r;
}

const REASON = "the text now uses the glossary term";
const control = (s, leaf) => path.join(F.STATE_DIR, `${s.sid}.control`, `${s.format}-${leaf}`);

// `concern-ledger accept` of a fresh ledger whose C1 carries the drift tag, run from s.at / opts.cwd.
function accept(s, opts) {
  const o = opts || {};
  const ledger = control(s, "concern-ledger.txt");
  fs.mkdirSync(path.dirname(ledger), { recursive: true });
  const row = `C1|HIGH|open|1|1|s1|d0000001|codex|codex|-|the wording drifts [glossary-drift term=${TERM}]`;
  fs.writeFileSync(ledger, `#concern-ledger-v2|${s.format}|${s.sid}|cycle=1\n${row}\n`);
  const before = fs.readFileSync(ledger, "utf8");
  const r = spawnSync("bash", [F.slash(path.join(F.ROOT, "bin/concern-ledger")), "accept", "--plans-dir", F.slash(F.PLANS_DIR),
    "--session-id", s.sid, "--format", s.format, "--id", "C1", "--reason", REASON],
  { cwd: o.cwd || s.at, encoding: "utf8", timeout: 60000, env: Object.assign({}, process.env, o.env || {}) });
  return {
    code: r.status, out: r.stdout || "", err: r.stderr || "", before,
    after: fs.readFileSync(ledger, "utf8"), carrier: readOr(control(s, "concern-carrier.md")),
  };
}
function expectRefused(s, label, opts) {
  const r = accept(s, opts);
  assert.equal(r.code, 4, `${s.format}: accept with ${label} is refused -> ${say(r)}`);
  assert.equal(r.after, r.before, `${s.format}: a refused accept leaves the ledger as it was`);
  assert.equal(r.carrier, "absent", `${s.format}: a refused accept writes no carrier line`);
  return r;
}
function expectClosed(s, label, opts) {
  const r = accept(s, opts);
  assert.equal(r.code, 0, `${s.format}: accept with ${label} closes C1 -> ${say(r)}`);
  assert.match(r.after, /^C1\|HIGH\|rejected\|/m);
  assert.ok(r.carrier.includes("accepted(glossary-drift)") && r.carrier.includes(REASON), r.carrier);
  return r;
}

const stage = (s, word) => stageFile(s.at, targetOf(s.format), bodyOf(s.format, word));
const mark = (s, suffix) => fs.writeFileSync(path.join(F.STATE_DIR, `${s.sid}.${suffix}`), "fixture\n");
const forEachFormat = (formats, fn) => formats.forEach((format) => fn(format, format.replace(/-.*/, "")));

module.exports = {
  F, TERM, VARIANT, OTHER_VARIANT, PLAN_FORMATS, REVIEW_FORMATS, VARIANT_ROW, git, stageFile, writeFile, commit,
  targetOf, bodyOf, intentWith, scene, editState, expectCode, expectUndecided, expectRefused, expectClosed, stage, mark,
  forEachFormat,
};
