#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/record-step-verdict/release-steps.js, hooks/workflow-state/record-step-verdict/close-marks.js, bin/session-close-complete.js
// Tags: TL2, session-close, final-report, record-step-verdict, fail-closed, atomic-write, table-driven, scope:issue-specific, pwsh-not-required
// #3382: pre_final_report_gate and final_report are set only by the closing CLI, both in one write, and only
// after the bodies were shown, the remaining steps ran and the earlier steps are settled.
// TL3 gap (what this test does NOT catch):
// - the delay with which a live Claude Code writes the CLI's own tool_use to the transcript
// Closest-to-action mitigation: the CLI runs as a child process on real state, control and transcript files.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const V = require("../lib/verbatim-display-fixture");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const DONE = ["complete", "complete"];
const OPEN = ["pending", "pending"];
const COMBOS = ["sentinel", "advance", "mark"].flatMap((gate) => [V.GATE, V.FINAL].flatMap((step) =>
  ["complete", "skipped"].map((status) => ({ gate, step, status, name: `${step} ${status} via ${gate}` }))));
const check = (sid, c) => V.F.mod("hooks/workflow-state/record-step-verdict/release-steps.js")
  .checkReleaseCompletion(sid, c.step, c.status, c.gate, {}, () => V.base().cwd);

// refused(sid, r, label) — exit 3, a reason, the two exits, and a state file left byte for byte as it was.
function refused(sid, before, r, label) {
  assert.strictEqual(r.rc, 3, `${label}: exit 3: ${r.out} ${r.err}`);
  assert.deepStrictEqual(V.marks(sid), OPEN, `${label}: no mark`);
  assert.strictEqual(V.rawState(sid), before, `${label}: nothing written to the state`);
  V.assertTwoExits(`${r.out}${r.err}`, label);
}
function accepted(sid, r, label) {
  assert.strictEqual(r.rc, 0, `${label}: rc 0: ${r.out} ${r.err}`);
  assert.deepStrictEqual(V.marks(sid), DONE, `${label}: both marks`);
}
function ready(tag, opts) {
  const sid = V.newSession(tag, opts);
  V.display(sid);
  V.runLeftovers(sid);
  return sid;
}

caseBegin("marks-refused-at-existing-gates", "hooks/workflow-state/record-step-verdict/release-steps.js");
test("the three declaring gates refuse both marks, complete and skipped, and point at the closing CLI", () => {
  const sid = ready("gates");
  for (const c of COMBOS) {
    const r = check(sid, c);
    assert.ok(r && r.ok === false, `${c.name}: refused: ${JSON.stringify(r)}`);
    assert.strictEqual(r.kind, "no-release-evidence", `${c.name}: kind`);
    assert.match(r.message, /\/session-close/, `${c.name}: names the skill`);
    assert.match(r.message, /session-close-complete\.js/, `${c.name}: names the CLI`);
    V.assertTwoExits(r.message, c.name);
  }
});
test("a pending status and an observed gate are not declarations", () => {
  const sid = ready("nodecl");
  for (const c of [{ step: V.FINAL, status: "pending", gate: "sentinel" }, { step: V.GATE, status: "complete", gate: "observed" }]) {
    assert.strictEqual(check(sid, c), null, `${c.step} ${c.status} via ${c.gate}`);
  }
});
caseEnd();

caseBegin("marks-off-and-aborted-gates", "hooks/workflow-state/record-step-verdict/release-steps.js");
test("WORKFLOW_OFF and an aborted workflow keep the earlier verdict: allowed when settled, refused mid-workflow", () => {
  for (const [name, act] of [["off", V.workflowOff], ["aborted", V.abort]]) {
    const settled = V.newSession(`gate-${name}`);
    act(settled);
    for (const c of COMBOS) assert.strictEqual(check(settled, c), null, `${name}: ${c.name}`);
    const open = V.newSession(`gate-open-${name}`, { without: ["merge_to_main"] });
    act(open);
    const r = check(open, { step: V.FINAL, status: "complete", gate: "sentinel" });
    assert.ok(r && r.ok === false && /merge_to_main/.test(r.detail), `${name}: merge_to_main still guards final_report: ${JSON.stringify(r)}`);
  }
});
caseEnd();

// place(sid, kind, state) — brings one registration into the given state of the query table.
const PLACE = {
  shown: (sid, kind) => V.display(sid, kind),
  none: () => {},
  unshown: (sid, kind) => { V.register(sid, kind); V.say(sid, "The text is ready."); },
  undecidable: (sid, kind) => { V.register(sid, kind); fs.rmSync(V.transcriptPath(sid)); },
  unreadable: (sid, kind) => V.writeRegistry(sid, kind, "{ not json"),
};
const TABLE = [
  { state: "shown", own: true, pass: true },
  { state: "none", own: true, pass: false },
  { state: "unshown", own: true, pass: false },
  { state: "unshown", own: false, pass: true },
  { state: "undecidable", own: false, pass: true },
  { state: "unreadable", own: true, pass: true },
];
function runRow(kind, row) {
  const sid = V.newSession(`row-${row.state}`);
  if (kind === V.FINDINGS) {
    V.addFindings(sid);
    V.display(sid, V.REPORT);
  }
  PLACE[row.state](sid, kind);
  if (row.state !== "undecidable") V.runLeftovers(sid);
  const before = V.rawState(sid);
  return { sid, before, r: V.complete(sid, { own: row.own }) };
}

caseBegin("marks-display-table", "hooks/workflow-state/record-step-verdict/close-marks.js");
for (const kind of [V.REPORT, V.FINDINGS]) {
  test(`${kind}: each registration state passes or refuses as the table says`, () => {
    for (const row of TABLE) {
      const label = `${kind} ${row.state}, own call ${row.own ? "present" : "absent"}`;
      const { sid, before, r } = runRow(kind, row);
      if (row.pass) accepted(sid, r, label);
      else refused(sid, before, r, label);
    }
  });
}
test("findings never registered pass when there is nothing left to surface", () => {
  const sid = ready("nofindings");
  accepted(sid, V.complete(sid), "no findings");
});
caseEnd();

caseBegin("marks-remaining-steps", "hooks/workflow-state/record-step-verdict/close-marks.js");
test("any missing remaining step refuses, and its command is in the message", () => {
  for (const name of Object.keys(V.LEFTOVER)) {
    const sid = V.newSession(`left-${name}`);
    V.display(sid);
    V.runLeftovers(sid, [name]);
    const before = V.rawState(sid);
    const r = V.complete(sid);
    refused(sid, before, r, `without ${name}`);
    assert.ok(`${r.out}${r.err}`.includes(name), `without ${name}: names it: ${r.out} ${r.err}`);
  }
});
test("a supervisor state that cannot be read refuses", () => {
  const sid = ready("badsup");
  V.breakSupervisor(sid);
  refused(sid, V.rawState(sid), V.complete(sid), "broken supervisor state");
});
caseEnd();

caseBegin("marks-earlier-steps", "hooks/workflow-state/record-step-verdict/close-marks.js");
test("an unsettled earlier step alone refuses, for each kind of session", () => {
  const ROWS = [
    ["pull_request", "merge_to_main", { deliveryPath: "pull_request" }],
    ["direct", "merge_to_main", { deliveryPath: "direct" }],
    ["wf-meta", "research", { deliverable: "wf-meta" }],
  ];
  for (const [name, step, opts] of ROWS) {
    const sid = ready(`prior-${name}`, { ...opts, without: [step] });
    const before = V.rawState(sid);
    const r = V.complete(sid);
    refused(sid, before, r, `${name} without ${step}`);
    assert.ok(`${r.out}${r.err}`.includes(step), `${name}: names ${step}: ${r.out} ${r.err}`);
  }
});
caseEnd();

caseBegin("marks-previous-cycle", "hooks/workflow-state/record-step-verdict/close-marks.js");
test("a registration and calls of the previous cycle settle nothing in this one", () => {
  const sid = ready("cycle");
  V.nextCycle(sid);
  let before = V.rawState(sid);
  refused(sid, before, V.complete(sid), "registration of the previous cycle");
  V.writeEnvFile(sid);
  V.display(sid);
  before = V.rawState(sid);
  refused(sid, before, V.complete(sid), "calls of the previous cycle");
  V.runLeftovers(sid);
  accepted(sid, V.complete(sid), "this cycle's own calls");
});
caseEnd();

caseBegin("marks-cli-settles-the-review-phase", "bin/session-close-complete.js");
test("without a close-alert-phase call the CLI closes the review phases itself, then marks", () => {
  const sid = ready("phase");
  V.patchSupervisor(sid, { alert: { alert_phase: "done" }, audit: { audit_phase: "done" } });
  accepted(sid, V.complete(sid), "phase closed by the CLI");
  assert.strictEqual(V.supervisor(sid).alert.alert_phase, "closed", "alert phase");
  assert.strictEqual(V.supervisor(sid).audit.audit_phase, null, "audit phase");
});
caseEnd();

caseBegin("marks-findings-surfaced", "bin/session-close-complete.js");
test("shown findings are recorded as surfaced; findings let through as a late write are not yet", () => {
  const shown = runRow(V.FINDINGS, { state: "shown", own: true });
  accepted(shown.sid, shown.r, "shown findings");
  assert.match(String(V.surfacedAt(shown.sid)), /^\d{4}-/, "findings_surfaced_at is set");
  const late = runRow(V.FINDINGS, { state: "unshown", own: false });
  accepted(late.sid, late.r, "late write");
  assert.strictEqual(V.surfacedAt(late.sid), null, "findings_surfaced_at is not set yet");
  const entry = V.readRegistry(late.sid, V.FINDINGS).entries.at(-1);
  assert.ok(!entry.shown_at, "the registration stays unshown");
});
caseEnd();

const CRASH = path.join(V.base().cwd, "crash-on-state-write.js");
fs.writeFileSync(CRASH, `"use strict";
const fs = require("fs");
const path = require("path");
if (path.basename(process.argv[1] || "") === "session-close-complete.js") {
  const isState = (p) => path.basename(String(p)) === process.env.T3382_STATE;
  for (const [name, at] of [["renameSync", 1], ["writeFileSync", 0], ["copyFileSync", 1]]) {
    const real = fs[name];
    fs[name] = function patched(...args) {
      if (!isState(args[at])) return real.apply(this, args);
      if (process.env.T3382_WHEN === "before") process.exit(97);
      real.apply(this, args);
      return process.exit(97);
    };
  }
}
`);

caseBegin("marks-one-write", "bin/session-close-complete.js");
test("a crash at the state write leaves both marks or neither", () => {
  for (const when of ["before", "after"]) {
    const sid = ready(`crash-${when}`);
    const r = V.complete(sid, { env: { NODE_OPTIONS: `--require "${V.F.fwd(CRASH)}"`, T3382_STATE: `${sid}.json`, T3382_WHEN: when } });
    assert.strictEqual(r.rc, 97, `${when}: the crash was reached: ${r.out} ${r.err}`);
    assert.deepStrictEqual(V.marks(sid), when === "before" ? OPEN : DONE, `${when} the write`);
  }
});
test("a state that cannot be written fails the CLI and leaves neither mark", () => {
  const sid = ready("state-write");
  const r = V.complete(sid, { env: V.denyWrites(`${sid}.json`) });
  assert.notStrictEqual(r.rc, 0, `the failure is not hidden: ${r.out} ${r.err}`);
  assert.match(r.err, /simulated write failure|EACCES/, "the reason is on stderr");
  assert.deepStrictEqual(V.marks(sid), OPEN, "neither mark");
});
test("a second run after both marks succeeds and writes nothing; one missing mark is filled in", () => {
  const sid = ready("twice");
  accepted(sid, V.complete(sid), "first run");
  const before = V.rawState(sid);
  accepted(sid, V.complete(sid), "second run");
  assert.strictEqual(V.rawState(sid), before, "nothing written by the second run");
  const half = ready("half", { from: V.FINAL });
  accepted(half, V.complete(half), "only final_report was missing");
});
caseEnd();

caseBegin("marks-cli-moves-legacy-state", "bin/session-close-complete.js");
test("the CLI moves legacy state to the new directory; a failed move is reported and both marks are set all the same", () => {
  for (const [name, fault, home] of [["moved", undefined, "new"], ["failed", "copy", "legacy"]]) {
    const sid = ready(`legacy-${name}`);
    V.toLegacy(sid);
    const r = V.complete(sid, { env: { ...V.UNPINNED, STATE_RELOCATION_FAULT: fault } });
    assert.strictEqual(V.stateHome(sid), home, `${name}: where the state lies: ${r.out} ${r.err}`);
    V.bringBack(sid, home);
    accepted(sid, r, name);
    if (fault) assert.match(r.err, /relocat/i, `${name}: reported on stderr`);
  }
});
caseEnd();

caseBegin("marks-cli-folds-the-progress-file", "bin/session-close-complete.js");
test("the CLI folds the session's own progress file into the first generation's; a failed fold keeps it and is reported", () => {
  for (const fail of [false, true]) {
    const { sid, own, first } = V.downstream(`fold-${fail}`);
    if (fail) fs.mkdirSync(first);
    V.display(sid);
    V.runLeftovers(sid);
    const r = V.complete(sid);
    accepted(sid, r, `fail=${fail}`);
    assert.strictEqual(fs.existsSync(own), fail, `fail=${fail}: the own file: ${r.err}`);
    if (fail) assert.match(r.err, /migration failed/, "reported on stderr");
    else assert.match(fs.readFileSync(first, "utf8"), /- a fixture decision/, "its facts are in the first generation's file");
  }
});
caseEnd();

caseBegin("marks-cli-worktree-session-phase", "bin/session-close-complete.js");
test("the CLI also closes the alert phase of the session named in the notes backup", () => {
  const other = V.newSession("worktree-session");
  V.patchSupervisor(other, { alert: { alert_phase: "done" } });
  const notes = path.join(process.env.WORKFLOW_PLANS_DIR, `${other}-backup.md`);
  fs.writeFileSync(notes, `Session-ID: ${other}\n`);
  const sid = V.newSession("closing-session");
  V.writeEnvFile(sid, { NOTES_BACKUP_PATH: V.F.fwd(notes) });
  V.display(sid);
  V.runLeftovers(sid);
  accepted(sid, V.complete(sid), "closing session");
  assert.strictEqual(V.supervisor(other).alert.alert_phase, "closed", "alert phase of the other session");
});
caseEnd();

caseBegin("marks-cli-supervisor-write-fails", "bin/session-close-complete.js");
test("a supervisor state that cannot be written is reported, and both marks are set all the same", () => {
  const sid = V.newSession("sup-write");
  V.addFindings(sid);
  for (const kind of [V.REPORT, V.FINDINGS]) V.display(sid, kind);
  V.runLeftovers(sid);
  const before = V.supervisor(sid);
  const r = V.complete(sid, { env: V.denyWrites("supervisor-state.json") });
  accepted(sid, r, "advisory steps failed");
  assert.match(r.err, /simulated write failure|refused/, "reported on stderr");
  assert.deepStrictEqual(V.supervisor(sid), before, "fixture: no write reached the file");
});
caseEnd();

caseBegin("marks-off-and-aborted-cli", "bin/session-close-complete.js");
test("WORKFLOW_OFF and an aborted workflow let the CLI mark without the checks", () => {
  for (const [name, act] of [["off", V.workflowOff], ["aborted", V.abort]]) {
    const sid = V.newSession(`cli-${name}`);
    act(sid);
    accepted(sid, V.complete(sid), name);
  }
});
caseEnd();
