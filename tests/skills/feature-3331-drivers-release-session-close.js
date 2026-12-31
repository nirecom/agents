"use strict";
// tests/skills/feature-3331-drivers-release-session-close.js
// Tests: skills/session-close/scripts/session-close-driver.js
// Tags: TL2, session-close, final-report, issue-close, wf-meta, skill-driver, directive-output, scope:issue-specific, issue-3331
// #3331: /session-close as driver output, from the route to the command that records the close.
// TL3 gap (what this test does NOT catch): the session-close-gate worker's own work, the emission of the
// registered bodies in a real reply, and the PM's answer.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { H, S, expectHalt, expectContract, handsOff } = require("./feature-3331-drivers-release/world");
const {
  C, NOTES, FLAG, FINDINGS, RENDER, REST, KINDS, alertClose, record, outcome, closesIssues, at, refused,
  expectList, expectGate, endsAt, severities, inOrder, display, begin, gated, toGate, toReport, bodies,
} = require("./feature-3331-drivers-release/session-close");

after(C.W.cleanup);

caseBegin("session-close: arguments, missing and broken state", "skills/session-close/scripts/session-close-driver.js");
test("session-close: arguments, missing and broken state", () => {
  C.cli();
  expectContract(C, {
    good: ["--at", "gate", "--result", "complete", "--session", "sid-usage"], resume: "gate", result: "complete",
    begin: () => { const sid = toGate(); C.control(sid, "session-close-gate.json", { gate_action: "proceed" }); return sid; },
  });
  for (const point of ["finalize", "regate", "bodies"]) refused(point, C.W.session("pre_final_report_gate"), point === "finalize" ? { result: "done" } : {});
});
caseEnd();

caseBegin("session-close: a PR with one issue goes from the issue close to the recorded close", "skills/session-close/scripts/session-close-driver.js");
test("session-close: a PR with one issue goes from the issue close to the recorded close", () => {
  const { sid, r } = begin();
  expectList(r, [FLAG]);
  assert.ok(closesIssues(r), r.show);
  assert.ok(!r.out.includes("session-close-gate"), "the gate waits for the issue close");
  endsAt(r, "finalize", " --result done");
  C.control(sid, "issue-close-outcome.json", { issues: [{ number: 12, state: "failed" }] });
  const gate = at("finalize", sid, { result: "done" });
  expectGate(gate);
  assert.ok(handsOff(gate, "--at gate", `--session ${sid}`, "--result"), gate.show);
  const go = gated(sid, { gate_action: "proceed" });
  expectList(go, RENDER);
  endsAt(go, "bodies");
  expectList(bodies(sid, "shown", "none"), [alertClose(NOTES), record(12), ...REST]);
});
caseEnd();

// One row per condition that ends the close before its first command.
const STOPS = [
  { name: "a PM session", cli: { [S.pmState]: "{\"pm\":{\"id\":\"p1\"}}\n" }, unread: true },
  { name: "a PM without an id", cli: { [S.pmState]: "{\"pm\":{\"id\":null}}\n" }, unread: true },
  { name: "a PM session with a shown report", cli: { [S.pmState]: "{\"pm\":{\"id\":\"p1\"}}\n", ...display("shown") }, unread: true },
  { name: "an unreadable PM state", cli: { [S.pmState]: 1 }, unread: true, action: "blocked" },
  { name: "an unknown PM answer", cli: { [S.pmState]: "" }, unread: true, action: "blocked" },
  { name: "an unknown display status", cli: display("other"), unread: true, action: "blocked" },
  { name: "an empty display answer", cli: display(""), unread: true, action: "blocked" },
  { name: "a failed display call", cli: display(1), unread: true, action: "blocked" },
  { name: "no AGENTS_MAIN_ROOT", o: { env: { AGENTS_MAIN_ROOT: null } }, action: "blocked" },
  { name: "a PR session without its env file", o: { envFile: null } },
  { name: "a broken env file", o: { envFile: "{\"PR_NUMBER\":" }, action: "blocked" },
  { name: "an unreadable route", cli: { [S.route]: 1 }, action: "blocked" },
  { name: "an unknown route", cli: { [S.route]: "ROUTE=other\n" }, action: "blocked" },
];
caseBegin("session-close: a missing precondition ends the close", "skills/session-close/scripts/session-close-driver.js");
for (const c of STOPS) {
  test(`session-close: stopped by ${c.name}`, () => {
    const { sid, r } = begin(c.cli, c.o);
    expectHalt(C, r, c.action || "stop");
    if (c.unread) assert.strictEqual(C.calls(S.route).length, 0);
    assert.ok(!r.out.includes("/issue-close-finalize"), r.show);
    refused("finalize", sid, { result: "done" });
    refused("bodies", sid);
  });
}
caseEnd();

const DIRECT = { [S.route]: "ROUTE=direct\n" };
const BUILD = (flag) => `RUN bin/session-close-build-env.js ${flag} --session <sid>`;
caseBegin("session-close: the route decides the env file and the issue close", "skills/session-close/scripts/session-close-driver.js");
test("session-close: a direct session builds its env first", () => {
  const { r } = begin(DIRECT, { envFile: null });
  expectList(r, [BUILD("--direct"), FLAG]);
  assert.ok(closesIssues(r), r.show);
});
test("session-close: without an issue the empty outcome is written and the report follows", () => {
  for (const [over, build] of [[{}, []], [DIRECT, [BUILD("--direct")]]]) {
    const { sid, r } = begin(over, { issues: [] });
    expectList(r, [...build, FLAG, "RUN bin/issue-close-write-outcome.js --session <sid> --empty", ...RENDER]);
    endsAt(r, "bodies");
    assert.ok(!r.out.includes("/issue-close-finalize"), r.show);
    expectList(bodies(sid, "shown", "none"), [alertClose(NOTES), ...REST]);
  }
});
test("session-close: a remote that is not GitHub never closes an issue", () => {
  for (const [issues, list] of [[["#12", "other/app#13"], "[12,{\"number\":13,\"repo\":\"other/app\"}]"], [[], "[]"]]) {
    const { sid, r } = begin({ [S.isGithub]: 1 }, { issues });
    expectList(r, [FLAG, outcome(sid, "--non-github", list), ...RENDER]);
    assert.ok(!r.out.includes("/issue-close-finalize"), r.show);
    assert.deepStrictEqual(severities(r), ["warning"], r.show);
  }
});
test("session-close: a planning-only session never asks for the remote", () => {
  for (const [issues, list, records] of [[["#12"], "[12]", [record(12)]], [[], "[]", []]]) {
    const { sid, r } = begin({ [S.route]: "ROUTE=wf-meta\n", [S.isGithub]: 1 }, { issues, envFile: null });
    expectList(r, [BUILD("--wf-meta"), FLAG, outcome(sid, "--wf-meta", list), ...RENDER]);
    assert.strictEqual(C.calls(S.isGithub).length, 0);
    assert.ok(!r.out.includes("/issue-close-finalize"), r.show);
    assert.deepStrictEqual(severities(r), ["notice"], r.show);
    expectList(bodies(sid, "shown", "none"), [alertClose(""), ...records, ...REST]);
  }
});
test("session-close: a finalize run that wrote nothing gets a fallback outcome", () => {
  const { sid } = begin();
  const r = at("finalize", sid, { result: "done" });
  expectList(r, [outcome(sid, "--fallback", `${H.fwd(C.W.plansDir)}/<sid>-intent.md`), "RUN dispatch session-close-gate"]);
  assert.deepStrictEqual(severities(r), ["warning"], r.show);
});
caseEnd();

caseBegin("session-close: a registered report sends start straight to the findings", "skills/session-close/scripts/session-close-driver.js");
test("session-close: a registered report sends start straight to the findings", () => {
  for (const status of ["unshown", "undecidable", "shown"]) {
    const { sid, r } = begin(display(status), { envFile: null });
    expectList(r, [FINDINGS]);
    endsAt(r, "bodies");
    assert.strictEqual(C.calls(S.route).length, 0, "the route is not read again");
    assert.ok(!r.out.includes("BODY-TEXT"), "the body is not shown yet");
    expectList(bodies(sid, "shown", "shown"), [alertClose(""), record(12), ...REST]);
  }
});
test("session-close: without a readable report start takes the plain path", () => {
  for (const status of ["none", "unreadable"]) {
    const { r } = begin(display(status));
    expectList(r, [FLAG]);
    assert.ok(closesIssues(r), r.show);
  }
});
test("session-close: a close that already rendered its report is resumed by start", () => {
  const sid = toReport();
  C.cli(display("shown"));
  expectList(at("start", sid), [FINDINGS]);
  expectList(bodies(sid, "shown", "none"), [alertClose(NOTES), record(12), ...REST]);
});
caseEnd();

caseBegin("session-close: only the gate's proceed leads to the report", "skills/session-close/scripts/session-close-driver.js");
test("session-close: a failed gate stops the close", () => {
  const sid = toGate();
  C.control(sid, "session-close-gate.json", { gate_action: "proceed" });
  const r = at("gate", sid, { result: "failed" });
  expectHalt(C, r);
  assert.deepStrictEqual(severities(r), ["warning"], r.show);
  assert.ok(handsOff(r, "run /session-close again"), r.show);
  for (const point of ["bodies", "regate"]) refused(point, sid);
});
test("session-close: a yield renders nothing until a later gate proceeds", () => {
  const sid = toGate();
  for (let round = 0; round < 2; round++) {
    const r = gated(sid, { gate_action: "yield" });
    expectList(r, []);
    assert.ok(handsOff(r, "skills/session-close/gate-yield.md"), r.show);
    endsAt(r, "regate");
    refused("bodies", sid);
    refused("gate", sid, { result: "complete" });
    expectGate(at("regate", sid));
  }
  expectList(gated(sid, { gate_action: "proceed" }), RENDER);
  expectList(bodies(sid, "shown", "none"), [alertClose(NOTES), record(12), ...REST]);
});
test("session-close: the gate is dispatched again only after a yield", () => {
  refused("regate", begin().sid);
  refused("regate", toGate());
  refused("regate", toReport());
});
test("session-close: a gate file that cannot be read ends the close", () => {
  for (const value of [undefined, "{\"gate_action\":", {}, { gate_action: "other" }]) {
    const sid = toGate();
    expectHalt(C, gated(sid, value), "blocked");
    refused("bodies", sid);
  }
});
caseEnd();

// named(line) -> the kinds a display step names; the procedure it refers to has final-report in its own name.
const named = (line) => KINDS.filter((k) => line.replace("final-report-emission.md", "").includes(k));
caseBegin("session-close: the bodies are shown before the remaining steps", "skills/session-close/scripts/session-close-driver.js");
test("session-close: an unshown body is shown and nothing else is asked for", () => {
  const sid = toReport();
  for (const [report, findings, owed] of [["unshown", "none", [KINDS[0]]], ["unshown", "unshown", KINDS], ["shown", "unshown", [KINDS[1]]],
    ["undecidable", "unshown", KINDS], ["unshown", "undecidable", KINDS], ["unshown", "shown", [KINDS[0]]], ["unshown", "unreadable", [KINDS[0]]]]) {
    const r = bodies(sid, report, findings);
    H.assertAction(r, "run");
    assert.deepStrictEqual(r.cmds, [], r.show);
    assert.strictEqual(r.steps.length, 2, r.show);
    assert.ok(r.steps[0].endsWith(`--at start --session ${sid}`), r.show);
    assert.deepStrictEqual(named(r.steps[1]), owed, r.show);
    assert.ok(r.steps[1].includes("end the turn"), r.show);
  }
});
test("session-close: the remaining steps come in order and an undecidable body last", () => {
  const sid = toReport({ issues: ["#12", "other/app#13"] });
  for (const [report, findings, owed] of [["shown", "none", []], ["shown", "shown", []], ["shown", "unreadable", []], ["undecidable", "none", [KINDS[0]]],
    ["shown", "undecidable", [KINDS[1]]], ["undecidable", "undecidable", KINDS]]) {
    const r = bodies(sid, report, findings);
    expectList(r, [alertClose(NOTES), record(12), record(13, "other/app"), ...REST]);
    inOrder(r, ["close-alert-phase.sh", "bin/pm-notify\" record", "other/app#13", "skills/_shared/pm-notify.md", "bin/pm-notify\" close", "bin/pm-instructions",
      "bin/worktree-notes-triage.js", "skills/_shared/notes-promotion.md", "bin/session-close-complete.js"]);
    const triage = r.cmds.filter((c) => c.command.includes("worktree-notes-triage.js"));
    assert.deepStrictEqual(triage.map((c) => c.kind), ["RUN_CONTINUE"], r.show);
    assert.deepStrictEqual(C.W.argvOf([triage[0].command], C.root)[0].slice(2), ["resolve", "--caller", "session-close", "--session-id", sid]);
    const last = r.lines[r.lines.length - 1];
    if (owed.length === 0) assert.match(last, /^RUN=.*session-close-complete\.js/, r.show);
    else assert.deepStrictEqual([/^STEP=/.test(last), named(last)], [true, owed], r.show);
  }
});
test("session-close: without closes_issues the PM of a scanned issue still hears of the end", () => {
  const sid = toReport();
  C.intent(sid, []);
  require(path.join(H.ROOT, "bin", "lib", "pm-notify", "common")).updateNotes(sid, (_notes, records) => {
    records["other/app#13"] = { pm_id: "p1", at: "2026-01-01T00:00:00.000Z" };
    records["other/app#14"] = { pm_id: null, at: "2026-01-01T00:00:00.000Z" };
  });
  expectList(bodies(sid, "shown", "none"), [alertClose(NOTES), record(13, "other/app"), ...REST]);
});
test("session-close: a report that is missing or cannot be read is blocked", () => {
  const sid = toReport();
  for (const pair of [["none", "none"], ["none", "unshown"], ["unreadable", "none"], ["unreadable", "shown"], ["other", "none"], ["shown", 1]]) {
    expectHalt(C, bodies(sid, ...pair), "blocked");
  }
});
caseEnd();
