"use strict";
// Tests: skills/migrate-pm-ids/scripts/needs.js, bin/lib/migrate-needs.js, bin/migrate-needs
// Tags: TL2, bin, skills, migrate, scope:issue-specific, issue-3205, pm-id, temporary-migration
// #3205 — /migrate-pm-ids is judged per PC, not per repo: skills/migrate-pm-ids/scripts/needs.js exports
// { key: "pm-ids", needs(root) }, ignores root and is needed until <listStateRoots()[0]>/pm-id-migration.json
// records done_at (CLI: exit 0 done, 10 needed). bin/lib/migrate-needs.js lists it last in ORDER, outside the
// HOST lookup, so bin/migrate-needs prints migrate-pm-ids in NEEDED only until done_at is recorded.
// Never touches the real state: every state root is a temp pin, HOME / USERPROFILE / cwd are temp dirs.
// TL3 gap: the record written by a real `bin/pm-state migrate-ids` run; here the record is a fixture file.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");

const restore = isolate();
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mpi3205-")));
const saved = { cwd: process.cwd(), HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, T: process.env.CLAUDE_TRANSCRIPT_BASE_DIR };
const pinHome = path.join(TMP, "home");
fs.mkdirSync(path.join(pinHome, "transcripts"), { recursive: true });
process.env.HOME = pinHome;
process.env.USERPROFILE = pinHome;
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(pinHome, "transcripts");
process.chdir(pinHome);
after(() => {
  process.chdir(saved.cwd);
  for (const k of ["HOME", "USERPROFILE"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  if (saved.T === undefined) delete process.env.CLAUDE_TRANSCRIPT_BASE_DIR; else process.env.CLAUDE_TRANSCRIPT_BASE_DIR = saved.T;
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});

const CHECKOUT = path.resolve(__dirname, "..", "..");
const NEEDS = path.join(CHECKOUT, "skills", "migrate-pm-ids", "scripts", "needs.js");
const LIB = path.join(CHECKOUT, "bin", "lib", "migrate-needs.js");
const CLI = path.join(CHECKOUT, "bin", "migrate-needs");
const DONE_AT = "2026-12-01T00:00:00.000Z";

function git(dir, ...args) {
  const r = cp.spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

// repo(name, settings) — committed fixture repo; settings null = no .agents.json.
function repo(name, settings) {
  const d = path.join(TMP, "repos", name);
  fs.mkdirSync(d, { recursive: true });
  gitInit(d);
  git(d, "remote", "add", "origin", "https://github.com/o/r.git");
  fs.writeFileSync(path.join(d, "README"), "fixture\n");
  if (settings !== null) fs.writeFileSync(path.join(d, ".agents.json"), `${JSON.stringify(settings, null, 2)}\n`);
  git(d, "add", "-A");
  git(d, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--no-verify", "-m", "fixture");
  return d;
}
const TESTS_OK = { dir: "tests", categorization: "flat", testHarness: "off", caseMarker: "off" };
const R = {
  missing: repo("missing", null),
  allDone: repo("all-done", { tests: TESTS_OK, migrate: { tracker: "done", issues: "done", tests: "done" } }),
};

// stateRoot(name, record) — a fresh pinned state root; record undefined = no file, a string = raw text.
function stateRoot(name, record) {
  const d = path.join(TMP, "state", name);
  fs.mkdirSync(d, { recursive: true });
  if (record !== undefined) {
    fs.writeFileSync(path.join(d, "pm-id-migration.json"), typeof record === "string" ? record : `${JSON.stringify(record, null, 2)}\n`);
  }
  return d;
}
const S = {
  absent: stateRoot("absent"),
  done: stateRoot("done", { version: 1, local_done_at: DONE_AT, notes_done_at: DONE_AT, done_at: DONE_AT }),
  partial: stateRoot("partial", { version: 1, local_done_at: DONE_AT, pending: 2 }),
  corrupt: stateRoot("corrupt", "{ not json\n"),
  doneWithPending: stateRoot("done-with-pending", { version: 1, done_at: DONE_AT, pending: 3 }),
};

const envFor = (state) => Object.assign({}, process.env, { WORKFLOW_STATE_DIR: state });
function needsCli(state, root) {
  return cp.spawnSync(process.execPath, [NEEDS, "--root", root], { cwd: pinHome, env: envFor(state), encoding: "utf8", timeout: 60000 });
}
function aggregate(state, root) {
  const r = cp.spawnSync(process.execPath, [CLI, "--root", root], { cwd: root, env: envFor(state), encoding: "utf8", timeout: 60000 });
  const m = /^NEEDED=(.*)$/m.exec(String(r.stdout || ""));
  const needed = m ? m[1].trim().split(/[,\s]+/).filter(Boolean) : null;
  return { rc: r.status, needed, text: `${r.stdout || ""}${r.stderr || ""}` };
}
// withState(state, fn) — fn runs in this process with the state root pinned to state.
function withState(state, fn) {
  const prev = process.env.WORKFLOW_STATE_DIR;
  process.env.WORKFLOW_STATE_DIR = state;
  try { return fn(); } finally { process.env.WORKFLOW_STATE_DIR = prev; }
}
// expectCli(state, want, label) — the needs.js CLI answers want (10 needed, 0 done) for every root.
function expectCli(state, want, label) {
  for (const [fx, root] of Object.entries(R)) {
    const r = needsCli(state, root);
    assert.equal(r.status, want, `${label}, root ${fx}: exit ${r.status} ${r.stderr}`);
  }
}

caseBegin("A1-no-record-needed", "skills/migrate-pm-ids/scripts/needs.js");
test("A1-no-record-needed: no pm-id-migration.json in the state root -> needs() true and CLI exit 10, whatever the root", () => {
  const mod = require(NEEDS);
  assert.equal(typeof mod.needs, "function", "needs.js exports needs(root)");
  for (const [fx, root] of Object.entries(R)) {
    assert.equal(withState(S.absent, () => Boolean(mod.needs(root))), true, `needs(${fx}) with no record`);
  }
  expectCli(S.absent, 10, "no record");
});
caseEnd();

caseBegin("A2-done-at-done", "skills/migrate-pm-ids/scripts/needs.js");
test("A2-done-at-done: a record with done_at -> needs() false and CLI exit 0, whatever the root", () => {
  const mod = require(NEEDS);
  for (const [fx, root] of Object.entries(R)) {
    assert.equal(withState(S.done, () => Boolean(mod.needs(root))), false, `needs(${fx}) with done_at`);
  }
  expectCli(S.done, 0, "done_at recorded");
});
caseEnd();

caseBegin("A3-partial-record-needed", "skills/migrate-pm-ids/scripts/needs.js");
test("A3-partial-record-needed: a record without done_at (local_done_at / pending only) -> CLI exit 10", () => {
  expectCli(S.partial, 10, "no done_at");
});
caseEnd();

caseBegin("A4-corrupt-record-needed", "skills/migrate-pm-ids/scripts/needs.js");
test("A4-corrupt-record-needed: an unparsable record reads as {} through status() -> CLI exit 10", () => {
  expectCli(S.corrupt, 10, "corrupt record");
});
caseEnd();

caseBegin("A5-done-at-only-ignores-pending", "skills/migrate-pm-ids/scripts/needs.js");
test("A5-done-at-only-ignores-pending: needs reads done_at only, so done_at with pending>0 is done (a residue is migration-status's concern, not the needs judge's)", () => {
  expectCli(S.doneWithPending, 0, "done_at with pending");
});
caseEnd();

caseBegin("A6-order-and-host", "bin/lib/migrate-needs.js");
test("A6-order-and-host: key is pm-ids, ORDER ends with pm-ids, and pm-ids alone never triggers the HOST lookup", () => {
  assert.equal(require(NEEDS).key, "pm-ids", "needs.js exported key");
  const { ORDER, collect } = require(LIB);
  assert.equal(ORDER[ORDER.length - 1], "pm-ids", `ORDER ${JSON.stringify(ORDER)}`);
  assert.deepEqual(ORDER.slice(0, 3), ["tracker", "issues", "tests"], "the repo judgments keep their order");
  const got = withState(S.absent, () => collect(R.allDone));
  assert.deepEqual(got.needed, ["pm-ids"], `all repo judgments done, PC not migrated: ${JSON.stringify(got.needed)}`);
  assert.equal(got.host, "", "pm-ids is not a HOST key: no host lookup when it is the only one needed");
});
caseEnd();

caseBegin("A7-cli-needed-line", "bin/migrate-needs");
test("A7-cli-needed-line: bin/migrate-needs lists migrate-pm-ids last until done_at, and the repo keys are unchanged", () => {
  const notYet = aggregate(S.absent, R.allDone);
  assert.equal(notYet.rc, 0, notYet.text);
  assert.deepEqual(notYet.needed, ["migrate-pm-ids"], `all done repo, not migrated: ${notYet.text}`);
  const done = aggregate(S.done, R.allDone);
  assert.equal(done.rc, 0, done.text);
  assert.deepEqual(done.needed, [], `all done repo, migrated: ${done.text}`);
  const missingNotYet = aggregate(S.absent, R.missing);
  assert.deepEqual(missingNotYet.needed, ["migrate-tracker", "migrate-issues", "migrate-tests", "migrate-pm-ids"], missingNotYet.text);
  const missingDone = aggregate(S.done, R.missing);
  assert.deepEqual(missingDone.needed, ["migrate-tracker", "migrate-issues", "migrate-tests"], missingDone.text);
});
caseEnd();

// blockLines(text) — the 0-based line numbers inside a BEGIN temporary ... END temporary block.
function blockLines(text) {
  const inside = new Set();
  let open = -1;
  text.split(/\r?\n/).forEach((l, i) => {
    if (/^\s*\/\/\s*---\s*BEGIN temporary:/.test(l)) open = i;
    else if (/^\s*\/\/\s*---\s*END temporary:/.test(l)) open = -1;
    else if (open >= 0) inside.add(i);
  });
  return inside;
}

caseBegin("A8-temporary-blocks", "bin/lib/migrate-needs.js");
test("A8-temporary-blocks: the pm-ids code of needs.js and migrate-needs.js sits in BEGIN temporary / deletion-condition / END temporary blocks the checker accepts", () => {
  for (const f of [NEEDS, LIB]) {
    const rel = path.relative(CHECKOUT, f).split(path.sep).join("/");
    const text = fs.readFileSync(f, "utf8");
    assert.match(text, /BEGIN temporary:[^\n]*(→|->)[^\n]*migration added \d{4}-\d{2}-\d{2}/, `${rel}: BEGIN temporary line`);
    assert.match(text, /BEGIN temporary:[^\n]*\r?\n\s*\/\/\s*deletion-condition:\s*\S/, `${rel}: deletion-condition right after BEGIN`);
    assert.match(text, /END temporary:/, `${rel}: END temporary line`);
    const inside = blockLines(text);
    const outside = text.split(/\r?\n/).map((l, i) => [l, i]).filter(([l, i]) => /pm-ids/.test(l) && !/^\s*\/\//.test(l) && !inside.has(i));
    assert.deepEqual(outside.map(([l]) => l), [], `${rel}: pm-ids code lines outside a temporary block`);
    const out = [];
    const err = [];
    const rc = require(path.join(CHECKOUT, "bin", "lib", "check-migration-blocks.js")).run({
      argv: ["--staged", rel], cwd: CHECKOUT,
      stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
      readStaged: (p) => { try { return fs.readFileSync(path.join(CHECKOUT, p)); } catch { return null; } },
    });
    assert.equal(rc, 0, `${rel}: check-migration-blocks ${out.join("")}${err.join("")}`);
    assert.doesNotMatch(err.join(""), /missing/, `${rel}: checker warnings ${err.join("")}`);
  }
});
caseEnd();
