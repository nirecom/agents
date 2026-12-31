"use strict";
// tests/skills/feature-3331-drivers-issues-sweep.js
// Tests: skills/sweep-issues/scripts/sweep-issues-driver.js
// Tags: TL2, sweep-issues, skill-driver, directive-output, relay, retry, scope:issue-specific, issue-3331
// #3331: the branches of /sweep-issues (SI) as driver output, relaying bin/sweep-issues.sh and pipeline.js.
// TL3 gap (what this test does NOT catch): real auditors on real issues, and a live session showing the approval dialog.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const H = require("./feature-3331-drivers/harness");
const { makeParts } = require("./feature-3331-drivers-issues/parts");

// Assumed API. The driver itself runs the scan and the NEXT= commands: they write the candidate store, never GitHub.
//   --at start [--input <json array: the user's flags>]  -> launch-auditors | ask_user | run | done | stop
//   --at audited  -> the same; runs the relayed NEXT= command, once more when it exits 1
//   --at answer --input <json [{category, answer: all|some|decline, numbers?}]>  -> run | ask_user | done | stop
//   --at answer --result dismissed  -> stop
const W = H.makeWorld();
after(W.cleanup);
const P = makeParts(W, "skills/sweep-issues/scripts/sweep-issues-driver.js", {
  scan: { rel: "bin/sweep-issues.sh", writes: () => false },
  pipeline: { rel: "bin/sweep-issues/pipeline.js", writes: (a) => !["ingest", "decide"].includes(a[0]) },
  close: { rel: "bin/sweep-issues/close-batch.sh", writes: () => true },
}, { "skills/sweep-issues/.fixture": "" }, {
  "pipeline ingest": { needs: ["--survey", "--repo", "--repo-root", "--session"], may: ["--store-dir"] },
  "pipeline decide": { needs: ["--token", "--category", "--answer", "--repo", "--repo-root", "--session"], may: ["--numbers", "--store-dir"] },
  close: { needs: ["--repo", "--repo-root", "--session"], may: ["--store-dir"] },
});
const ROOT = H.fwd(P.run.root);
const REPO_ROOT = "/srv/it's a repo";
// The words every printed command ends with (bin/sweep-issues/pipeline/actions.js); fixture() puts the session in for @SID@.
const TAIL = "--repo fixture-org/fixture-repo --repo-root '/srv/it'\\''s a repo' --session @SID@";
const tailArgs = (sid) => ["--repo", "fixture-org/fixture-repo", "--repo-root", REPO_ROOT, "--session", sid];
const NEXT = (verb, more) => `NEXT=node '${ROOT}/bin/sweep-issues/pipeline.js' ${verb} ${more} ${TAIL}`;

const TOKEN = "a1b2c3d4";
const DISPATCH = `ACTION=dispatch\nSURVEY=s1\nDISPATCH=1\t/srv/a dir/batch-1.json\t/srv/a dir/result-1.json\nDISPATCH=2\t/srv/a dir/batch-2.json\t/srv/a dir/result-2.json\n${NEXT("ingest", "--survey s1")}\n`;
const ask = (...cats) => `ACTION=ask\nTOKEN=${TOKEN}\n${cats.map((c, i) => `QUESTION: category=${c} numbers=${10 + i} ${20 + i}\n`).join("")}${NEXT("decide", `--token ${TOKEN}`)}\n`;
const COMMAND = `bash '${ROOT}/bin/sweep-issues/close-batch.sh' ${TAIL}`;
const EXECUTE = `ACTION=execute\nCOMMAND=${COMMAND}\n`;
const DONE = "ACTION=done\nREASON=nothing-approved\n";
const SCAN = "# sweep-issues (scan)\nTIER1-META: issue=9 verdict=all-closed open=- title=ACTION=done\n";
const SUMMARY = "SUMMARY: scanned=3 errors=0\nPARTIAL: issue=9\nNOTE: fixture\n";

const seq = (match, ...outs) => ({ match, seq: outs.map((o) => (typeof o === "string" ? { stdout: o } : o)) });
// fixture({scan, ingest, decide}): each a text, an answer, or a list of answers for successive calls.
function fixture(o) {
  const list = (v) => [].concat(v === undefined ? DONE : v);
  const sid = W.session("workflow_init");
  const spec = { scan: [seq("", ...list(o.scan))], pipeline: [seq("^ingest", ...list(o.ingest)), seq("^decide", ...list(o.decide))], close: { exit: o.close || 0 } };
  P.answers(JSON.parse(JSON.stringify(spec).replaceAll("@SID@", sid)));
  return sid;
}
const at = (sid, point, ...more) => P.drive(["--at", point, "--session", sid, ...more]);
const answer = (sid, ...answers) => at(sid, "answer", "--input", P.input(answers));
const ran = (r) => r.did.filter((c) => c.name === "pipeline").map((c) => c.args);
function assertRelayed(r, text, skip = /^(ACTION|NEXT)=/) {
  for (const l of text.split("\n").filter((x) => x && !skip.test(x))) assert.ok(r.lines.includes(l), `not relayed: ${l}\n${r.show}`);
}

caseBegin("SI-1-2-start", "skills/sweep-issues/scripts/sweep-issues-driver.js");
test("SI-1: the scan gets the user's flags verbatim and this session", () => {
  const sid = fixture({ scan: `${SCAN}${DONE}` });
  const flags = ["--deep-count", "12", "--repo-root", "C:\\a dir\\it's", "--survey-only"];
  const r = at(sid, "start", "--input", P.input(flags));
  assert.deepStrictEqual(r.did.map((c) => [c.name, c.args, c.env.CLAUDE_CODE_SESSION_ID]), [["scan", flags, sid]]);
  assert.deepStrictEqual(at(sid, "start").did.map((c) => c.args), [[]]);
});
test("SI-2: every action of the scan is relayed with its lines", () => {
  for (const [out, action] of [[DISPATCH, "launch-auditors"], [ask("tier-1", "1"), "ask_user"], [EXECUTE, "run"], [DONE, "done"], ["ACTION=done\nREASON=skipped\n", "done"]]) {
    const r = at(fixture({ scan: `${SCAN}${out}${SUMMARY}` }), "start");
    H.assertAction(r, action);
    assertRelayed(r, SUMMARY + out, /^(ACTION|NEXT|COMMAND|TOKEN)=/);
    if (action !== "run") assert.deepStrictEqual(r.cmds, []);
  }
});
test("SI-2: with two actions in one output, the last one counts", () => {
  for (const [out, action] of [[`${DISPATCH}${DONE}`, "done"], [`${DONE}${DISPATCH}`, "launch-auditors"]]) {
    H.assertAction(at(fixture({ scan: out }), "start"), action);
  }
});
test("SI-2: an unknown or missing action, a failed scan and a usage error stop", () => {
  for (const scan of ["ACTION=other\nNEXT=echo x\n", SCAN, { exit: 1, stdout: `${SCAN}ACTION=done\nREASON=band-failed\n` }, { exit: 1, stderr: "fixture" }, { exit: 2, stderr: "usage" }]) {
    H.assertHalt(at(fixture({ scan }), "start"), "stop");
  }
});
caseEnd();

caseBegin("SI-3-auditors", "skills/sweep-issues/scripts/sweep-issues-driver.js");
test("SI-3: after one round the relayed command runs once, with its quoted words whole", () => {
  const sid = fixture({ scan: DISPATCH, ingest: ask("1") });
  at(sid, "start");
  const r = at(sid, "audited");
  H.assertAsk(r, "sweep-issues.apply-candidates");
  assert.deepStrictEqual(ran(r), [["ingest", "--survey", "s1", ...tailArgs(sid)]]);
});
test("SI-3: further rounds launch auditors again, each with its own command", () => {
  const second = DISPATCH.replace(/s1/g, "s2");
  const sid = fixture({ scan: DISPATCH, ingest: second });
  at(sid, "start");
  const r = at(sid, "audited");
  H.assertAction(r, "launch-auditors");
  assertRelayed(r, second);
  P.answers({ pipeline: [seq("^ingest", DONE)] });
  const last = at(sid, "audited");
  H.assertAction(last, "done");
  assert.deepStrictEqual(ran(last), [["ingest", "--survey", "s2", ...tailArgs(sid)]]);
});
for (const [label, ingest, runs, action] of [
  ["one exit 1 is tried again", [{ exit: 1 }, DONE], 2, "done"],
  ["a second exit 1 stops", [{ exit: 1 }, { exit: 1, stdout: "ACTION=done\nREASON=store-broken\n" }, DONE], 2, "stop"],
  ["a usage error is not tried again", [{ exit: 2, stderr: "usage" }, DONE], 1, "stop"],
  ["an unknown action stops", "ACTION=other\n", 1, "stop"],
  ["a missing action stops", "SUMMARY: x\n", 1, "stop"],
]) {
  test(`SI-3: ${label}`, () => {
    const sid = fixture({ scan: DISPATCH, ingest });
    at(sid, "start");
    const r = at(sid, "audited");
    H.assertAction(r, action);
    assert.strictEqual(ran(r).length, runs, r.show);
    if (action === "stop") H.assertHalt(r, "stop");
  });
}
caseEnd();

caseBegin("SI-4-answers", "skills/sweep-issues/scripts/sweep-issues-driver.js");
test("SI-4: every question is relayed, more than one dialog holds included", () => {
  const all = ask("tier-1", "1", "2", "3", "4", "5", "6", "7");
  const r = at(fixture({ scan: all }), "start");
  H.assertAsk(r, "sweep-issues.apply-candidates");
  assertRelayed(r, all, /^(ACTION|NEXT|TOKEN)=/);
});
test("SI-4: one decide per answer in order; only the last action counts", () => {
  const decided = (n) => `DECIDED: ${n}\n`;
  const sid = fixture({ scan: ask("tier-1", "1", "2"), decide: [`${decided(1)}${ask("1", "2")}`, `DECIDE-REJECTED: category=1 reason=stale\n${ask("2")}`, `${decided(3)}${EXECUTE}`] });
  at(sid, "start");
  const r = answer(sid, { category: "tier-1", answer: "all" }, { category: "1", answer: "some", numbers: "11 21" }, { category: "2", answer: "decline" });
  H.assertAction(r, "run");
  assert.deepStrictEqual(ran(r), [["tier-1", "all"], ["1", "some", "--numbers", "11 21"], ["2", "decline"]]
    .map(([category, ...said]) => ["decide", "--token", TOKEN, ...tailArgs(sid), "--category", category, "--answer", ...said]));
  assertRelayed(r, `${decided(1)}DECIDE-REJECTED: category=1 reason=stale\n${decided(3)}`);
});
test("SI-4: an action asking again asks again; nothing approved is done; a failing decide stops", () => {
  for (const [decide, action] of [[`ASK-AGAIN: category=1\n${ask("1")}`, "ask_user"], [DONE, "done"], [{ exit: 1, stdout: EXECUTE }, "stop"], ["ACTION=other\n", "stop"]]) {
    const sid = fixture({ scan: ask("1"), decide });
    at(sid, "start");
    const r = answer(sid, { category: "1", answer: "all" });
    H.assertAction(r, action);
    assert.deepStrictEqual(r.cmds, []);
  }
});
test("SI-4: an unclear answer decides nothing", () => {
  const sid = fixture({ scan: ask("1") });
  at(sid, "start");
  for (const bad of [[{ category: "1", answer: "some" }], [{ category: "1", answer: "some", numbers: " " }], [{ category: "7", answer: "all" }], [{ category: "1", answer: "yes" }], [], "text",
    [{ category: "1", answer: "all" }, { category: "1", answer: "decline" }]]) {
    const r = at(sid, "answer", "--input", P.input(bad));
    H.assertHalt(r, "blocked");
    assert.deepStrictEqual(ran(r), []);
  }
  const r = at(sid, "answer", "--result", "dismissed");
  H.assertHalt(r, "stop");
  assert.deepStrictEqual(ran(r), []);
});
caseEnd();

caseBegin("SI-5-execute", "skills/sweep-issues/scripts/sweep-issues-driver.js");
test("SI-5: one round with one answer closes between its two sentinels", () => {
  const sid = fixture({ scan: DISPATCH, ingest: ask("1"), decide: EXECUTE });
  at(sid, "start");
  at(sid, "audited");
  const r = answer(sid, { category: "1", answer: "all" });
  H.assertAction(r, "run");
  const begin = "<<WORKFLOW_ISSUE_CLOSE_VERIFIED: sweep-issues approved candidates>>";
  const end = "<<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: sweep-issues approved candidates done>>";
  assert.deepStrictEqual(W.argvOf(r.runs, P.run.root), [["echo", begin], ["bash", `${ROOT}/bin/sweep-issues/close-batch.sh`, ...tailArgs(sid)], ["echo", end]]);
  assert.strictEqual(r.runs[1], COMMAND.replace("@SID@", sid), "COMMAND= is relayed as printed");
  assert.strictEqual(r.cmds[0].kind, "RUN", "nothing closes when the window did not open");
  const p = P.play(r);
  assert.deepStrictEqual(p.did.map((c) => [c.name, c.args]), [["close", tailArgs(sid)]]);
  assert.ok(p.out.includes(end), r.show);
});
test("SI-5: the window is closed even when the close command failed", () => {
  const r = at(fixture({ scan: EXECUTE, close: 1 }), "start");
  assert.ok(P.play(r).out.includes("WORKFLOW_ISSUE_CLOSE_VERIFIED_END"), r.show);
});
test("SI-5: an execute action without a command stops", () => H.assertHalt(at(fixture({ scan: "ACTION=execute\n" }), "start"), "stop"));
caseEnd();

caseBegin("SI-common-arguments-and-state", "skills/sweep-issues/scripts/sweep-issues-driver.js");
test("SI-common: argument errors exit 2", () => {
  fixture({});
  H.assertUsage(P.run, ["--at", "start", "--session", "sid-usage"], [["--at", "answer", "--session", "sid-usage"], ["--at", "answer", "--session", "sid-usage", "--result", "bogus"]]);
});
test("SI-common: a point out of turn, a broken state and a bad input are blocked and run nothing", () => {
  const sid = fixture({ scan: ask("1") });
  const one = () => answer(sid, { category: "1", answer: "all" });
  const blocked = (...rs) => { for (const r of rs) { H.assertHalt(r, "blocked"); assert.deepStrictEqual(ran(r), []); } };
  blocked(at(sid, "audited"), one());
  at(sid, "start");
  blocked(at(sid, "audited"));
  W.breakControl(sid);
  blocked(at(sid, "audited"), one());
  for (const text of ["{broken", JSON.stringify({ a: 1 }), JSON.stringify([1])]) blocked(at(sid, "start", "--input", P.input(text)));
  blocked(at(sid, "start", "--input", path.join(W.tmp, "absent")));
});
caseEnd();
