"use strict";
// Tests: bin/lib/review-baseline/commands.js, bin/lib/review-baseline/diff.js, bin/lib/review-baseline/git.js, bin/lib/review-baseline/records.js
// Tags: TL2, scope:issue-specific, issue-2929, review-baseline, credential, exit-11, dropped-record, delta-input, git-plumbing
// #2929 Steps 1-8: the library behind bin/review-baseline, called in-process. git.js resolves the common
// git dir and runs plumbing with its own identity; records.js owns the sent / Dropped control files;
// diff.js renders the delta input with 20 lines of context; commands.js is each subcommand's stdout.
// TL3 gap (what this test does NOT catch):
// - the CLI's exit code 11 mapping of a BaselineError (feature-2929-review-baseline-store.js covers the CLI)
// - a real review-code-codex --scope-out file; the lines here are written by hand to its documented shape
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2929-bllib-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const ROOT = path.resolve(__dirname, "..", "..");
const lib = (name) => require(path.join(ROOT, "bin", "lib", "review-baseline", name));
const GIT = lib("git.js");
const REC = lib("records.js");
const DIFF = lib("diff.js");
const CMD = lib("commands.js");
const io = () => require(path.join(ROOT, "hooks", "workflow-state", "state-io"));
const ROUNDS = () => require(path.join(ROOT, "bin", "lib", "codex-review-loop", "review-rounds-store.js"));
const PLAN = "detail-plan";
const CODE = "security-code";

let n = 0;
const session = (tag) => {
  const sid = `f2929-lib-${tag}-${process.pid}-${++n}`;
  io().markStep(sid, "clarify_intent", "in_progress");
  return sid;
};
function gitOk(repo, args, input) {
  assert.ok(repo && repo.startsWith(TMP), `fixture repo under TMP: ${repo}`);
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 30000, input });
  assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return (r.stdout || "").trim();
}
function makeRepo(tag) {
  const repo = path.join(TMP, tag);
  gitInit(repo);
  fs.writeFileSync(path.join(repo, "README.md"), "fixture\n");
  gitOk(repo, ["add", "README.md"]);
  gitOk(repo, ["-c", "user.email=f2929@example.com", "-c", "user.name=f2929", "commit", "-q", "-m", "base"]);
  return repo;
}
const blob = (repo, text) => gitOk(repo, ["hash-object", "-w", "--stdin"], text);
const numbered = (count, edit) => Array.from({ length: count }, (_, i) => (i + 1 === edit ? `edited ${i + 1}` : `line ${i + 1}`)).join("\n") + "\n";
const thrown = (fn) => { try { fn(); } catch (e) { return e; } return assert.fail("expected a throw"); };
const RUN = "0123abcd";
// row(exit) — a schema-3 round row of run RUN written now, inside the session's current window.
const row = (format, exit, scope) => ({ schema_version: 3, format, reentry: 0, reentry_cause: "", round: 1, scope, run_id: RUN,
 fingerprint: "c".repeat(40), verdict: exit === 0 ? "APPROVED" : "NEEDS_REVISION", exit, source: "codex", at: new Date().toISOString() });
function writeRows(sid, format, lines) {
  const file = ROUNDS().files(sid, format, { forWrite: true }).record;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n");
}
const kv = (out) => Object.fromEntries(out.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const canon = (p) => fs.realpathSync.native(p).replace(/\\/g, "/").toLowerCase();

caseBegin("git-open-repo-common-dir-and-non-repo", "bin/lib/review-baseline/git.js");
test("openRepo resolves a linked worktree to the common git dir and refuses a non-repository", () => {
  const repo = makeRepo("open");
  const linked = path.join(TMP, "open-linked");
  gitOk(repo, ["worktree", "add", "-q", "-b", "side", linked]);
  assert.strictEqual(canon(GIT.openRepo(linked).gitDir), canon(path.join(repo, ".git")), "the ref lives in the main worktree's repo");
  const bare = path.join(TMP, "not-a-repo");
  fs.mkdirSync(bare);
  const prev = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = TMP;
  try {
    const e = thrown(() => GIT.openRepo(bare));
    assert.ok(e instanceof GIT.BaselineError, `a BaselineError (got ${e && e.name})`);
    assert.strictEqual(e.kind, "repo");
  } finally {
    if (prev === undefined) delete process.env.GIT_CEILING_DIRECTORIES; else process.env.GIT_CEILING_DIRECTORIES = prev;
  }
});
caseEnd();

caseBegin("git-temp-index-and-identity", "bin/lib/review-baseline/git.js");
test("withTempIndex hands a private index and removes it even on a throw; run commits as review-baseline", () => {
  let seen = null;
  const out = GIT.withTempIndex((env) => { seen = env.GIT_INDEX_FILE; assert.ok(fs.existsSync(path.dirname(seen))); return 7; });
  assert.strictEqual(out, 7, "the callback's value is returned");
  assert.strictEqual(fs.existsSync(path.dirname(seen)), false, "the temp dir is removed");
  let second = null;
  assert.throws(() => GIT.withTempIndex((env) => { second = env.GIT_INDEX_FILE; throw new Error("boom"); }), /boom/);
  assert.strictEqual(fs.existsSync(path.dirname(second)), false, "removed after a throw too");
  const repo = makeRepo("ident");
  const tree = gitOk(repo, ["mktree"], "");
  const c = GIT.run(["commit-tree", tree], { cwd: repo, input: "m\n" });
  assert.strictEqual(c.status, 0, c.err);
  const body = gitOk(repo, ["cat-file", "commit", c.out.trim()]);
  assert.match(body, /^author review-baseline <review-baseline@invalid> /m);
  assert.match(body, /^committer review-baseline <review-baseline@invalid> /m);
});
caseEnd();

caseBegin("records-sent-roundtrip-and-format", "bin/lib/review-baseline/records.js");
test("readSent: null when absent, defaults filled, a torn file or a bad format throws", () => {
  const sid = session("sent");
  assert.strictEqual(REC.readSent(sid, CODE), null);
  REC.writeSent(sid, CODE, { entries: { "a.js": "a".repeat(40) } });
  assert.deepStrictEqual(REC.readSent(sid, CODE), { entries: { "a.js": "a".repeat(40) }, modes: {}, dropped: [], withheld: [], base_tree: null, head: null });
  fs.writeFileSync(REC.sentPath(sid, CODE, { forWrite: true }), "{\"entries\":");
  assert.throws(() => REC.readSent(sid, CODE), SyntaxError, "a torn record is not read as absent");
  fs.writeFileSync(REC.sentPath(sid, CODE, { forWrite: true }), "{\"head\":\"x\"}");
  assert.throws(() => REC.readSent(sid, CODE), /no entries/);
  for (const bad of ["", "../x", "Upper", 3]) assert.throws(() => REC.readSent(sid, bad), /invalid format/, `format ${bad}`);
});
caseEnd();

caseBegin("records-dropped-lifecycle", "bin/lib/review-baseline/records.js");
test("Dropped: dedupe + sort, accept only a pending record, unreadable on a torn file, settle by what was sent", () => {
  const sid = session("drop");
  assert.strictEqual(REC.readDropped(sid, CODE).state, "none");
  REC.writeDropped(sid, CODE, { paths: ["b.js", "a.js", "b.js"], round: 2, scope: "delta" });
  const d = REC.readDropped(sid, CODE);
  assert.deepStrictEqual([d.state, d.record.paths, d.record.round, d.record.accepted_at], ["pending", ["a.js", "b.js"], 2, null]);
  assert.strictEqual(REC.acceptDropped(sid, CODE, "too big"), true);
  const a = REC.readDropped(sid, CODE);
  assert.deepStrictEqual([a.state, a.record.accept_reason], ["accepted", "too big"]);
  assert.strictEqual(REC.acceptDropped(sid, CODE, "again"), false, "an accepted record is not re-accepted");
  // accepted + nothing new dropped -> cleared; pending carried minus what this round sent, plus its own drops.
  REC.settleDropped(sid, CODE, { entries: {}, dropped: [] });
  assert.strictEqual(fs.existsSync(REC.droppedPath(sid, CODE)), false, "an accepted record clears when nothing new drops");
  REC.writeDropped(sid, CODE, { paths: ["a.js", "b.js"] });
  REC.settleDropped(sid, CODE, { entries: { "a.js": "a".repeat(40), "c.js": "c".repeat(40) }, dropped: ["c.js"] }, { round: 3, scope: "delta" });
  const s = REC.readDropped(sid, CODE);
  assert.deepStrictEqual([s.state, s.record.paths, s.record.round], ["pending", ["b.js", "c.js"], 3], "a.js was sent, c.js dropped now");
  REC.settleDropped(sid, CODE, { entries: { "b.js": "b".repeat(40), "c.js": "c".repeat(40) }, dropped: [] });
  assert.strictEqual(REC.readDropped(sid, CODE).state, "none", "every carried path sent -> record cleared");
  fs.writeFileSync(REC.droppedPath(sid, CODE, { forWrite: true }), "{torn");
  assert.strictEqual(REC.readDropped(sid, CODE).state, "unreadable");
  assert.strictEqual(REC.acceptDropped(sid, CODE, "x"), false, "an unreadable record is never accepted");
});
test("Dropped (#3373): over_limit waits until no path that can be sent is left, a carried one included", () => {
  const sid = session("over");
  const settle = (entries, dropped) => REC.settleDropped(sid, CODE, { entries, dropped }, { round: 1, scope: "full", unsendable: ["big.js"] });
  const state = () => { const { record } = REC.readDropped(sid, CODE); return `${record.paths} ${record.over_limit === true}`; };
  const states = [[{ "b.js": "1" }, ["a.js", "big.js"]], [{ "b.js": "1" }, ["big.js"]], [{ "a.js": "1" }, ["big.js"]]].map((round) => { settle(...round); return state(); });
  assert.deepStrictEqual(states,["a.js,big.js false", "a.js,big.js false", "big.js true"]);
});
caseEnd();

caseBegin("diff-blob-relabel-context-and-plan-input", "bin/lib/review-baseline/diff.js");
test("blobDiff relabels to the entry with 20 context lines; renderPlanDelta frames it; a bad oid is a write failure", () => {
  const repo = makeRepo("diff");
  const r = GIT.openRepo(repo);
  const oldOid = blob(repo, numbered(60));
  const newOid = blob(repo, numbered(60, 30));
  assert.strictEqual(DIFF.CONTEXT_LINES, 20);
  const d = DIFF.blobDiff(r, oldOid, newOid, "tests/x.sh");
  assert.match(d, /^diff --git a\/tests\/x\.sh b\/tests\/x\.sh$/m);
  assert.match(d, /^--- a\/tests\/x\.sh$/m);
  assert.match(d, /^\+\+\+ b\/tests\/x\.sh$/m);
  assert.match(d, /^@@ -10,41 \+10,41 @@/m, "20 lines either side of line 30");
  assert.ok(!d.includes(oldOid.slice(0, 12) + " "), "no raw oid left in the headers");
  assert.strictEqual(DIFF.blobDiff(r, oldOid, oldOid, "x"), "", "identical blobs give no diff");
  const text = DIFF.renderPlanDelta({ repo: r, format: PLAN, draftPath: "C:/plans/draft.md", oldOid, newOid });
  const ls = text.split("\n");
  assert.strictEqual(ls[0], `# Delta review input (${PLAN})`);
  assert.ok(ls.includes("Draft: C:/plans/draft.md (entry draft.md)"));
  assert.ok(ls.includes("```diff") && text.endsWith("```\n"), "a fenced diff block closes the input");
  assert.match(text, /^-line 30$/m);
  assert.match(text, /^\+edited 30$/m);
  assert.match(text, /^diff --git a\/draft\.md b\/draft\.md$/m);
  const e = thrown(() => DIFF.blobDiff(r, "f".repeat(40), newOid, "x"));
  assert.ok(e instanceof GIT.BaselineError);
  assert.strictEqual(e.kind, "write");
  assert.match(e.message, /delta input could not be built/);
});
caseEnd();

caseBegin("commands-sent-from-scope-out-withholds-credentials", "bin/lib/review-baseline/commands.js");
test("sent-from-scope-out keeps WITHHELD / DROPPED paths out of the entries and the recorded tree", () => {
  const repo = makeRepo("so");
  const sid = session("so");
  const a = blob(repo, "a\n");
  const s = blob(repo, "s\n");
  const secret = blob(repo, "TOKEN=example\n");
  const head = gitOk(repo, ["rev-parse", "HEAD"]);
  const so = path.join(TMP, `so-${n}.txt`);
  fs.writeFileSync(so, [`ADOPTED\tsrc/a.js\t${a}`, `CP_ADOPTED\tbin/run\t${s}\t100755`, `WITHHELD\t.env\t${secret}`,
    "DROPPED\tbig/huge.js", `HEAD\t${head}`, "BASE_TREE\tnot-an-oid", ""].join("\n"));
  const out = CMD["sent-from-scope-out"]({ session: sid, format: CODE, repo, "scope-out": so });
  assert.deepStrictEqual(kv(out), { entries: "2", dropped: "1" });
  const sent = REC.readSent(sid, CODE);
  assert.deepStrictEqual(sent.entries, { "src/a.js": a, "bin/run": s });
  assert.deepStrictEqual([sent.modes, sent.withheld, sent.dropped], [{ "bin/run": "100755" }, [".env"], ["big/huge.js"]]);
  assert.deepStrictEqual([sent.head, sent.base_tree], [head, null], "a malformed BASE_TREE line is ignored");
  const rec = kv(CMD.record({ session: sid, format: CODE, repo }));
  assert.strictEqual(rec.recorded, "1");
  const shown = CMD.show({ session: sid, format: CODE, repo });
  assert.deepStrictEqual(shown.split("\n").sort(), [`bin/run\t${s}`, `src/a.js\t${a}`]);
  assert.ok(!shown.includes(".env") && !shown.includes(secret), "the credential is never recorded");
  assert.strictEqual(gitOk(repo, ["cat-file", "-p", `${rec.commit}^{tree}:bin`]).split(/\s/)[0], "100755", "the mode is kept");
  assert.deepStrictEqual(CMD["dropped-show"]({ session: sid, format: CODE }).split("\n"), ["state=pending", "path=big/huge.js"]);
  assert.strictEqual(REC.readSent(sid, CODE), null, "the sent record is consumed by record");
  fs.writeFileSync(so, "ADOPTED\tsrc/b.js\n");
  const e = thrown(() => CMD["sent-from-scope-out"]({ session: sid, format: CODE, repo, "scope-out": so }));
  assert.deepStrictEqual([e.kind, /ADOPTED without an oid/.test(e.message)], ["write", true]);
  assert.strictEqual(thrown(() => CMD["sent-from-scope-out"]({ session: sid, format: CODE, repo })).usage, true);
});
caseEnd();

caseBegin("commands-scope-plan-transitions-and-read-failures", "bin/lib/review-baseline/commands.js");
test("scope: full without a record, unchanged with the last exit, delta after an edit, read failures carry the reset hint", () => {
  const repo = makeRepo("scope");
  const sid = session("scope");
  const draft = path.join(TMP, `draft-${n}.md`);
  fs.writeFileSync(draft, numbered(40));
  const o = { session: sid, format: PLAN, repo, draft };
  assert.deepStrictEqual(kv(CMD.scope(o)), { scope: "full", recorded: "0", last_exit: "", tree: "", head: "" });
  // An unreadable round record (here a directory in its place, EISDIR) is a read failure, never "no rows".
  const rowsFile = ROUNDS().files(sid, PLAN, { forWrite: true }).record;
  fs.mkdirSync(rowsFile, { recursive: true });
  const torn = thrown(() => CMD.scope(o));
  assert.deepStrictEqual([torn.kind, /round record of detail-plan cannot be read/.test(torn.message), /downstream reset/.test(torn.message)],
    ["read", true, true], torn.message);
  fs.rmSync(rowsFile, { recursive: true, force: true });
  fs.writeFileSync(rowsFile, "");
  assert.strictEqual(CMD["render-plan-delta"](o), "", "without --out only the sent record is written");
  assert.strictEqual(kv(CMD.record(Object.assign({ "run-id": RUN }, o))).recorded, "1");
  const noRows = thrown(() => CMD.scope(o));
  assert.deepStrictEqual([noRows.kind, /round record has no row/.test(noRows.message)], ["read", true]);
  writeRows(sid, PLAN, [row(PLAN, 1, "full")]);
  const u = kv(CMD.scope(o));
  assert.deepStrictEqual([u.scope, u.recorded, u.last_exit, u.head], ["unchanged", "1", "1", gitOk(repo, ["rev-parse", "HEAD"])]);
  assert.match(u.tree, /^[0-9a-f]{40,64}$/);
  fs.writeFileSync(draft, numbered(40, 12));
  assert.strictEqual(kv(CMD.scope(o)).scope, "delta", "an edited draft after a failing round is a delta");
  const outFile = path.join(TMP, `delta-${n}.md`);
  assert.strictEqual(CMD["render-plan-delta"](Object.assign({ out: outFile }, o)), `delta_input=${outFile}`);
  const delta = fs.readFileSync(outFile, "utf8");
  assert.match(delta, /^-line 12$/m);
  assert.match(delta, /^\+edited 12$/m);
  assert.ok(delta.includes(`Draft: ${draft.replace(/\\/g, "/")} (entry draft.md)`));
  const ct = CMD["confirm-target"](o).split("\n");
  assert.strictEqual(ct[0], "recorded=1");
  assert.ok(ct.includes("+edited 12"), "confirm-target shows the change since the record");
});
caseEnd();

caseBegin("commands-confirm-target-and-dropped-write", "bin/lib/review-baseline/commands.js");
test("confirm-target: recorded=0 off a repository or without a record; dropped-write carries pending paths only", () => {
  const sid = session("ct");
  const bare = path.join(TMP, "ct-not-a-repo");
  fs.mkdirSync(bare);
  const prev = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = TMP;
  try {
    assert.strictEqual(CMD["confirm-target"]({ session: sid, format: CODE, repo: bare }), "recorded=0");
  } finally {
    if (prev === undefined) delete process.env.GIT_CEILING_DIRECTORIES; else process.env.GIT_CEILING_DIRECTORIES = prev;
  }
  const repo = makeRepo("ct");
  assert.strictEqual(CMD["confirm-target"]({ session: sid, format: CODE, repo }), "recorded=0");
  const w = (paths) => CMD["dropped-write"]({ session: sid, format: CODE, paths, round: "2", scope: "delta" });
  assert.strictEqual(w("b.js, a.js"), "dropped=2");
  w("c.js");
  assert.deepStrictEqual(CMD["dropped-show"]({ session: sid, format: CODE }).split("\n"), ["state=pending", "path=a.js", "path=b.js", "path=c.js"]);
  assert.strictEqual(CMD["dropped-accept"]({ session: sid, format: CODE, reason: "r" }), "accepted=1");
  assert.strictEqual(CMD["dropped-accept"]({ session: sid, format: CODE, reason: "r" }), "accepted=0");
  w("d.js");
  assert.deepStrictEqual(CMD["dropped-show"]({ session: sid, format: CODE }).split("\n"), ["state=pending", "path=d.js"], "an accepted record is not carried");
  assert.throws(() => w(" , "), /at least one path/);
});
caseEnd();

caseBegin("commands-dropped-write-changed-keeps-a-comma-path-whole", "bin/lib/review-baseline/commands.js");
test("dropped-write --changed records a path with a comma as one path, also when carried by a second call", () => {
  const repo = makeRepo("comma");
  const sid = session("comma");
  const edit = (name) => { fs.writeFileSync(path.join(repo, name), `${name}\n`); gitOk(repo, ["add", "--", name]); };
  const commit = () => gitOk(repo, ["-c", "user.email=f2929@example.com", "-c", "user.name=f2929", "commit", "-q", "-m", "edit"]);
  const o = { session: sid, format: CODE, repo };
  REC.writeSent(sid, CODE, { entries: { "README.md": gitOk(repo, ["rev-parse", "HEAD:README.md"]) }, head: gitOk(repo, ["rev-parse", "HEAD"]) });
  assert.strictEqual(kv(CMD.record(Object.assign({ "run-id": RUN }, o))).recorded, "1");
  const drop = () => CMD["dropped-write"](Object.assign({ changed: true, round: "3", scope: "extra-delta" }, o));
  edit("a,b.js");
  commit();
  assert.strictEqual(drop(), "dropped=1");
  assert.deepStrictEqual(CMD["dropped-show"](o).split("\n"), ["state=pending", "path=a,b.js"]);
  edit("c.js");
  commit();
  assert.strictEqual(drop(), "dropped=2");
  assert.deepStrictEqual(CMD["dropped-show"](o).split("\n"), ["state=pending", "path=a,b.js", "path=c.js"]);
});
caseEnd();
