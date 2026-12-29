#!/usr/bin/env node
"use strict";
// Tests: bin/lib/codex-review-loop/held-guidance.js, hooks/workflow-state/reentry/changed-files.js, bin/workflow/lib/next-step/reentry-note-prompt.js, bin/workflow/record-reentry-note, bin/lib/codex-review-loop/review-rounds-store.js
// Tags: TL2, step-reentry, reentry-limit, held-guidance, reentry-note, review-rounds, git-fixture, table-driven, scope:issue-specific, pwsh-not-required, issue-3193, recorded-head, issue-3325
// #3267 S10 / S10a: the guidance a held step gives (exits as ready echo lines, changes since the last
// review, a one-line warning, the note recorded after the anchor or "not recorded"), the prompt to
// record a note, the record-reentry-note CLI, and the open_high / head fields appendRow keeps.

// TL3 gap: a real session reaching the limit through the review wrappers is not exercised; the store,
// next-step library and CLI run directly on fixture states and a fixture git repo.

// Assumed interfaces (the plan fixes none; write-code follows them): heldGuidance({sid, step, repo})
// -> string (or lines); changedSince(repo, head) -> repo-relative paths; reentryNotePrompt(state, step)
// -> one line or null / ""; a review_security row of the security-code record carries head and open_high.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
// lang-check: ignore -- regexes below match Japanese wording in the guidance under test.
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "t3267-held-"));
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); restore(); });

const F = require("../hooks/feature-2852-reset-allowance/fixture.js");
const { seedManifest } = require("../lib/review-scope-fixture.js");
const GUIDANCE = "bin/lib/codex-review-loop/held-guidance.js";
const CHANGED = "hooks/workflow-state/reentry/changed-files.js";
const PROMPT = "bin/workflow/lib/next-step/reentry-note-prompt.js";
const STORE = "bin/lib/codex-review-loop/review-rounds-store.js";
const NOTE_CLI = path.join(F.ROOT, "bin", "workflow", "record-reentry-note");
const STEP = "review_security";
const FORMAT = "security-code";

// ---- fixture helpers ----------------------------------------------------------------------
const git = (repo, args) => {
  const r = spawnSync("git", ["-C", repo, "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", ...args],
    { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
};
let repoN = 0;
// repo() — a fixture repo with one commit (a.txt, b.txt); returns { dir, head }.
function repo() {
  const dir = path.join(TMP, `repo-${++repoN}`);
  fs.mkdirSync(dir);
  gitInit(dir);
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  fs.writeFileSync(path.join(dir, "b.txt"), "b\n");
  git(dir, ["add", "a.txt", "b.txt"]);
  git(dir, ["commit", "-q", "-m", "base"]);
  return { dir: F.fwd(dir), head: git(dir, ["rev-parse", "HEAD"]) };
}

const tag = { provenance: "declared", origin: "fixture-3267" };
let trig = 0;
const re = (step, extra) => Object.assign({ kind: "step_reentry", step, cause: "reset", trigger_id: `reset:${++trig}` }, tag, extra || {});
const approve = (step) => Object.assign({ kind: "reentry_approval", step, reason: `step=${step} kind=reentry-approval over-limit fixture` }, tag);
const noteEv = (step, cause, searched) => Object.assign({ kind: "reentry_note", step, cause, searched }, tag);

let sidN = 0;
// session(extra) — a session standing at review_security with `extra` appended after the steps.
function session(extra) {
  const sid = `t3267-held-${++sidN}-${process.pid}`;
  F.seed(sid, [...F.history(STEP, []), ...extra]);
  F.writeIntent(sid);
  return sid;
}
// row(sid, fields) — writes one security-code review row as the store would hold it.
function row(sid, fields) {
  const f = F.need(STORE).files(sid, FORMAT, { forWrite: true });
  const r = Object.assign({ schema_version: 2, format: FORMAT, reentry: 3, reentry_cause: "reset", round: 1,
    state_sid: sid, event_seq: 1, fingerprint: "fp-1", fingerprint_changed: null, verdict: "CHANGES", exit: 1,
    source: "codex", run_id: `run-${sid}`, writer_sid: sid, at: F.isoAt(1) }, fields);
  fs.appendFileSync(f.record, JSON.stringify(r) + "\n");
}
const text = (out) => (Array.isArray(out) ? out.join("\n") : String(out == null ? "" : out));
const guidance = (sid, repoDir) => text(F.need(GUIDANCE, "heldGuidance")({ sid, step: STEP, repo: repoDir }));
const NOT_RECORDED = /未記入|not recorded|none recorded|no reentry note|unrecorded/i;
const EXIT_ECHO = /echo "<<WORKFLOW_REENTRY_APPROVED_review_security: step=review_security kind=reentry-approval/;

// ---- changedSince -------------------------------------------------------------------------
caseBegin("changed-since-unions-diff-and-untracked", "hooks/workflow-state/reentry/changed-files.js");
test("changedSince lists files committed after head, uncommitted edits and untracked files; ignored ones stay out", () => {
  const changedSince = F.need(CHANGED, "changedSince");
  const r = repo();
  fs.writeFileSync(path.join(r.dir, "c.txt"), "c\n");
  git(r.dir, ["add", "c.txt"]);
  git(r.dir, ["commit", "-q", "-m", "after head"]);
  fs.writeFileSync(path.join(r.dir, "a.txt"), "a changed\n");
  fs.writeFileSync(path.join(r.dir, "new.txt"), "untracked\n");
  fs.writeFileSync(path.join(r.dir, ".git", "info", "exclude"), "ignored.txt\n");
  fs.writeFileSync(path.join(r.dir, "ignored.txt"), "ignored\n");
  const got = changedSince(r.dir, r.head).map(F.fwd).sort();
  assert.deepStrictEqual(got, ["a.txt", "c.txt", "new.txt"], "committed + uncommitted + untracked, no ignored, no unchanged b.txt");
});
caseEnd();

caseBegin("changed-since-nothing-changed-is-empty", "hooks/workflow-state/reentry/changed-files.js");
test("changedSince on a clean repo at head answers an empty list", () => {
  const changedSince = F.need(CHANGED, "changedSince");
  const r = repo();
  assert.deepStrictEqual(changedSince(r.dir, r.head), []);
});
caseEnd();

// ---- held guidance ------------------------------------------------------------------------
caseBegin("guidance-review-security-with-head", "bin/lib/codex-review-loop/held-guidance.js");
test("a row with head and open_high: the exit echo, the changed files, the open HIGH count, the warning", () => {
  const r = repo();
  const sid = session([re(STEP), re(STEP), re(STEP)]);
  row(sid, { head: r.head, open_high: 2 });
  fs.writeFileSync(path.join(r.dir, "a.txt"), "edited after the review\n");
  fs.writeFileSync(path.join(r.dir, "fresh.txt"), "new after the review\n");
  const out = guidance(sid, r.dir);
  assert.match(out, EXIT_ECHO, `the reentry-approval exit as a ready echo line:\n${out}`);
  for (const p of ["a.txt", "fresh.txt"]) assert.ok(out.includes(p), `changed file ${p} listed:\n${out}`);
  assert.ok(!/\bb\.txt\b/.test(out), `an unchanged file is not listed:\n${out}`);
  assert.match(out, /HIGH[^\n]*\b2\b|\b2\b[^\n]*HIGH/i, `the open HIGH count 2 of the last row:\n${out}`);
  assert.match(out, /unreviewed|review していない|not been reviewed|not reviewed/i, `the one-line warning:\n${out}`);
});
caseEnd();

caseBegin("guidance-review-security-legacy-row-without-head", "bin/lib/codex-review-loop/held-guidance.js");
test("a row without head or open_high: changed-without-list and an unknown count, no file list", () => {
  const r = repo();
  const sid = session([re(STEP), re(STEP), re(STEP)]);
  row(sid, {});
  fs.writeFileSync(path.join(r.dir, "a.txt"), "edited after the review\n");
  const out = guidance(sid, r.dir);
  assert.match(out, EXIT_ECHO, `the exit is still given:\n${out}`);
  assert.match(out, /一覧なし|no list|not listed|unlisted|list unavailable/i, `changed, no list:\n${out}`);
  assert.match(out, /不明|unknown/i, `the open HIGH count is unknown:\n${out}`);
  assert.ok(!out.includes("a.txt"), `no file list without a head:\n${out}`);
});
caseEnd();

caseBegin("guidance-reentry-note-after-anchor-only", "bin/lib/codex-review-loop/held-guidance.js");
test("only a note recorded after the anchor is shown; a note before it reads as not recorded", () => {
  const r = repo();
  const ROWS = [
    ["no note at all", [re(STEP), re(STEP), re(STEP)], null],
    ["a note only before the anchor",
      [re(STEP), noteEv(STEP, "OLD-CAUSE-before-anchor", "OLD-SEARCH"), re(STEP), re(STEP), approve(STEP), re(STEP), re(STEP), re(STEP)], null],
    ["a note after the anchor",
      [re(STEP), noteEv(STEP, "OLD-CAUSE-before-anchor", "OLD-SEARCH"), re(STEP), re(STEP), approve(STEP), re(STEP),
        noteEv(STEP, "NEW-CAUSE-after-anchor", "NEW-SEARCH-scope"), re(STEP), re(STEP)], "NEW-CAUSE-after-anchor"],
    ["a note of another step is not this step's", [re(STEP), noteEv("outline", "OTHER-STEP-CAUSE", "x"), re(STEP), re(STEP)], null],
  ];
  for (const [label, events, shown] of ROWS) {
    const sid = session(events);
    row(sid, { head: r.head, open_high: 0 });
    const out = guidance(sid, r.dir);
    assert.ok(!out.includes("OLD-CAUSE-before-anchor"), `${label}: a note before the anchor is not shown:\n${out}`);
    assert.ok(!out.includes("OTHER-STEP-CAUSE"), `${label}: another step's note is not shown:\n${out}`);
    if (shown) {
      assert.ok(out.includes(shown) && out.includes("NEW-SEARCH-scope"), `${label}: the note after the anchor is shown:\n${out}`);
      assert.doesNotMatch(out, NOT_RECORDED, `${label}: no not-recorded line:\n${out}`);
    } else {
      assert.match(out, NOT_RECORDED, `${label}: reads as not recorded:\n${out}`);
    }
  }
});
caseEnd();

caseBegin("refuse-held-carries-the-guidance", "bin/lib/codex-review-loop/review-rounds-store.js");
// refuseHeld is module-private; preflight (exported) runs it first.
test("preflight's held refusal (refuseHeld) throws REASON=reentry-limit carrying the guidance (exit echo, changed files)", () => {
  const store = F.need(STORE);
  const r = repo();
  const sid = session([re(STEP), re(STEP), re(STEP)]);
  row(sid, { head: r.head, open_high: 1 });
  fs.writeFileSync(path.join(r.dir, "changed-for-refusal.txt"), "x\n");
  const cwd = process.cwd();
  let err = null;
  try {
    process.chdir(r.dir); // a caller without a repo argument works on its cwd
    store.preflight({ sid, format: FORMAT });
  } catch (e) {
    err = e;
  } finally {
    process.chdir(cwd);
  }
  assert.ok(err, "a held step is refused");
  assert.match(err.message, /REASON=reentry-limit/);
  assert.match(err.message, EXIT_ECHO, `the refusal carries the exit echo:\n${err.message}`);
  assert.ok(err.message.includes("changed-for-refusal.txt"), `the refusal carries the changed files:\n${err.message}`);
});
caseEnd();

// ---- per-step changes and the ledger's unresolved list -----------------------------------
const CD = F.mod("hooks/workflow-state/state-io/control-dir.js");
// sessionAt(step, extra) — a session held at `step` (three reentries) with `extra` after them.
function sessionAt(step, extra) {
  const sid = `t3267-held-${++sidN}-${process.pid}`;
  F.seed(sid, [...F.history(step, []), re(step), re(step), re(step), ...(extra || [])]);
  F.writeIntent(sid);
  return sid;
}
function rowOf(sid, format, fields) {
  const f = F.need(STORE).files(sid, format, { forWrite: true });
  fs.mkdirSync(path.dirname(f.record), { recursive: true });
  fs.appendFileSync(f.record, JSON.stringify(Object.assign({ schema_version: 2, format, reentry: 3, reentry_cause: "reset",
    round: 1, state_sid: sid, event_seq: 1, fingerprint: "fp-1", fingerprint_changed: null, verdict: "CHANGES", exit: 1,
    source: "codex", run_id: `run-${sid}-${format}`, writer_sid: sid, at: F.isoAt(1) }, fields)) + "\n");
}
const guide = (sid, step, repoDir) => text(F.need(GUIDANCE, "heldGuidance")({ sid, step, repo: repoDir }));
const UNCHANGED = /変更なし|no change|unchanged/i;
const hashObject = (repoDir, file) => git(repoDir, ["hash-object", file]);
const manifestEvent = (files, head) =>
  ({ kind: "step_annotation", step: "review_tests", key: "review_scope_manifest", value: seedManifest(files, "none", head) });

caseBegin("guidance-review-tests-changed-test-files", "bin/lib/codex-review-loop/held-guidance.js");
test("review_tests: the test files changed from the recorded manifest are listed, an unchanged one is not", () => {
  const r = repo();
  fs.mkdirSync(path.join(r.dir, "tests"));
  for (const n of ["kept", "edited"]) fs.writeFileSync(path.join(r.dir, "tests", `${n}.test.js`), `// ${n}\n`);
  git(r.dir, ["add", "tests"]);
  const files = { "tests/kept.test.js": hashObject(r.dir, "tests/kept.test.js"), "tests/edited.test.js": hashObject(r.dir, "tests/edited.test.js") };
  const sid = sessionAt("review_tests", [Object.assign(manifestEvent(files, r.head), tag)]);
  rowOf(sid, "test-review", { exit: 2, verdict: "NEEDS_REVISION" });
  fs.writeFileSync(path.join(r.dir, "tests", "edited.test.js"), "// edited after the review\n");
  fs.writeFileSync(path.join(r.dir, "tests", "added.test.js"), "// added after the review\n");
  git(r.dir, ["add", "tests"]);
  const out = guide(sid, "review_tests", r.dir);
  for (const p of ["tests/edited.test.js", "tests/added.test.js"]) assert.ok(out.includes(p), `changed test ${p} listed:\n${out}`);
  assert.ok(!out.includes("tests/kept.test.js"), `an unchanged test is not listed:\n${out}`);
});
caseEnd();

caseBegin("guidance-review-tests-against-recorded-head", "bin/lib/codex-review-loop/held-guidance.js");
test("review_tests (#3193 D2): committing the reviewed tests lists only a later change, never the committed reviewed test", () => {
  const r = repo();
  fs.mkdirSync(path.join(r.dir, "tests"));
  for (const n of ["kept", "edited"]) fs.writeFileSync(path.join(r.dir, "tests", `${n}.test.js`), `// ${n}\n`);
  git(r.dir, ["add", "tests"]);
  const files = { "tests/kept.test.js": hashObject(r.dir, "tests/kept.test.js"), "tests/edited.test.js": hashObject(r.dir, "tests/edited.test.js") };
  const sid = sessionAt("review_tests", [Object.assign(manifestEvent(files, r.head), tag)]);
  rowOf(sid, "test-review", { exit: 2, verdict: "NEEDS_REVISION" });
  git(r.dir, ["commit", "-q", "-m", "reviewed tests"]);
  fs.writeFileSync(path.join(r.dir, "tests", "edited.test.js"), "// edited after the commit\n");
  git(r.dir, ["add", "tests"]);
  const out = guide(sid, "review_tests", r.dir);
  assert.ok(out.includes("tests/edited.test.js"), `the later change is listed:\n${out}`);
  assert.ok(!out.includes("tests/kept.test.js"), `the committed reviewed test is neither changed nor deleted:\n${out}`);
});
caseEnd();

caseBegin("guidance-review-tests-after-rebase", "bin/lib/codex-review-loop/held-guidance.js");
test("review_tests (#3325): after a rebase onto main the own change is listed; an unreadable recorded head reads as unknown", () => {
  const r = repo();
  git(r.dir, ["branch", "side"]);
  const own = path.join(r.dir, "tests", "own.test.js");
  fs.mkdirSync(path.dirname(own));
  fs.writeFileSync(own, "// reviewed\n");
  git(r.dir, ["add", "tests"]);
  git(r.dir, ["commit", "-q", "-m", "own test"]);
  const files = { "tests/own.test.js": hashObject(r.dir, "tests/own.test.js") };
  const recordedAt = (head) => {
    const sid = sessionAt("review_tests", [Object.assign(manifestEvent(files, head), tag)]);
    rowOf(sid, "test-review", { exit: 2, verdict: "NEEDS_REVISION" });
    return sid;
  };
  const sid = recordedAt(git(r.dir, ["rev-parse", "HEAD"]));
  const side = `${r.dir}-side`;
  git(r.dir, ["worktree", "add", "-q", side, "side"]);
  fs.mkdirSync(path.join(side, "tests"));
  fs.writeFileSync(path.join(side, "tests", "from-main.test.js"), "// main\n");
  git(side, ["add", "tests"]);
  git(side, ["commit", "-q", "-m", "main moves"]);
  git(r.dir, ["update-ref", "refs/remotes/origin/main", "side"]);
  git(r.dir, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
  git(r.dir, ["rebase", "-q", "origin/main"]);
  fs.writeFileSync(own, "// edited after the rebase\n");
  git(r.dir, ["add", "tests"]);
  const out = guide(sid, "review_tests", r.dir);
  assert.match(out, /^ {2}tests\/own\.test\.js$/m, `the own change is listed:\n${out}`);
  assert.ok(!out.includes("tests/from-main.test.js"), `main's test is not listed:\n${out}`);

  const lost = guide(recordedAt("1".repeat(40)), "review_tests", r.dir);
  assert.match(lost, /unknown — not listed/, `an unreadable head reads as unknown:\n${lost}`);
  assert.ok(!lost.includes("tests/own.test.js"), `no list without a readable head:\n${lost}`);
});
caseEnd();

caseBegin("guidance-plan-draft-against-fingerprint","bin/lib/codex-review-loop/held-guidance.js");
test("outline / detail: the draft's git hash-object against the last row's fingerprint decides changed or unchanged", () => {
  const r = repo();
  for (const [step, format] of [["outline", "outline-plan"], ["detail", "detail-plan"]]) {
    for (const edited of [false, true]) {
      const sid = sessionAt(step);
      const plan = path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-${step}.md`);
      fs.writeFileSync(plan, `# ${step} as reviewed\n`);
      rowOf(sid, format, { exit: 2, verdict: "NEEDS_REVISION", fingerprint: hashObject(r.dir, F.fwd(plan)) });
      if (edited) fs.writeFileSync(plan, `# ${step} edited after the review\n`);
      const out = guide(sid, step, r.dir);
      assert.match(out, new RegExp(`WORKFLOW_REENTRY_APPROVED_${step}`), `${step}: the exit echo:\n${out}`);
      if (edited) {
        assert.doesNotMatch(out, UNCHANGED, `${step} edited: not reported as unchanged:\n${out}`);
        assert.match(out, /変更あり|changed|modified/i, `${step} edited: reported as changed:\n${out}`);
      } else {
        assert.match(out, UNCHANGED, `${step} as reviewed: reported as unchanged:\n${out}`);
      }
    }
  }
});
caseEnd();

caseBegin("guidance-ledger-unresolved-by-step", "bin/lib/codex-review-loop/held-guidance.js");
test("each step lists the open / reopened rows of its own ledger, never resolved / rejected rows or another format's", () => {
  const r = repo();
  const ROWS = [ // [step, record format, ledger format]
    ["outline", "outline-plan", "outline-plan"],
    ["detail", "detail-plan", "detail-plan"],
    ["review_tests", "test-review", "test-review"],
    ["review_security", "security-code", "review-security-shared"],
  ];
  const line = (id, state, txt) => `${id}|HIGH|${state}|1|1|aaaaaaa${id.slice(1)}|bbbbbbb${id.slice(1)}|codex|codex|-|${txt}`;
  for (const [step, recordFormat, ledgerFormat] of ROWS) {
    const sid = sessionAt(step);
    if (step === "outline" || step === "detail") fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-${step}.md`), "# plan\n");
    rowOf(sid, recordFormat, { exit: 2, verdict: "NEEDS_REVISION", head: r.head, open_high: 2 });
    const ledger = (fmt, rows) => fs.writeFileSync(CD.controlPath(sid, `${fmt}-concern-ledger.txt`, { forWrite: true }),
      [`#concern-ledger-v2|${fmt}|${sid}|cycle=1`, ...rows].join("\n") + "\n");
    ledger(ledgerFormat, [line("C1", "open", `OPEN-${step}`), line("C2", "reopened", `REOPENED-${step}`),
      line("C3", "resolved", `RESOLVED-${step}`), line("C4", "rejected", `REJECTED-${step}`)]);
    const other = ledgerFormat === "outline-plan" ? "detail-plan" : "outline-plan";
    ledger(other, [line("C1", "open", "OTHER-FORMAT-OPEN")]);
    const out = guide(sid, step, r.dir);
    for (const t of [`OPEN-${step}`, `REOPENED-${step}`]) assert.ok(out.includes(t), `${step}: ${t} listed:\n${out}`);
    for (const t of [`RESOLVED-${step}`, `REJECTED-${step}`, "OTHER-FORMAT-OPEN"]) assert.ok(!out.includes(t), `${step}: ${t} not listed:\n${out}`);
  }
});
caseEnd();

// ---- the reentry-note prompt (S10a) ------------------------------------------------------
caseBegin("note-prompt-due-after-first-reentry-without-note", "bin/workflow/lib/next-step/reentry-note-prompt.js");
test("the prompt line is due from the first reentry after the anchor until a note is recorded after it", () => {
  const reentryNotePrompt = F.need(PROMPT, "reentryNotePrompt");
  const ROWS = [
    ["no reentry", [], false],
    ["one reentry, no note", [re(STEP)], true],
    ["one reentry, a note after it", [re(STEP), noteEv(STEP, "cause", "searched")], false],
    ["a note only before the anchor, one reentry after", [re(STEP), noteEv(STEP, "old", "old"), approve(STEP), re(STEP)], true],
    ["an approval and no reentry after it", [re(STEP), approve(STEP)], false],
    ["another step's reentry only", [re("outline")], false],
  ];
  for (const [label, events, due] of ROWS) {
    const sid = session(events);
    const out = reentryNotePrompt(F.read(sid), STEP);
    if (due) {
      assert.match(text(out), /record-reentry-note/, `${label}: the prompt names the CLI`);
      assert.match(text(out), /--step review_security/, `${label}: the prompt names the step`);
      assert.ok(!text(out).includes("\n"), `${label}: one line`);
    } else {
      assert.ok(out === null || out === undefined || text(out) === "", `${label}: no prompt, got ${JSON.stringify(out)}`);
    }
  }
});
caseEnd();

caseBegin("guidance-not-recorded-and-prompt-agree", "bin/workflow/lib/next-step/reentry-note-prompt.js");
test("a note only before the anchor: the guidance says not recorded and the prompt line is due", () => {
  const r = repo();
  const sid = session([re(STEP), noteEv(STEP, "stale", "stale"), re(STEP), re(STEP), approve(STEP), re(STEP), re(STEP), re(STEP)]);
  row(sid, { head: r.head, open_high: 0 });
  assert.match(guidance(sid, r.dir), NOT_RECORDED);
  assert.match(text(F.need(PROMPT, "reentryNotePrompt")(F.read(sid), STEP)), /record-reentry-note/);
});
caseEnd();

// ---- record-reentry-note CLI -------------------------------------------------------------
const runNote = (args) => spawnSync(process.execPath, [NOTE_CLI, ...args], { encoding: "utf8", cwd: TMP, env: process.env });
const notesOf = (sid) => F.raw(sid).events.filter((e) => e.kind === "reentry_note");

caseBegin("record-reentry-note-appends-event", "bin/workflow/record-reentry-note");
test("the CLI appends one reentry_note with step, cause and searched", () => {
  assert.ok(fs.existsSync(NOTE_CLI), "bin/workflow/record-reentry-note exists");
  const sid = session([re(STEP)]);
  const r = runNote(["--session", sid, "--step", STEP, "--cause", "the fix missed a sibling", "--searched", "hooks/ for the same guard"]);
  assert.strictEqual(r.status, 0, `exit 0: ${r.stderr}`);
  const notes = notesOf(sid);
  assert.strictEqual(notes.length, 1, "one note appended");
  assert.deepStrictEqual([notes[0].step, notes[0].cause, notes[0].searched],
    [STEP, "the fix missed a sibling", "hooks/ for the same guard"]);
  assert.ok(notes[0].seq > Math.max(...F.raw(sid).events.filter((e) => e.kind === "step_reentry").map((e) => e.seq)),
    "the note lands after the reentry");
});
caseEnd();

caseBegin("record-reentry-note-refuses-incomplete-input", "bin/workflow/record-reentry-note");
test("a missing or empty field, or an unknown step, is refused with a non-zero exit and writes nothing", () => {
  assert.ok(fs.existsSync(NOTE_CLI), "bin/workflow/record-reentry-note exists");
  const ROWS = [
    ["no --cause", ["--step", STEP, "--searched", "s"]],
    ["no --searched", ["--step", STEP, "--cause", "c"]],
    ["no --step", ["--cause", "c", "--searched", "s"]],
    ["empty --cause", ["--step", STEP, "--cause", "", "--searched", "s"]],
    ["unknown step", ["--step", "no_such_step", "--cause", "c", "--searched", "s"]],
  ];
  for (const [label, args] of ROWS) {
    const sid = session([re(STEP)]);
    const r = runNote(["--session", sid, ...args]);
    assert.notStrictEqual(r.status, 0, `${label}: refused`);
    assert.strictEqual(notesOf(sid).length, 0, `${label}: nothing written`);
  }
  const r = runNote(["--step", STEP, "--cause", "c", "--searched", "s"]);
  assert.notStrictEqual(r.status, 0, "no --session: refused");
});
caseEnd();

// ---- appendRow keeps open_high and head --------------------------------------------------
caseBegin("append-row-keeps-open-high-and-head", "bin/lib/codex-review-loop/review-rounds-store.js");
test("appendRow stores open_high and head when given and leaves them out when not", () => {
  const store = F.need(STORE);
  const ROWS = [
    ["both given", { open_high: 3, head: "0123456789abcdef0123456789abcdef01234567" }, { open_high: 3, head: "0123456789abcdef0123456789abcdef01234567" }],
    ["zero open_high", { open_high: 0, head: "fedcba9876543210fedcba9876543210fedcba98" }, { open_high: 0, head: "fedcba9876543210fedcba9876543210fedcba98" }],
    ["neither given", {}, null],
  ];
  for (const [label, extra, want] of ROWS) {
    const sid = session([]);
    const got = store.appendRow(Object.assign({ sid, format: FORMAT, round: 1, exit: 1, verdict: "CHANGES", source: "codex",
      run_id: `run-${label.replace(/\W/g, "")}`, state_sid: sid, untilSeq: null }, extra));
    const stored = store.readRows(sid, FORMAT, { strict: true }).parsed.pop();
    for (const r of [got, stored]) {
      if (want) assert.deepStrictEqual({ open_high: r.open_high, head: r.head }, want, `${label}: fields kept`);
      else assert.ok(!("open_high" in r) && !("head" in r), `${label}: no field invented: ${JSON.stringify(r)}`);
    }
  }
});
caseEnd();
