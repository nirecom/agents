"use strict";
// tests/bin/fix-3229-reproduction-evidence.js
// Tests: bin/workflow/reproduction-evidence, hooks/lib/run-tests-completion-note.js, bin/worker-dispatch/workers/commit-push/pr.js
// Tags: TL2, fix-3229, reproduction-evidence, waiver, disclosure, gh-stub, fail-closed, workflow-state, timeout, scope:issue-specific, pwsh-not-required
// #3229 D4 (plan S9): `run` executes the reproduction script itself and records it bound to the
// write_code updated_seq and the HEAD + worktree diff hash; `check` passes only while both still
// match, or with a waiver whose `Unverified reproduction:` line is in the open PR body; `disclose`
// adds that line once and never removes it. The waiver goes through the real sentinel handler.
// Assumed interface: `run --timeout <seconds>` overrides the script timeout (S9 "with a timeout").
// TL3 gap: a real GitHub PR edit is not exercised.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../lib/worktree-leftover-fixture");
const { makeGh3229Stub } = require("../lib/fix-3229-gh-stub");

const CLI_REL = "bin/workflow/reproduction-evidence";
const NOTE_REL = "hooks/lib/run-tests-completion-note.js";
const HANDLER_REL = "hooks/workflow-mark/reproduction-waive-handler.js";
const restore = isolate();
delete process.env.CLAUDE_PROJECT_DIR;
const BASE = F.makeBase("f3229re-");
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(BASE, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
process.chdir(os.tmpdir());
process.on("exit", () => { restore(); fs.rmSync(BASE, { recursive: true, force: true }); });
const PLANS = process.env.WORKFLOW_PLANS_DIR;
const GH = makeGh3229Stub(path.join(BASE, "stub"));
const REASON = "no lab hardware to reproduce the crash";
const LINE = `Unverified reproduction: ${REASON}`;

let n = 0;
// session(branch, signal): a fresh repo (origin on github) and a session in it with write_code complete.
function session(branch = "fix/3229-repro", signal) {
  const tag = `s3229re-${++n}`;
  const repo = F.makeRepo(path.join(BASE, tag));
  F.git(["-C", repo, "remote", "add", "origin", "https://github.com/example/repo.git"]);
  fs.writeFileSync(path.join(repo, "app.js"), "module.exports = 1;\n");
  F.git(["-C", repo, "add", "app.js"]);
  F.git(["-C", repo, "commit", "-q", "--no-verify", "-m", "app"]);
  const SIO = F.io();
  SIO.writeState(tag, SIO.createInitialState(tag, { cwd: repo, git_branch: branch }));
  const ev = [
    { kind: "step_status", step: "write_code", status: "in_progress" },
    { kind: "step_status", step: "write_code", status: "complete" },
  ];
  if (signal) ev.push({ kind: "step_annotation", step: "branching_complete", key: "bugfix_signal", value: signal });
  SIO.appendEvents(tag, ev.map((e) => Object.assign({ provenance: "observed", origin: "fix-3229-test" }, e)));
  return { sid: tag, repo };
}
// script(s, exitCode): a reproduction script that leaves a side effect only a real run produces.
function script(s, exitCode = 3) {
  const marker = path.join(BASE, `${s.sid}-ran`).replace(/\\/g, "/");
  const p = path.join(BASE, `${s.sid}-repro.sh`);
  fs.writeFileSync(p, `#!/usr/bin/env bash\n# repro for ${s.sid}\necho REPRO-STDOUT-${s.sid}\necho REPRO-STDERR-${s.sid} >&2\necho ran >> "${marker}"\nexit ${exitCode}\n`);
  return { path: p, marker };
}
function cli(s, args, gh = {}) {
  if (!fs.existsSync(F.rel(CLI_REL))) throw new Error(`NOT YET IMPLEMENTED: ${CLI_REL} does not exist`);
  // Called from outside the repo, and gh knows the PR only in it: the session's checkout decides, not the caller's cwd.
  const env = GH.env(Object.assign({ prCwd: s.repo }, gh));
  const r = F.runNode([F.rel(CLI_REL), ...args], { cwd: BASE, env, timeout: 90000 });
  return { r, env, show: `rc=${r.rc} out=${r.out.trim().slice(0, 600)} err=${r.err.trim().slice(0, 600)}` };
}
const run = (s, p, gh) => cli(s, ["run", "--session", s.sid, "--script", p], gh);
const check = (s, gh) => cli(s, ["check", "--session", s.sid], gh);
const recordFile = (s) => path.join(PLANS, `${s.sid}-reproduction-evidence.md`);
function waive(s, reason = REASON) {
  const handle = F.need(HANDLER_REL, "handle");
  const msgs = [];
  const unapplied = [];
  const handled = handle({
    cmd: `echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: ${reason}>>"`, sessionId: s.sid, repoCwd: s.repo, toolCwd: s.repo,
    pushMessage: (m) => msgs.push(m), pushUnapplied: (m) => unapplied.push(m),
  });
  assert.ok(handled === true && unapplied.length === 0, `waiver applied: ${JSON.stringify({ handled, msgs, unapplied })}`);
}
const touchWriteCode = (s) => F.io().appendEvents(s.sid, [
  { kind: "step_status", step: "write_code", status: "in_progress", provenance: "observed", origin: "fix-3229-test" },
  { kind: "step_status", step: "write_code", status: "complete", provenance: "observed", origin: "fix-3229-test" },
]);
const count = (text, sub) => text.split(sub).length - 1;

caseBegin("run executes the script itself and records body, output, exit code, HEAD and seq", "bin/workflow/reproduction-evidence");
test("S9: run -> record file with script body, stdout, stderr, exit code, HEAD, write_code updated_seq", () => {
  const s = session();
  const sc = script(s, 3);
  const t = run(s, sc.path);
  assert.equal(t.r.rc, 0, `the output is recorded, not judged: ${t.show}`);
  assert.ok(fs.existsSync(sc.marker), `the CLI ran the script: ${t.show}`);
  assert.ok(fs.existsSync(recordFile(s)), `record at <WORKFLOW_PLANS_DIR>/<sid>-reproduction-evidence.md: ${t.show}`);
  const rec = fs.readFileSync(recordFile(s), "utf8");
  const head = F.git(["-C", s.repo, "rev-parse", "HEAD"]).trim();
  const seq = F.io().readState(s.sid).steps.write_code.updated_seq;
  assert.ok(rec.includes(`# repro for ${s.sid}`), "script body recorded");
  assert.ok(rec.includes(`REPRO-STDOUT-${s.sid}`), "stdout recorded");
  assert.ok(rec.includes(`REPRO-STDERR-${s.sid}`), "stderr recorded");
  assert.match(rec, /exit[ _-]?code\W{0,6}3\b/i, "exit code recorded");
  assert.ok(rec.includes(head), "HEAD recorded");
  assert.ok(Number.isInteger(seq) && new RegExp(`updated_seq\\W{0,6}${seq}\\b`).test(rec), `write_code updated_seq ${seq} recorded`);
  assert.match(rec, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, "start / end time recorded");
});
caseEnd();

caseBegin("run has no way to pass output in", "bin/workflow/reproduction-evidence");
test("S9: run without --script, or with an output flag, is refused and records nothing", () => {
  const s = session();
  const outFile = path.join(BASE, `${s.sid}-out.txt`);
  fs.writeFileSync(outFile, "fixed\n");
  for (const args of [["run", "--session", s.sid], ["run", "--session", s.sid, "--output", outFile],
    ["run", "--session", s.sid, "--stdout", outFile]]) {
    const t = cli(s, args);
    assert.notEqual(t.r.rc, 0, `${args.join(" ")}: ${t.show}`);
  }
  assert.ok(!fs.existsSync(recordFile(s)), "no record written");
});
caseEnd();

caseBegin("check passes on a fresh record and fails once the code moves", "bin/workflow/reproduction-evidence");
test("S9: check 0 after run; non-zero after a worktree edit, a new commit, or a write_code re-completion", () => {
  const variants = {
    "worktree edit": (s) => fs.writeFileSync(path.join(s.repo, "app.js"), "module.exports = 2;\n"),
    "new commit": (s) => {
      fs.writeFileSync(path.join(s.repo, "app.js"), "module.exports = 3;\n");
      F.git(["-C", s.repo, "commit", "-q", "--no-verify", "-am", "more"]);
    },
    "write_code updated_seq moved": (s) => touchWriteCode(s),
  };
  for (const [label, mutate] of Object.entries(variants)) {
    const s = session();
    const t = run(s, script(s, 0).path);
    assert.equal(t.r.rc, 0, `${label}: run: ${t.show}`);
    const c0 = check(s);
    assert.equal(c0.r.rc, 0, `${label}: check right after run: ${c0.show}`);
    mutate(s);
    const c1 = check(s);
    assert.notEqual(c1.r.rc, 0, `${label}: check after the change: ${c1.show}`);
    const again = run(s, script(s, 0).path);
    assert.equal(again.r.rc, 0, `${label}: re-run: ${again.show}`);
    assert.equal(check(s).r.rc, 0, `${label}: check after a fresh run`);
  }
});
caseEnd();

caseBegin("check refuses a bugfix session with neither record nor waiver", "bin/workflow/reproduction-evidence");
test("S9: fix/* branch, feature + bugfix, feature + unknown and feature + no signal all need evidence", () => {
  for (const [branch, signal] of [["fix/3229-none", undefined], ["feature/3229-bug", "bugfix"],
    ["feature/3229-unknown", "unknown"], ["feature/3229-nosignal", undefined]]) {
    const s = session(branch, signal);
    const c = check(s);
    assert.notEqual(c.r.rc, 0, `${branch}/${signal}: ${c.show}`);
  }
});
caseEnd();

caseBegin("check passes a non-bugfix session without evidence", "bin/workflow/reproduction-evidence");
test("S9: feature branch + not-bugfix is out of scope", () => {
  const s = session("feature/3229-plain", "not-bugfix");
  const c = check(s);
  assert.equal(c.r.rc, 0, c.show);
});
caseEnd();

// Rows: label, PR state, body has the line, want rc 0.
caseBegin("check with a waiver needs the disclosure line in an open PR", "bin/workflow/reproduction-evidence");
test("S9: waiver + no PR / PR with line -> 0; PR without line or unreadable -> non-zero", () => {
  const rows = [
    ["no PR yet", "NONE", false, true],
    ["open PR carries the line", "OPEN", true, true],
    ["open PR lacks the line", "OPEN", false, false],
    ["PR body unreadable", "FAIL", false, false],
  ];
  for (const [label, prState, withLine, ok] of rows) {
    const s = session();
    waive(s);
    const c = check(s, { prState, prBody: `## Summary\n\nfix\n${withLine ? `\n- ${LINE}\n` : ""}` });
    if (ok) assert.equal(c.r.rc, 0, `${label}: ${c.show}`);
    else assert.notEqual(c.r.rc, 0, `${label}: ${c.show}`);
  }
});
caseEnd();

caseBegin("the completion note carries the waiver line", "hooks/lib/run-tests-completion-note.js");
test("S9: readCompletionNote returns `Unverified reproduction: <reason>` once a waiver is recorded", () => {
  const { readCompletionNote } = require(F.rel(NOTE_REL));
  const s = session();
  // A green run_tests, as when the PR is created: only the waiver can add a line.
  F.io().appendEvents(s.sid, [
    { kind: "step_status", step: "run_tests", status: "in_progress" },
    { kind: "step_annotation", step: "run_tests", key: "run_outcome", value: "pass" },
    { kind: "step_status", step: "run_tests", status: "complete" },
  ].map((e) => Object.assign({ provenance: "observed", origin: "fix-3229-test" }, e)));
  const before = readCompletionNote(s.sid);
  assert.ok(before === null || !String(before).includes("Unverified reproduction:"), `no line before the waiver: ${before}`);
  waive(s);
  const note = readCompletionNote(s.sid);
  assert.ok(typeof note === "string" && note.includes(LINE), `note: ${JSON.stringify(note)}`);
  assert.equal(count(note, "Unverified reproduction:"), 1, "one line");
  assert.ok(note.split("\n").some((l) => /^- Unverified reproduction: /.test(l)), `same shape as "- Unverified tests:": ${note}`);
});
caseEnd();

caseBegin("a PR created after the waiver carries the line", "bin/worker-dispatch/workers/commit-push/pr.js");
test("S9: prBody of the commit-push worker appends `Unverified reproduction: <reason>` once after a waiver", () => {
  const pr = require(F.rel("bin/worker-dispatch/workers/commit-push/pr.js"));
  const s = session();
  F.io().appendEvents(s.sid, [
    { kind: "step_status", step: "run_tests", status: "in_progress" },
    { kind: "step_annotation", step: "run_tests", key: "run_outcome", value: "pass" },
    { kind: "step_status", step: "run_tests", status: "complete" },
  ].map((e) => Object.assign({ provenance: "observed", origin: "fix-3229-test" }, e)));
  const payload = { session_id: s.sid, branch: "fix/3229-repro", commit_message: "fix(#3229): repro", pr_body_template: "## Summary\n\nfix\n" };
  assert.equal(count(pr.prBody(payload), "Unverified reproduction:"), 0, "no line before the waiver");
  waive(s);
  const body = pr.prBody(payload);
  assert.equal(count(body, LINE), 1, `the created PR body carries the line once: ${body}`);
  assert.ok(body.includes("## Summary"), `the template is kept: ${body}`);
});
caseEnd();

caseBegin("run cuts a script that never exits", "bin/workflow/reproduction-evidence");
test("S9: run kills a hung script at its timeout, and records the timeout with the output before the cut", () => {
  const s = session();
  const marker = path.join(BASE, `${s.sid}-hung-started`).replace(/\\/g, "/");
  const p = path.join(BASE, `${s.sid}-hung.sh`);
  fs.writeFileSync(p, `#!/usr/bin/env bash\necho started >> "${marker}"\necho HUNG-STDOUT-${s.sid}\nwhile :; do sleep 1; done\n`);
  const started = Date.now();
  // A short CLI timeout keeps the case fast; the CLI default must also cut it below the 90 s spawn cap.
  const t = cli(s, ["run", "--session", s.sid, "--script", p, "--timeout", "3"]);
  const took = Date.now() - started;
  assert.ok(fs.existsSync(marker), `the CLI started the script: ${t.show}`);
  assert.notEqual(t.r.rc, null, `the CLI itself returned (not killed by the test's spawn timeout): ${t.show}`);
  assert.ok(took < 60000, `the hung script was cut well before the spawn cap (${took} ms): ${t.show}`);
  assert.ok(fs.existsSync(recordFile(s)), `the cut run is still recorded: ${t.show}`);
  const rec = fs.readFileSync(recordFile(s), "utf8");
  assert.match(rec, /time(d[ _-]?)?out|exit[ _-]?code\W{0,6}124\b/i, `the record shows the timeout: ${rec.slice(0, 600)}`);
  assert.ok(rec.includes(`HUNG-STDOUT-${s.sid}`), "the output before the cut is recorded");
});
caseEnd();

caseBegin("disclose adds the line once and never removes it", "bin/workflow/reproduction-evidence");
test("S9: disclose edits the open PR body once, is idempotent, and keeps the line after a later run", () => {
  const s = session();
  waive(s);
  const body0 = "## Summary\n\nfix the crash\n\nCloses #3229\n";
  const gh = { prState: "OPEN", prBody: body0 };
  const d1 = cli(s, ["disclose", "--session", s.sid], gh);
  assert.equal(d1.r.rc, 0, d1.show);
  const after1 = GH.body(d1.env);
  assert.ok(after1.includes(body0.trim()), `original body kept: ${after1}`);
  assert.equal(count(after1, LINE), 1, `line added once: ${after1}`);
  assert.deepEqual(GH.calls(d1.env).filter((a) => a[1] === "edit").map((a) => a[2]), ["42"], "one edit, of the PR that was read");
  const d2 = cli(s, ["disclose", "--session", s.sid], { prState: "OPEN", prBody: after1 });
  assert.equal(d2.r.rc, 0, d2.show);
  assert.equal(GH.body(d2.env), after1, "second disclose leaves the body unchanged");
  assert.deepEqual(GH.calls(d2.env).filter((a) => a[0] === "pr" && a[1] === "edit"), [], "no edit when the line is there");
  assert.equal(check(s, { prState: "OPEN", prBody: after1 }).r.rc, 0, "check passes once disclosed");
  run(s, script(s, 0).path);
  const d3 = cli(s, ["disclose", "--session", s.sid], { prState: "OPEN", prBody: after1 });
  assert.equal(count(GH.body(d3.env), LINE), 1, "a later run never removes the line");
});
caseEnd();

caseBegin("disclose without an open PR edits nothing", "bin/workflow/reproduction-evidence");
test("S9: no PR -> no gh pr edit call", () => {
  const s = session();
  waive(s);
  const d = cli(s, ["disclose", "--session", s.sid], { prState: "NONE" });
  assert.deepEqual(GH.calls(d.env).filter((a) => a[0] === "pr" && a[1] === "edit"), [], d.show);
});
caseEnd();

// --- the exit code of the last run decides (detail Steps 1 and 13) ---
const TIMEOUT_RE = /\btimed?[ -]?out\b/i;
const EXIT_RE = /exit[ _-]?code|exited/i;
// refused(c, label, ...res): check stopped, its reason matches every pattern and still names both ways out.
function refused(c, label, ...res) {
  assert.notEqual(c.r.rc, 0, `${label}: ${c.show}`);
  const text = c.r.out + c.r.err;
  for (const re of res) assert.match(text, re, `${label}: ${c.show}`);
  assert.match(text, /reproduction-evidence run/, `${label}: the re-run way out: ${c.show}`);
  assert.match(text, /reproduction-evidence\.waive|REPRODUCTION_UNVERIFIED_ACCEPTED/,`${label}: the waiver way out: ${c.show}`);
}
// rewriteExit(s, exitCode): the record stays bound to the code; only its exit code is replaced (undefined drops it).
function rewriteExit(s, exitCode) {
  const value = Object.assign({}, F.io().readState(s.sid).steps.write_code.reproduction_evidence);
  delete value.exit_code;
  if (exitCode !== undefined) value.exit_code = exitCode;
  F.io().appendEvents(s.sid, [{ kind: "step_annotation", step: "write_code", key: "reproduction_evidence", value,
    provenance: "observed", origin: "fix-3229-test" }]);
}

caseBegin("check stops on a failed run and names its exit code", "bin/workflow/reproduction-evidence");
test("exit 1 stops with the exit code in the reason", () => {
  const s = session();
  assert.equal(run(s, script(s, 1).path).r.rc, 0, "the run itself is recorded");
  refused(check(s), "exit 1", EXIT_RE, /\b1\b/);
});
test("a run cut by its timeout (124) stops and is called a timeout", () => {
  const s = session();
  const p = path.join(BASE, `${s.sid}-slow.sh`);
  fs.writeFileSync(p, "#!/usr/bin/env bash\nwhile :; do sleep 1; done\n");
  assert.equal(cli(s, ["run", "--session", s.sid, "--script", p, "--timeout", "1"]).r.rc, 0, "the cut run is recorded");
  assert.equal(F.io().readState(s.sid).steps.write_code.reproduction_evidence.exit_code, 124, "fixture: recorded as 124");
  refused(check(s), "timeout", TIMEOUT_RE);
});
caseEnd();

caseBegin("check stops on a record whose exit code cannot be read", "bin/workflow/reproduction-evidence");
test("a missing, string, null or fractional exit code stops with the exit code named as unreadable", () => {
  const s = session();
  assert.equal(run(s, script(s, 0).path).r.rc, 0);
  assert.equal(check(s).r.rc, 0, "control: the untouched record passes");
  for (const [label, v] of [["missing", undefined], ["string", "0"], ["empty string", ""], ["null", null], ["fraction", 0.5]]) {
    rewriteExit(s, v);
    refused(check(s), label, EXIT_RE);
  }
});
caseEnd();

caseBegin("only the last run counts", "bin/workflow/reproduction-evidence");
test("failure then success passes; success then failure stops", () => {
  const s = session();
  run(s, script(s, 1).path);
  run(s, script(s, 0).path);
  const c = check(s);
  assert.equal(c.r.rc, 0, `failure then success: ${c.show}`);
  run(s, script(s, 5).path);
  refused(check(s), "success then failure", EXIT_RE, /\b5\b/);
});
caseEnd();

caseBegin("a failed run with a waiver goes the waiver way", "bin/workflow/reproduction-evidence");
test("without the line in the open PR it stops for the disclosure; with the line it passes as waived", () => {
  const s = session();
  run(s, script(s, 1).path);
  waive(s);
  const without = check(s, { prState: "OPEN", prBody: "## Summary\n\nfix\n" });
  assert.notEqual(without.r.rc, 0, without.show);
  const withLine = check(s, { prState: "OPEN", prBody: `## Summary\n\nfix\n\n- ${LINE}\n` });
  assert.equal(withLine.r.rc, 0, withLine.show);
  assert.match(withLine.r.out, /REPRODUCTION=waived/, withLine.show);
});
caseEnd();

caseBegin("a waiver on a remote that is neither GitHub nor GitLab stops", "bin/workflow/reproduction-evidence");
test("the waiver cannot be disclosed there; the reason offers a recorded run, and a recorded run passes", () => {
  const s = session();
  F.git(["-C", s.repo, "remote", "set-url", "origin", "https://git.example.org/example/repo.git"]);
  waive(s);
  const c = check(s, { prState: "OPEN", prBody: `- ${LINE}\n` });
  assert.notEqual(c.r.rc, 0, c.show);
  assert.match(c.r.out + c.r.err, /reproduction run|reproduction-evidence run/i, c.show);
  assert.deepEqual(GH.calls(c.env), [], `no forge is asked: ${c.show}`);
  run(s, script(s, 0).path);
  const ok = check(s);
  assert.equal(ok.r.rc, 0, ok.show);
});
caseEnd();
