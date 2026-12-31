"use strict";
// The session-close fixture (#3331): expected commands and the calls up to each point. No case markers;
// feature-3331-drivers-release-session-close.js requires this file.
// The driver reads pm-state, the display status, the route, the env JSON, closes_issues, the remote type and
// the gate file itself; dispatch.js states how the gate worker is printed.
const assert = require("node:assert");
const { H, S, releaseWorld, expectHalt, handsOff } = require("./world");
const { workerDispatches, expectFlow } = require("./dispatch");

const [C] = releaseWorld("session-close");
const { main } = C.checkout();
const W = workerDispatches(C);

const NOTES = "C:/back up/it's \"old\"/WORKTREE_NOTES.md";
const ctrl = (sid, file) => `${H.fwd(C.W.controlDir(sid)).replace(sid, "<sid>")}/${file}`;
const FLAG = "RUN bin/supervisor-write-alert --session-id <sid> --set-alert-eligible-phase post_final_report_window";
const FINDINGS = "RUN bin/session-close-render-sc7.js --session <sid>";
const RENDER = ["RUN bin/render-final-report.js --session <sid>", FINDINGS];
const GATE = "RUN dispatch session-close-gate";
const alertClose = (notes) => `RUN skills/session-close/scripts/close-alert-phase.sh <sid> ${notes}`.trim();
const record = (n, repo = "") => `RUN_CONTINUE bin/pm-notify record --point session-close --issue ${repo}#${n}`;
const REST = ["RUN_CONTINUE bin/pm-notify close", "RUN_CONTINUE bin/pm-instructions --timing after-final-report", "RUN bin/session-close-complete.js --session <sid>"];
const KINDS = ["final-report", "session-close-findings"];

// bin/session-close-complete.js alone does these, so no answer of any point may name one.
const FORBIDDEN = /WORKFLOW_MARK_STEP|--mark-findings-surfaced|relocate-session-state|migrate-own-session-chain/;
function at(point, sid, o) {
  const r = C.at(point, sid, o);
  assert.doesNotMatch(r.out, FORBIDDEN, r.show);
  return r;
}
const refused = (point, sid, o) => expectHalt(C, at(point, sid, o), "blocked");

// issue-close-write-outcome.js takes a local issue as N or as {"number":N}, so both are read as N; an entry
// of another repository keeps its repo. An empty last argument is the same as none.
const flow = (r) => W.flow(r).map((c) => c.replace(/\{"number":(\d+)\}/g, "$1").trim());
const expectList = (r, list) => expectFlow({ flow }, r, list);
const outcome = (sid, ...args) => ["RUN bin/issue-close-write-outcome.js", ...args, ctrl(sid, "issue-close-outcome.json")].join(" ");
const closesIssues = (r) => handsOff(r, "/issue-close-finalize", "--from-session");

// expectGate(r): r dispatches the gate worker for its session and nothing else.
function expectGate(r) {
  expectList(r, [GATE]);
  const payload = { session_id: r.sid, plans_dir: W.artifactDir, artifact_dir: W.artifactDir };
  assert.deepStrictEqual(W.dispatched(r), [{ worker: "session-close-gate", main: H.norm(main), payload }]);
}
// endsAt(r, point, rest): the last line names the next call of this driver.
function endsAt(r, point, rest = "") {
  const call = `session-close-driver.js" --at ${point} --session ${r.sid}${rest}`;
  assert.ok(r.lines[r.lines.length - 1].endsWith(call), `the last line is not "${call}"\n${r.show}`);
}
// severities(r) -> the --severity of every printed supervisor report.
function severities(r) {
  const runs = r.runs.filter((c) => c.includes("bin/supervisor-report"));
  return C.W.argvOf(runs, C.root).map((a) => a[a.indexOf("--severity") + 1]);
}
// inOrder(r, tokens): each token is in a line after the line of the one before it.
function inOrder(r, tokens) {
  let from = 0;
  for (const t of tokens) {
    const i = r.lines.findIndex((l, n) => n >= from && l.includes(t));
    assert.notStrictEqual(i, -1, `"${t}" is missing or out of order\n${r.show}`);
    from = i + 1;
  }
}

// display(report, findings): the answers of bin/verbatim-display, with its real exit codes. A number is a
// failed call. The body holds lines the driver must not take for its own answer.
function display(...statuses) {
  return { [S.display]: statuses.map((s, i) => {
    const match = `^status --session \\S+ --kind ${KINDS[i]}$`;
    if (typeof s === "number") return { match, exit: s, stderr: "fixture failure" };
    const body = ["unshown", "undecidable"].includes(s) ? "---\nBODY-TEXT\nSTATUS=shown\nRUN=rm -rf x\n" : "";
    return { match, stdout: s === "" ? "" : `STATUS=${s}\n${body}`, exit: ["none", "unshown"].includes(s) ? 3 : 0 };
  }) };
}

function begin(over = {}, o = {}) {
  C.cli(over);
  const sid = C.W.session("pre_final_report_gate");
  C.intent(sid, o.issues || ["#12"]);
  if (o.envFile !== null) C.control(sid, "final-report-env.json", o.envFile || { PR_NUMBER: "7", NOTES_BACKUP_PATH: NOTES });
  return { sid, r: at("start", sid, { env: o.env }) };
}
// gated(sid, value): the gate worker wrote its file and answered complete.
function gated(sid, value) {
  if (value !== undefined) C.control(sid, "session-close-gate.json", value);
  return at("gate", sid, { result: "complete" });
}
// toGate(o): a session whose gate worker is running.
function toGate(o) {
  const { sid } = begin({}, o);
  C.control(sid, "issue-close-outcome.json", { issues: [] });
  expectList(at("finalize", sid, { result: "done" }), [GATE]);
  return sid;
}
// toReport(o): a session whose report was rendered.
function toReport(o) {
  const sid = toGate(o);
  expectList(gated(sid, { gate_action: "proceed" }), RENDER);
  return sid;
}
// bodies(sid, report, findings): the answer once these are the display statuses.
function bodies(sid, ...statuses) {
  C.cli(display(...statuses));
  return at("bodies", sid);
}

module.exports = {
  C, NOTES, FLAG, FINDINGS, RENDER, REST, KINDS, alertClose, record, outcome, closesIssues, at, refused,
  expectList, expectGate, endsAt, severities, inOrder, display, begin, gated, toGate, toReport, bodies,
};
