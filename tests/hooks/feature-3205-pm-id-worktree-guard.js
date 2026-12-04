"use strict";
// tests/hooks/feature-3205-pm-id-worktree-guard.js
// Tests: hooks/lib/temporary-migrations/pm-id-split/worktree-guard.js, hooks/lib/temporary-migrations/pm-id-split/index.js, hooks/lib/temporary-migrations/pm-id-split/command.js
// Tags: TL2, scope:issue-specific, issue-3205, pm-session, pm-id, temporary-migration, worktree
// #3205 Step 15: the PM id migration refuses to run from code in a linked worktree against the live state root
// (<real home>/.workflow-state or its legacy root): ensureLocal writes nothing, migrate-ids exits 1 with
// MIGRATE_IDS=refused, migration-status shows WORKTREE_GUARD=1. A temp pin lets the same code migrate.
// Never touches the real state: the state/plans dirs, HOME, USERPROFILE and the cwd are temp dirs, and the
// "real home" of every refusing case is a fixture handed through the _setForTest seam.
// TL3 gap: the code root of a real `git worktree add` checkout and a real ~/.claude/hooks symlink are not built.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pm-id-guard-")));
const saved = { cwd: process.cwd(), HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, T: process.env.CLAUDE_TRANSCRIPT_BASE_DIR };
const pinHome = path.join(TMP, "pinned-home");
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

const P = require("../lib/pm-state-fixture");
const GUARD = "hooks/lib/temporary-migrations/pm-id-split/worktree-guard.js";
const MIG = "hooks/lib/temporary-migrations/pm-id-split/index.js";
const { gitCommonDir, samePath } = require(path.join(P.ROOT, "hooks", "lib", "checkout-identity.js"));
const { LEGACY_ROOT } = require(path.join(P.ROOT, "hooks", "lib", "temporary-migrations", "state-dir-relocation", "legacy.js"));
const guard = () => {
  const g = P.load(GUARD);
  for (const f of ["guardOf", "_setForTest", "_resetForTest"]) assert.strictEqual(typeof g[f], "function", `${GUARD} does not export ${f}`);
  return g;
};

// Code-root fixtures: main (.git dir), linked (registered worktree), submodule, broken .git file, no .git.
const W = (rel, text) => { const f = path.join(TMP, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
fs.mkdirSync(path.join(TMP, "main", ".git"), { recursive: true });
const ADMIN = path.join(TMP, "repo", ".git", "worktrees", "wt1");
W("repo/.git/worktrees/wt1/commondir", "../..\n");
W("repo/.git/worktrees/wt1/gitdir", `${path.join(TMP, "wt", ".git")}\n`);
W("wt/.git", `gitdir: ${ADMIN}\n`);
fs.mkdirSync(path.join(TMP, "super", ".git", "modules", "sub1"), { recursive: true });
W("sub/.git", "gitdir: ../super/.git/modules/sub1\n");
W("broken/.git", "this is not a gitdir line\n");
fs.mkdirSync(path.join(TMP, "plain"), { recursive: true });
const CODE = { main: path.join(TMP, "main"), linked: path.join(TMP, "wt"), submodule: path.join(TMP, "sub"), broken: path.join(TMP, "broken"), plain: path.join(TMP, "plain") };

// A fixture real home with both live roots, and a temp pin outside it.
const HOME_FX = path.join(TMP, "real-home");
const LIVE = path.join(HOME_FX, ".workflow-state");
const LEGACY = LEGACY_ROOT(HOME_FX);
fs.mkdirSync(LIVE, { recursive: true });
fs.mkdirSync(LEGACY, { recursive: true });
const TEMP_PIN = path.join(TMP, "temp-pin");
fs.mkdirSync(TEMP_PIN, { recursive: true });

// tree(dir) -> {relative path: bytes} of every file under dir (the "nothing written" comparison).
function tree(dir) {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out[path.relative(dir, f)] = fs.readFileSync(f, "utf8"); } };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}
// liveState(fn) — fn runs with WORKFLOW_STATE_DIR pinned to an emptied <fixture real home>/.workflow-state that holds
// one unmigrated PM state, its mailbox, and another (non-PM) session whose pm_notifications / pm_owner_records still
// carry the old tag keys (Phase B input); fn gets (pmSid, notesSid). The env and the seam come back after.
function liveState(fn) {
  const keep = { s: process.env.WORKFLOW_STATE_DIR, p: process.env.WORKFLOW_PLANS_DIR };
  fs.rmSync(LIVE, { recursive: true, force: true });
  fs.mkdirSync(LIVE, { recursive: true });
  process.env.WORKFLOW_STATE_DIR = LIVE;
  process.env.WORKFLOW_PLANS_DIR = path.join(HOME_FX, "plans");
  fs.mkdirSync(process.env.WORKFLOW_PLANS_DIR, { recursive: true });
  try {
    const sid = P.uuid(0x32051500);
    P.seedPm(sid, P.pm({ tag: "PM-guard", issues: [15001] }));
    fs.mkdirSync(path.join(LIVE, "pm-mailbox"), { recursive: true });
    fs.writeFileSync(path.join(LIVE, "pm-mailbox", "PM-guard.jsonl"), `${JSON.stringify({ id: "box-1", point: "start", issue: "o/r#15001", at: "2026-12-01T00:00:00.000Z" })}\n`);
    const notes = P.uuid(0x32051501);
    const st = P.seedState(notes);
    st.pm_notifications = [{ id: "note-guard", point: "start", issue: "o/r#15001", at: "2026-12-01T00:00:00.000Z", from_session: notes, result: "undelivered", to_tag: "PM-guard" }];
    st.pm_owner_records = { "o/r#15001": { tag: "PM-guard", at: "2026-12-01T00:00:00.000Z" } };
    P.writeRaw(notes, st);
    return fn(sid, notes);
  } finally {
    try { guard()._resetForTest(); } catch (_) { /* the guard module may not exist yet */ }
    process.env.WORKFLOW_STATE_DIR = keep.s;
    process.env.WORKFLOW_PLANS_DIR = keep.p;
  }
}

caseBegin("worktree-guard-verdicts", "hooks/lib/temporary-migrations/pm-id-split/worktree-guard.js");
test("V0 fixture check: gitCommonDir accepts the linked fixture and rejects the submodule and the broken .git", () => {
  assert.ok(gitCommonDir(CODE.linked) && samePath(gitCommonDir(CODE.linked), path.join(TMP, "repo", ".git")), "the linked fixture is not a registered worktree");
  assert.strictEqual(gitCommonDir(CODE.submodule), null);
  assert.strictEqual(gitCommonDir(CODE.broken), null);
});
const TABLE = [
  ["main", LIVE, true], ["linked", LIVE, false], ["linked", LEGACY, false], ["linked", TEMP_PIN, true],
  ["submodule", LIVE, true], ["broken", LIVE, false], ["broken", TEMP_PIN, true], ["plain", LIVE, true], ["plain", LEGACY, true],
];
for (const [code, root, ok] of TABLE) {
  const where = root === LIVE ? "the live root" : root === LEGACY ? "the legacy root" : "a temp pin";
  test(`V1 code in ${code} against ${where} -> ${ok ? "ok" : "refused"}`, () => {
    const g = guard();
    g._setForTest({ codeRoot: CODE[code], realHome: HOME_FX });
    try {
      const v = g.guardOf({ roots: [root] });
      assert.strictEqual(v.ok, ok, JSON.stringify(v));
      if (!ok) {
        assert.ok(samePath(path.resolve(v.codeRoot), CODE[code]), `codeRoot ${v.codeRoot}`);
        assert.ok(samePath(path.resolve(v.root), root), `root ${v.root}`);
      }
    } finally { g._resetForTest(); }
  });
}
test("V2 a live root reached through another spelling (trailing separator, other case on Windows) is still the live root", () => {
  const g = guard();
  g._setForTest({ codeRoot: CODE.linked, realHome: HOME_FX });
  try {
    const spelled = process.platform === "win32" ? `${LIVE.toUpperCase()}${path.sep}` : `${LIVE}${path.sep}`;
    assert.strictEqual(g.guardOf({ roots: [TEMP_PIN, spelled] }).ok, false);
  } finally { g._resetForTest(); }
});
test("V3 a real home that cannot be read (os.userInfo throws) refuses, fail-closed, even for a temp pin", () => {
  const g = guard();
  g._resetForTest();
  g._setForTest({ codeRoot: CODE.linked });
  const real = os.userInfo;
  os.userInfo = () => { throw new Error("fixture: no user info"); };
  try {
    assert.strictEqual(g.guardOf({ roots: [TEMP_PIN] }).ok, false);
  } finally { os.userInfo = real; g._resetForTest(); }
});
caseEnd();

caseBegin("worktree-guard-stops-ensure-local", "hooks/lib/temporary-migrations/pm-id-split/index.js");
for (const mode of ["auto", "locked", "full"]) {
  test(`B1 ensureLocal(${mode}) from a linked worktree against the live root returns false and writes nothing`, () => liveState((sid, notes) => {
    guard()._setForTest({ codeRoot: CODE.linked, realHome: HOME_FX });
    const before = tree(LIVE);
    const notesBefore = fs.readFileSync(P.statePath(notes));
    const r = P.load(MIG).ensureLocal({ mode });
    assert.strictEqual(r, false);
    assert.deepStrictEqual(tree(LIVE), before, "the guarded migration changed the live state root");
    assert.ok(fs.readFileSync(P.statePath(notes)).equals(notesBefore), "the guarded migration rewrote another session's old-tag notes");
    assert.strictEqual(P.readPm(sid).tag, "PM-guard");
  }));
}
test("P1 with no seam (this checkout's own code root) and a temp pin, the migration runs", () => {
  const keep = { s: process.env.WORKFLOW_STATE_DIR, p: process.env.WORKFLOW_PLANS_DIR };
  const dir = fs.mkdtempSync(path.join(TMP, "run-"));
  process.env.WORKFLOW_STATE_DIR = path.join(dir, "state");
  process.env.WORKFLOW_PLANS_DIR = path.join(dir, "plans");
  fs.mkdirSync(process.env.WORKFLOW_STATE_DIR);
  fs.mkdirSync(process.env.WORKFLOW_PLANS_DIR);
  try {
    try { guard()._resetForTest(); } catch (_) { /* not implemented yet: the migration must run regardless */ }
    const sid = P.uuid(0x32051510);
    P.seedPm(sid, P.pm({ tag: "PM-free" }));
    P.load(MIG).ensureLocal({ mode: "full" });
    assert.match(String(P.readPm(sid).id), /^pm-[a-z2-7]{10}$/, JSON.stringify(P.readPm(sid)));
  } finally { process.env.WORKFLOW_STATE_DIR = keep.s; process.env.WORKFLOW_PLANS_DIR = keep.p; }
});
caseEnd();

// cli(args, seam, extraEnv) -> {status, out, kv} of node bin/pm-state in a child whose HOME, USERPROFILE and state
// pin are the fixture home; seam, when given, is handed to _setForTest by a preload before bin/pm-state runs.
const PRELOAD = W("preload/seam.js", `"use strict";\nconst g = require(${JSON.stringify(path.join(P.ROOT, GUARD))});\nconst seam = process.env.TEST_PM_GUARD_SEAM;\nif (seam) g._setForTest(JSON.parse(seam));\n`);
function cli(args, seam, extraEnv) {
  const env = Object.assign({}, process.env, { HOME: HOME_FX, USERPROFILE: HOME_FX, WORKFLOW_STATE_DIR: process.env.WORKFLOW_STATE_DIR, WORKFLOW_PLANS_DIR: process.env.WORKFLOW_PLANS_DIR }, extraEnv || {});
  delete env.CLAUDE_CODE_SESSION_ID;
  const pre = seam ? ["-r", PRELOAD] : [];
  if (seam) env.TEST_PM_GUARD_SEAM = JSON.stringify(seam); else delete env.TEST_PM_GUARD_SEAM;
  const r = cp.spawnSync(process.execPath, [...pre, path.join(P.ROOT, "bin", "pm-state"), ...args], { encoding: "utf8", env, cwd: TMP, timeout: 60000, windowsHide: true });
  const kv = {};
  for (const l of String(r.stdout || "").split(/\r?\n/)) { const m = /^([A-Z_]+)=(.*)$/.exec(l); if (m && !(m[1] in kv)) kv[m[1]] = m[2]; }
  return { status: r.status, out: `${r.stdout || ""}${r.stderr || ""}`, kv };
}
const SEAM = { codeRoot: CODE.linked, realHome: HOME_FX };
const NEXT = 'after merge, cd to the main checkout and run node bin/pm-state migrate-ids there, or pin WORKFLOW_STATE_DIR and HOME/USERPROFILE to a temp dir to try this code';

caseBegin("worktree-guard-migrate-ids", "hooks/lib/temporary-migrations/pm-id-split/command.js");
test("M1 migrate-ids from a linked worktree against the live root exits 1 with refused, REASON and NEXT, writing nothing", () => liveState((_sid, notes) => {
  const before = tree(LIVE);
  const notesBefore = fs.readFileSync(P.statePath(notes));
  const r = cli(["migrate-ids"], SEAM);
  assert.strictEqual(r.status, 1, r.out);
  assert.strictEqual(r.kv.MIGRATE_IDS, "refused", r.out);
  const m = /^code-in-linked-worktree (.+) would migrate the live state root (.+)$/.exec(String(r.kv.REASON));
  assert.ok(m, r.out);
  assert.ok(samePath(path.resolve(m[1]), CODE.linked) && samePath(path.resolve(m[2]), LIVE), r.out);
  assert.strictEqual(r.kv.NEXT, NEXT, r.out);
  assert.deepStrictEqual(tree(LIVE), before, "the refused migrate-ids changed the live state root");
  assert.ok(fs.readFileSync(P.statePath(notes)).equals(notesBefore), "the refused migrate-ids rewrote another session's old-tag notes");
}));
test("M2 no env variable or flag lifts the refusal", () => liveState(() => {
  const before = tree(LIVE);
  for (const extra of [{ ENFORCE_WORKTREE: "off" }, { WORKTREE_GUARD: "0" }, { PM_ID_MIGRATION_FORCE: "1" }, { ENFORCE_WORKFLOW: "off" }]) {
    const r = cli(["migrate-ids"], SEAM, extra);
    assert.deepStrictEqual([r.status, r.kv.MIGRATE_IDS], [1, "refused"], `${JSON.stringify(extra)}: ${r.out}`);
  }
  const forced = cli(["migrate-ids", "--force"], SEAM);
  assert.notStrictEqual(forced.status, 0, forced.out);
  assert.notStrictEqual(forced.kv.MIGRATE_IDS, "done", forced.out);
  assert.deepStrictEqual(tree(LIVE), before, "a lifted refusal changed the live state root");
}));
test("M3 migration-status shows WORKTREE_GUARD=1 when guarded and 0 for this checkout's code on a temp pin", () => liveState(() => {
  const guarded = cli(["migration-status"], SEAM);
  assert.strictEqual(guarded.kv.WORKTREE_GUARD, "1", guarded.out);
  const keep = process.env.WORKFLOW_STATE_DIR;
  process.env.WORKFLOW_STATE_DIR = TEMP_PIN;
  try {
    const free = cli(["migration-status"], null);
    assert.strictEqual(free.kv.WORKTREE_GUARD, "0", free.out);
  } finally { process.env.WORKFLOW_STATE_DIR = keep; }
}));
test("M4 migrate-ids with no seam on a temp pin migrates (the guard does not stop worktree tests)", () => {
  const keep = process.env.WORKFLOW_STATE_DIR;
  const dir = fs.mkdtempSync(path.join(TMP, "cli-run-"));
  process.env.WORKFLOW_STATE_DIR = dir;
  try {
    const sid = P.uuid(0x32051520);
    P.seedPm(sid, P.pm({ tag: "PM-cli" }));
    const r = cli(["migrate-ids"], null);
    assert.strictEqual(r.kv.MIGRATE_IDS, "done", r.out);
    assert.match(String(P.readPm(sid).id), /^pm-[a-z2-7]{10}$/);
  } finally { process.env.WORKFLOW_STATE_DIR = keep; }
});
caseEnd();
