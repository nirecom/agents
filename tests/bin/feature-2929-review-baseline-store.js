"use strict";
// Tests: bin/review-baseline, bin/lib/review-baseline/store.js
// Tags: TL2, scope:issue-specific, issue-2929, review-baseline, git-ref, update-ref, credential, exit-11, dependency-direction
// #2929 Steps 1/3/5: the reviewed version is a commit on refs/agents-review/<firstSid>/<format> in the
// repo of `git rev-parse --git-common-dir`; record --from-sent reads <format>-review-sent.json from the
// session control dir. Assumed CLI contract: `review-baseline <sub> --session <sid> --format <fmt>`, run
// with the repo as cwd; show prints `<path>\t<oid>` lines and nothing without a record; exit 11 is
// BASELINE_FAILED with stderr guidance (read failure -> downstream reset; write failure -> rerun).
// TL3 gap (what this test does NOT catch):
// - a real loop round in a linked worktree writing the ref into the main worktree's repo
// - git gc / concurrent sessions racing the update-ref compare outside a fixture lock file
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2929-store-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(ROOT, "bin", "review-baseline");
const STORE = path.join(ROOT, "bin", "lib", "review-baseline", "store.js");
const io = () => require(path.join(ROOT, "hooks", "workflow-state", "state-io"));
const CD = () => require(path.join(ROOT, "hooks", "workflow-state", "state-io", "control-dir"));
const PLAN = "detail-plan";
const CODE = "security-code";

let n = 0;
const newSid = (tag) => `f2929-${tag}-${process.pid}-${++n}`;
// git(repo, args, env) — a git call in a fixture repo; an empty repo path stops before git runs.
function git(repo, args, env) {
  assert.ok(repo && repo.startsWith(TMP), `fixture repo under TMP: ${repo}`);
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 30000, env: Object.assign({}, process.env, env || {}) });
  return { status: r.status, out: (r.stdout || "").trim(), err: r.stderr || "" };
}
const gitOk = (repo, args, env) => {
  const r = git(repo, args, env);
  assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.err}`);
  return r.out;
};
function makeRepo(tag) {
  const repo = path.join(TMP, tag);
  gitInit(repo);
  fs.writeFileSync(path.join(repo, "README.md"), "fixture\n");
  gitOk(repo, ["add", "README.md"]);
  gitOk(repo, ["-c", "user.email=f2929@example.com", "-c", "user.name=f2929", "commit", "-q", "-m", "base"]);
  return repo;
}
const blob = (repo, text) => {
  const f = path.join(TMP, `blob-${++n}.txt`);
  fs.writeFileSync(f, text);
  return gitOk(repo, ["hash-object", "-w", f]);
};
const refOf = (sid, format) => `refs/agents-review/${sid}/${format}`;
function writeSent(sid, format, sent) {
  const p = CD().controlPath(sid, `${format}-review-sent.json`, { forWrite: true });
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(Object.assign({ dropped: [], withheld: [] }, sent)));
}
function cli(repo, args, env) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: repo, encoding: "utf8", timeout: 60000,
    env: Object.assign({}, process.env, { AGENTS_MAIN_ROOT: ROOT }, env || {}) });
  return { status: r.status, out: r.stdout || "", err: (r.stderr || "") + (r.error ? String(r.error) : "") };
}
const record = (repo, sid, format, env) => cli(repo, ["record", "--from-sent", "--session", sid, "--format", format], env);
const show = (repo, sid, format) => cli(repo, ["show", "--session", sid, "--format", format]);
const lines = (out) => out.split(/\r?\n/).filter(Boolean).sort();
function session(tag) {
  const sid = newSid(tag);
  io().markStep(sid, "clarify_intent", "in_progress");
  return sid;
}
const READ_GUIDANCE = /downstream reset/i;
const WRITE_GUIDANCE = /re-?run/i;

caseBegin("record-show-round-trip-and-parent-chain", "bin/review-baseline");
test("record --from-sent then show returns the recorded entries; a second record chains to the first", () => {
  const repo = makeRepo("rt");
  const sid = session("rt");
  const v1 = blob(repo, "# draft v1\n");
  writeSent(sid, PLAN, { entries: { "draft.md": v1 }, base_tree: null, head: gitOk(repo, ["rev-parse", "HEAD"]) });
  const r1 = record(repo, sid, PLAN);
  assert.strictEqual(r1.status, 0, `record: ${r1.err}`);
  const c1 = gitOk(repo, ["rev-parse", refOf(sid, PLAN)]);
  assert.deepStrictEqual(lines(gitOk(repo, ["ls-tree", "--name-only", `${c1}^{tree}`])), ["draft.md"], "a plan is a one-entry tree");
  const s1 = show(repo, sid, PLAN);
  assert.strictEqual(s1.status, 0, s1.err);
  assert.deepStrictEqual(lines(s1.out), [`draft.md\t${v1}`]);

  const v2 = blob(repo, "# draft v2\n");
  writeSent(sid, PLAN, { entries: { "draft.md": v2 }, base_tree: null, head: gitOk(repo, ["rev-parse", "HEAD"]) });
  assert.strictEqual(record(repo, sid, PLAN).status, 0);
  const c2 = gitOk(repo, ["rev-parse", refOf(sid, PLAN)]);
  assert.notStrictEqual(c2, c1);
  assert.strictEqual(gitOk(repo, ["rev-parse", `${c2}^1`]), c1, "the new record's parent is the previous record");
  assert.deepStrictEqual(lines(show(repo, sid, PLAN).out), [`draft.md\t${v2}`]);
});
test("a code format records onto the base tree; '-' deletes a path; dropped paths do not advance", () => {
  const repo = makeRepo("code");
  const sid = session("code");
  const a = blob(repo, "a\n");
  const b = blob(repo, "b\n");
  const baseTree = gitOk(repo, ["rev-parse", "HEAD^{tree}"]);
  writeSent(sid, CODE, { entries: { "src/a.js": a, "src/b.js": b }, base_tree: baseTree, head: gitOk(repo, ["rev-parse", "HEAD"]) });
  assert.strictEqual(record(repo, sid, CODE).status, 0);
  const b2 = blob(repo, "b2\n");
  writeSent(sid, CODE, { entries: { "src/a.js": "-", "src/b.js": b2 }, dropped: ["src/c.js"], base_tree: baseTree });
  assert.strictEqual(record(repo, sid, CODE).status, 0);
  const tree = lines(gitOk(repo, ["ls-tree", "-r", "--name-only", `${refOf(sid, CODE)}^{tree}`]));
  assert.ok(!tree.includes("src/a.js"), "the '-' entry deleted src/a.js");
  assert.ok(!tree.includes("src/c.js"), "a dropped path is not recorded");
  assert.strictEqual(gitOk(repo, ["rev-parse", `${refOf(sid, CODE)}:src/b.js`]), b2);
  assert.ok(tree.includes("README.md"), "the base tree is kept");
});
caseEnd();

caseBegin("credential-shaped-path-is-never-recorded", "bin/lib/review-baseline/store.js");
test("a credential-shaped path in the sent entries is not written into the recorded tree", () => {
  const repo = makeRepo("cred");
  const sid = session("cred");
  const ok = blob(repo, "ok\n");
  const secret = blob(repo, "TOKEN=example\n");
  writeSent(sid, CODE, { entries: { "src/ok.js": ok, ".env": secret, "config/id_rsa": secret },
    withheld: [".env", "config/id_rsa"], base_tree: gitOk(repo, ["rev-parse", "HEAD^{tree}"]) });
  const r = record(repo, sid, CODE);
  assert.strictEqual(r.status, 0, r.err);
  const tree = lines(gitOk(repo, ["ls-tree", "-r", "--name-only", `${refOf(sid, CODE)}^{tree}`]));
  assert.ok(tree.includes("src/ok.js"), `the ordinary path is recorded: ${tree}`);
  assert.ok(!tree.includes(".env") && !tree.includes("config/id_rsa"), `no credential-shaped path: ${tree}`);
});
caseEnd();

caseBegin("clear-and-reset-mean-no-record", "bin/review-baseline");
test("after clear --session the format has no record", () => {
  const repo = makeRepo("clear");
  const sid = session("clear");
  writeSent(sid, PLAN, { entries: { "draft.md": blob(repo, "x\n") } });
  assert.strictEqual(record(repo, sid, PLAN).status, 0);
  const c = cli(repo, ["clear", "--session", sid]);
  assert.strictEqual(c.status, 0, c.err);
  assert.notStrictEqual(git(repo, ["rev-parse", "--verify", "-q", refOf(sid, PLAN)]).status, 0, "the ref is deleted");
  const s = show(repo, sid, PLAN);
  assert.strictEqual(s.status, 0, s.err);
  assert.deepStrictEqual(lines(s.out), [], "no record shows nothing");
});
test("a ref committed before the latest downstream reset is no record; one after it is a record", () => {
  const repo = makeRepo("reset");
  const sid = session("reset");
  writeSent(sid, PLAN, { entries: { "draft.md": blob(repo, "old\n") } });
  const past = { GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z", GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z" };
  assert.strictEqual(record(repo, sid, PLAN, past).status, 0);
  io().appendEvents(sid, [{ kind: "step_status", step: "clarify_intent", status: "pending", provenance: "observed",
    origin: "workflow-init-downstream-reset" }]);
  const s = show(repo, sid, PLAN);
  assert.strictEqual(s.status, 0, `a discarded record is no record, not a failure: ${s.err}`);
  assert.deepStrictEqual(lines(s.out), [], "the pre-reset record is discarded");
  const fresh = blob(repo, "new\n");
  writeSent(sid, PLAN, { entries: { "draft.md": fresh } });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);
  assert.strictEqual(record(repo, sid, PLAN).status, 0);
  assert.deepStrictEqual(lines(show(repo, sid, PLAN).out), [`draft.md\t${fresh}`], "a record after the reset is read");
});
const sentShow = (repo, sid, format) => lines(cli(repo, ["sent-show", "--session", sid, "--format", format]).out);
test("a sent record from before the latest downstream reset is not used; one written after it is", () => {
  const repo = makeRepo("sent-reset");
  const sid = session("sent-reset");
  writeSent(sid, CODE, { entries: { "src/a.js": blob(repo, "old\n") }, base_tree: gitOk(repo, ["rev-parse", "HEAD^{tree}"]) });
  assert.ok(sentShow(repo, sid, CODE).includes("sent=1"), "precondition: the record is live before the reset");
  const past = new Date(Date.now() - 3600000);
  fs.utimesSync(CD().controlPath(sid, `${CODE}-review-sent.json`), past, past);
  io().appendEvents(sid, [{ kind: "step_status", step: "clarify_intent", status: "pending", provenance: "observed",
    origin: "workflow-init-downstream-reset" }]);
  assert.ok(sentShow(repo, sid, CODE).includes("sent=0"), "the pre-reset record is gone");
  const r = record(repo, sid, CODE);
  assert.strictEqual(r.status, 0, r.err);
  assert.match(r.out, /^recorded=0$/m);
  assert.notStrictEqual(git(repo, ["rev-parse", "--verify", "-q", refOf(sid, CODE)]).status, 0, "no version is recorded from it");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);
  writeSent(sid, CODE, { entries: { "src/a.js": blob(repo, "new\n") }, base_tree: gitOk(repo, ["rev-parse", "HEAD^{tree}"]) });
  assert.ok(sentShow(repo, sid, CODE).includes("sent=1"), "a record sent after the reset is live");
});
test("clear from a session-downstream removes the sent record of every format of its first session", () => {
  const repo = makeRepo("sent-clear");
  const sid = session("sent-clear");
  const downstream = session("sent-clear-cc");
  io().updateTopLevel(downstream, (r) => { r.first_session_id = sid; });
  const formats = [PLAN, CODE, "test-review"];
  for (const f of formats) writeSent(sid, f, { entries: { "draft.md": blob(repo, `${f}\n`) } });
  for (const f of formats) assert.ok(sentShow(repo, sid, f).includes("sent=1"), `precondition: ${f}`);
  const c = cli(repo, ["clear", "--session", downstream]);
  assert.strictEqual(c.status, 0, c.err);
  for (const f of formats) assert.ok(sentShow(repo, sid, f).includes("sent=0"), `${f} is cleared`);
});
caseEnd();

caseBegin("unreadable-record-is-exit-11-not-no-record", "bin/review-baseline");
test("a ref whose blob is missing exits 11 with the downstream-reset guidance", () => {
  const repo = makeRepo("missing");
  const sid = session("missing");
  const ghost = "0123456789abcdef0123456789abcdef01234567";
  const mk = spawnSync("git", ["-C", repo, "mktree", "--missing"], { input: `100644 blob ${ghost}\tdraft.md\n`, encoding: "utf8", timeout: 30000 });
  assert.strictEqual(mk.status, 0, mk.stderr);
  const commit = gitOk(repo, ["-c", "user.email=f2929@example.com", "-c", "user.name=f2929", "commit-tree", mk.stdout.trim(), "-m", "fixture"]);
  gitOk(repo, ["update-ref", refOf(sid, PLAN), commit]);
  for (const sub of [["show"], ["probe"]]) {
    const r = cli(repo, [...sub, "--session", sid, "--format", PLAN]);
    assert.strictEqual(r.status, 11, `${sub[0]}: a missing blob is BASELINE_FAILED (11), never no-record: ${r.out}${r.err}`);
    assert.match(r.err, READ_GUIDANCE, `${sub[0]}: the read failure points at a downstream reset`);
    assert.doesNotMatch(r.err, WRITE_GUIDANCE, `${sub[0]}: not the write-failure guidance`);
  }
});
test("probe on a healthy repo with no record exits 0", () => {
  const repo = makeRepo("probe");
  const sid = session("probe");
  const r = cli(repo, ["probe", "--session", sid, "--format", PLAN]);
  assert.strictEqual(r.status, 0, r.err);
});
caseEnd();

caseBegin("ref-write-failure-is-exit-11-with-rerun-guidance", "bin/review-baseline");
test("a locked ref (update-ref cannot write) exits 11 with the remove-the-cause-and-rerun guidance", () => {
  const repo = makeRepo("lock");
  const sid = session("lock");
  writeSent(sid, PLAN, { entries: { "draft.md": blob(repo, "v1\n") } });
  assert.strictEqual(record(repo, sid, PLAN).status, 0);
  const before = gitOk(repo, ["rev-parse", refOf(sid, PLAN)]);
  const lock = path.join(gitOk(repo, ["rev-parse", "--absolute-git-dir"]), "refs", "agents-review", sid, `${PLAN}.lock`);
  fs.writeFileSync(lock, "");
  writeSent(sid, PLAN, { entries: { "draft.md": blob(repo, "v2\n") } });
  const r = record(repo, sid, PLAN);
  fs.rmSync(lock, { force: true });
  assert.strictEqual(r.status, 11, `a failed ref write is BASELINE_FAILED (11): ${r.out}${r.err}`);
  assert.match(r.err, WRITE_GUIDANCE, "the write failure says to remove the cause and rerun the loop");
  assert.doesNotMatch(r.err, READ_GUIDANCE, "not the read-failure (downstream reset) guidance");
  assert.strictEqual(gitOk(repo, ["rev-parse", refOf(sid, PLAN)]), before, "the ref keeps the previous record");
});
caseEnd();

caseBegin("store-require-graph-excludes-loop-and-gate", "bin/lib/review-baseline/store.js");
test("store.js never loads bin/lib/codex-review-loop/ or hooks/workflow-gate/", () => {
  const seen = [];
  const orig = Module._load;
  Module._load = function load(request, parent, isMain) {
    try {
      seen.push(Module._resolveFilename(request, parent, isMain).replace(/\\/g, "/"));
    } catch {
      seen.push(String(request));
    }
    return orig.apply(this, arguments);
  };
  let store;
  try {
    for (const k of Object.keys(require.cache)) if (k.replace(/\\/g, "/").includes("/bin/lib/review-baseline/")) delete require.cache[k];
    store = require(STORE);
  } finally {
    Module._load = orig;
  }
  for (const name of ["readBaseline", "recordBaseline", "clearBaseline"]) assert.strictEqual(typeof store[name], "function", `store.js exports ${name}`);
  const bad = seen.filter((p) => /\/bin\/lib\/codex-review-loop\/|\/hooks\/workflow-gate\//.test(p));
  assert.deepStrictEqual(bad, [], "the store depends on neither the loop nor the gate");
});
caseEnd();
