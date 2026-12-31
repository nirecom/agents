"use strict";
// tests/skills/feature-3331-drivers-release-approval.js
// Tests: skills/get-release-approval/scripts/get-release-approval-driver.js
// Tags: TL2, get-release-approval, user-verified, web-merge, skill-driver, directive-output, scope:issue-specific, issue-3331, issue-2944
// #3331: /get-release-approval as driver output. The approval sentinel is printed only by
// `--at present --result presented`, after every check before it has passed.
// TL3 gap (what this test does NOT catch): the Stop hook that asks for the echo after the PR line, and the
// release dialog itself.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { H, S, URL7, step, releaseWorld, expectRun, expectHalt, expectContract, handsOff } = require("./feature-3331-drivers-release/world");

// Assumed API (the driver runs next-step, pm-destination, preflight.sh and pr-link itself):
//   start                      judge (present the pr: line, end the turn) | run (PM contact, web-merge wait or
//                              GA-4) | ask_user (tl4, gate) | judge (reproduction) | stop | blocked
//   pm --result ok|conventional|not-ok        goes on with the preflight | stop
//   gate --result yes|no                      the GATE_RC=3 question
//   tl4 --result answered                     any answer goes on to the presentation
//   present --result presented [--input <json {reason}> on the direct path]   run (the sentinel)
//   reproduction --result script --input <json {script}> | --result waive
//   waive --result approve --input <json {reason}> | --result deny
//   web-merge --result merged|closed|error|already-running|timeout
const [G] = releaseWorld("get-release-approval");
after(G.W.cleanup);
G.checkout();

const VERIFIED = (reason) => `RUN echo <<WORKFLOW_USER_VERIFIED: ${reason}>>`;
const CAT = (token) => `CATEGORY: ${token}\tQUESTION: Did you check ${token}?\n`;
const pre = (o = {}) => `RUN_TL4=${o.tl4 || "ON"}\nGATE_RC=${o.rc === undefined ? 0 : o.rc}\n${(o.cats || []).map(CAT).join("")}`
  + `${o.extra || ""}PR_URL=${o.url === undefined ? URL7 : o.url}\nPR_NUMBER=7\nPREFLIGHT=${o.status || "ok"}\nPREFLIGHT_REASON=${o.reason || ""}\n`;
const begin = (over = {}, o = {}) => {
  G.cli({ [S.preflight]: pre(), ...over });
  const sid = G.W.session("user_verification");
  G.intent(sid, ["#12", "other/app#13"]);
  return { sid, r: G.at("start", sid, o) };
};
const present = (sid, o = {}) => G.at("present", sid, { result: "presented", ...o });
const unsent = (r) => assert.ok(!r.out.includes("<<WORKFLOW_USER_VERIFIED"), r.show);
// expectPresent: the pr: line is handed over and nothing is run yet; notPresentable: no path to the sentinel.
function expectPresent(r) {
  H.assertAction(r, "judge");
  assert.deepStrictEqual(G.commands(r), [], r.show);
  assert.ok(r.lines.includes(`pr: ${URL7} (#7 abc1234)`), r.show);
  unsent(r);
}
const notPresentable = (sid) => expectHalt(G, present(sid), "blocked");

caseBegin("approval: arguments, missing and broken state", "skills/get-release-approval/scripts/get-release-approval-driver.js");
test("approval: arguments, missing and broken state", () => {
  G.cli({ [S.preflight]: pre() });
  expectContract(G, {
    good: ["--at", "present", "--result", "presented", "--session", "sid-usage"], resume: "present", result: "presented",
    begin: () => { const { sid, r } = begin(); expectPresent(r); return sid; },
  });
});
caseEnd();

caseBegin("approval: the PR path echoes only after the presentation", "skills/get-release-approval/scripts/get-release-approval-driver.js");
test("approval: the PR path echoes only after the presentation", () => {
  const { sid, r } = begin();
  expectPresent(r);
  expectRun(G, present(sid), [VERIFIED(`${URL7} \u2014 approving merge to main`)]);
  const web = begin({ [S.preflight]: pre({ status: "merged_on_web" }) });
  expectPresent(web.r);
  expectRun(G, present(web.sid), [VERIFIED(`${URL7} merged via web UI`)]);
});
caseEnd();

caseBegin("approval: another current step prints nothing", "skills/get-release-approval/scripts/get-release-approval-driver.js");
test("approval: another current step prints nothing", () => {
  for (const reason of ["push_branch", "merge_to_main", "cleanup", "workflow-aborted", "web-merge-closed"]) {
    const { sid, r } = begin({ [S.nextStep]: step(reason) });
    expectHalt(G, r);
    assert.strictEqual(G.calls(S.preflight).length, 0, reason);
    notPresentable(sid);
  }
  const { sid, r } = begin({ [S.nextStep]: 1 });
  expectHalt(G, r, "blocked");
  notPresentable(sid);
});
caseEnd();

// An assigned PM reviews before the preflight, on the web-merge path too.
caseBegin("approval: an assigned PM answers before the preflight", "skills/get-release-approval/scripts/get-release-approval-driver.js");
test("approval: an assigned PM answers before the preflight", () => {
  const PM = "DESTINATION=pm\nPM_SESSION_ID=0f0f0f0f\n";
  for (const reason of ["user_verification", "web-merge-pending", "web-merge-not-ready"]) {
    for (const result of ["ok", "conventional", "not-ok"]) {
      const { sid, r } = begin({ [S.nextStep]: step(reason), [S.pmDestination]: PM });
      expectRun(G, r, []);
      assert.ok(handsOff(r, "pm-pre-pr-contact"), r.show);
      assert.strictEqual(G.calls(S.preflight).length, 0);
      notPresentable(sid);
      const next = G.at("pm", sid, { result });
      if (result !== "not-ok") { expectPresent(next); continue; }
      expectHalt(G, next);
      notPresentable(sid);
    }
  }
  const unclear = begin({ [S.pmDestination]: [{ stdout: "DESTINATION=ask\nREASON=ambiguous\n", exit: 3 }] });
  expectRun(G, unclear.r, []);
  assert.ok(handsOff(unclear.r, "pm-pre-pr-contact"), unclear.r.show);
  notPresentable(unclear.sid);
  assert.strictEqual(G.calls(S.preflight).length, 0);
  const failed = begin({ [S.pmDestination]: 1 });
  expectHalt(G, failed.r);
  notPresentable(failed.sid);
});
caseEnd();

const LIVE = { CI: null, CLAUDE_NON_INTERACTIVE: null };
const TL4 = [
  { name: "no category", pre: {} },
  { name: "TL4 off", pre: { tl4: "OFF", cats: ["ui", "auth"] } },
  { name: "TL4 off and the gate failed", pre: { tl4: "OFF", rc: 3 } },
  { name: "one category", pre: { cats: ["ui"], rc: 1 }, ask: "user-verified.tl4-single" },
  { name: "one category, switch unreadable", pre: { tl4: "ERROR", cats: ["ui"], rc: 1 }, ask: "user-verified.tl4-single" },
  { name: "two categories", pre: { cats: ["ui", "auth"], rc: 1 }, ask: "user-verified.tl4-multi" },
  { name: "CI", pre: { cats: ["ui", "auth"], rc: 1 }, env: { ...LIVE, CI: "1" } },
  { name: "non-interactive", pre: { cats: ["ui"], rc: 1 }, env: { ...LIVE, CLAUDE_NON_INTERACTIVE: "1" } },
  { name: "the gate failed in CI", pre: { rc: 3 }, env: { ...LIVE, CI: "1" } },
];
caseBegin("approval: the risk categories are asked before the presentation", "skills/get-release-approval/scripts/get-release-approval-driver.js");
for (const c of TL4) {
  test(`approval: risk categories, ${c.name}`, () => {
    const env = c.env || LIVE;
    const { sid, r } = begin({ [S.preflight]: pre(c.pre) }, { env });
    if (!c.ask) return expectPresent(r);
    H.assertAsk(r, c.ask);
    assert.deepStrictEqual(r.cmds, []);
    for (const token of c.pre.cats) assert.ok(decodeURIComponent(`${r.kv.QUESTION}${r.kv.OPTIONS_DISPLAY}`).includes(`Did you check ${token}?`), r.show);
    notPresentable(sid);
    return expectPresent(G.at("tl4", sid, { result: "answered", env }));
  });
}
test("approval: a gate that could not run is the user's decision", () => {
  for (const [result, goesOn] of [["yes", true], ["no", false]]) {
    const { sid, r } = begin({ [S.preflight]: pre({ rc: 3 }) }, { env: LIVE });
    assert.ok(r.kv.ASK_ID, r.show);
    H.assertAsk(r, r.kv.ASK_ID);
    assert.deepStrictEqual(r.cmds, [], r.show);
    notPresentable(sid);
    const next = G.at("gate", sid, { result, env: LIVE });
    if (goesOn) { expectPresent(next); continue; }
    expectHalt(G, next);
    notPresentable(sid);
  }
});
caseEnd();

caseBegin("approval: a blocked preflight never leads to the sentinel", "skills/get-release-approval/scripts/get-release-approval-driver.js");
test("approval: a blocked preflight never leads to the sentinel", () => {
  const rows = [
    [pre({ status: "blocked", reason: "checks are failing" }), "stop"], [pre({ status: "sideways" }), "blocked"],
    ["RUN_TL4=ON\nGATE_RC=0\n", "blocked"], [1, "blocked"],
  ];
  for (const [answer, action] of rows) {
    const { sid, r } = begin({ [S.preflight]: answer });
    expectHalt(G, r, action);
    notPresentable(sid);
  }
  const { sid, r } = begin({ [S.prLink]: "no PR head could be read; push first\n" });
  expectHalt(G, r);
  assert.ok(!r.out.includes(URL7), "the PR URL is not written without its line");
  notPresentable(sid);
});
caseEnd();

caseBegin("approval: the direct path presents a summary instead of a PR", "skills/get-release-approval/scripts/get-release-approval-driver.js");
test("approval: the direct path presents a summary instead of a PR", () => {
  const { sid, r } = begin({ [S.route]: "ROUTE=direct\n", [S.preflight]: pre({ url: "" }) });
  H.assertAction(r, "judge");
  assert.deepStrictEqual(r.cmds, []);
  assert.strictEqual(G.calls(S.prLink).length, 0);
  notPresentable(sid);
  expectHalt(G, present(sid, { input: { reason: " " } }), "blocked");
  expectHalt(G, present(sid, { input: { reason: "fix a > b" } }), "blocked");
  expectRun(G, present(sid, { input: { reason: "fix the\nport number" } }), [VERIFIED("fix the port number")]);
});
caseEnd();

// The human's merge on the web is the only approval there: no question and no sentinel.
caseBegin("approval: the web-merge channel asks nothing and never echoes", "skills/get-release-approval/scripts/get-release-approval-driver.js");
test("approval: the web-merge channel asks nothing and never echoes", () => {
  const notify = ["#12", "other/app#13"].map((ref) => `RUN_CONTINUE bin/pm-notify record --point merge --issue ${ref}`);
  const web = (status) => {
    const x = begin({ [S.nextStep]: step("web-merge-pending"), [S.preflight]: pre({ status, cats: ["ui", "auth"], rc: 1, extra: "PREFLIGHT_NOTE=reproduction: passed\n" }) }, { env: LIVE });
    unsent(x.r);
    return x;
  };
  const WAIT = "RUN skills/get-release-approval/scripts/wait-web-merge.sh --session <sid> --repo <wt>";
  const pending = web("web_merge_pending");
  expectRun(G, pending.r, [WAIT]);
  assert.deepStrictEqual([pending.r.kv.PR_URL, pending.r.kv.PREFLIGHT_NOTE], [URL7, "reproduction: passed"], pending.r.show);
  notPresentable(pending.sid);
  for (const status of ["web_merge_closed", "web_merge_blocked"]) {
    const { sid, r } = web(status);
    expectHalt(G, r);
    notPresentable(sid);
  }
  const done = web("web_merge_done");
  expectRun(G, done.r, notify);
  notPresentable(done.sid);
  for (const [result, action] of [["merged", "run"], ["closed", "stop"], ["error", "stop"], ["already-running", "stop"], ["timeout", "stop"]]) {
    const { sid } = web("web_merge_pending");
    const r = G.at("web-merge", sid, { result });
    unsent(r);
    if (action === "run") expectRun(G, r, notify);
    else expectHalt(G, r);
    notPresentable(sid);
  }
});
caseEnd();

caseBegin("approval: a web merge records the PR when pr-state names it", "skills/get-release-approval/scripts/get-release-approval-driver.js");
test("approval: a web merge records the PR when pr-state names it", () => {
  const records = (pr) => ["#12", "other/app#13"].map((ref) => `RUN_CONTINUE bin/pm-notify record --point merge --issue ${ref}${pr}`);
  const answer = (url) => ({ stdout: `PR_STATE=MERGED\nPR_NUMBER=7\nPR_MERGE_STATE=CLEAN\nPR_URL=${url}\nPR_HEAD_SHA=abc1234\n` });
  const ways = {
    "preflight saw the merge": (merge) => begin({ [S.nextStep]: step("web-merge-pending"), [S.preflight]: pre({ status: "web_merge_done" }), [S.prState]: merge }).r,
    "the wait saw the merge": (merge) => {
      const { sid } = begin({ [S.nextStep]: step("web-merge-pending"), [S.preflight]: pre({ status: "web_merge_pending" }), [S.prState]: merge });
      return G.at("web-merge", sid, { result: "merged" });
    },
  };
  for (const [name, run] of Object.entries(ways)) {
    expectRun(G, run([{ match: "--merge-state", ...answer(URL7) }]), records(` --pr ${URL7}`));
    for (const merge of [{ exit: 1, stderr: "fixture failure" }, { ...answer(URL7), exit: 1 }, answer("")]) {
      const r = run([{ match: "--merge-state", ...merge }]);
      expectRun(G, r, records(""));
      assert.strictEqual(G.calls(S.prState).filter((c) => c.argv.includes("--merge-state")).length, 1, name);
      unsent(r);
    }
  }
});
caseEnd();

const GAP = pre({ status: "blocked", reason: "bug-fix session without a post-fix reproduction run" });
const WAIVED = "RUN echo <<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: needs a real device>>";
caseBegin("approval: a reproduction gap is run or waived, never skipped", "skills/get-release-approval/scripts/get-release-approval-driver.js");
test("approval: a reproduction gap is run or waived, never skipped", () => {
  const gap = () => {
    const x = begin({ [S.preflight]: GAP });
    H.assertAction(x.r, "judge");
    assert.deepStrictEqual(x.r.cmds, []);
    notPresentable(x.sid);
    return x.sid;
  };
  let sid = gap();
  const script = G.inputFile("exit 0\n");
  const ran = G.at("reproduction", sid, { result: "script", input: { script } });
  expectRun(G, ran, [`RUN bin/workflow/reproduction-evidence run --session <sid> --script ${H.fwd(script)}`]);
  assert.strictEqual(H.norm(G.W.argvOf(ran.runs, G.root)[0].at(-1)), H.norm(script), "the path is one argument");
  notPresentable(sid);
  G.cli({ [S.preflight]: pre() });
  expectPresent(G.at("start", sid));

  sid = gap();
  expectHalt(G, G.at("reproduction", sid, { result: "script" }), "blocked");
  expectHalt(G, G.at("waive", sid, { result: "approve", input: { reason: "needs a real device" } }), "blocked");
  H.assertAsk(G.at("reproduction", sid, { result: "waive" }), "reproduction-evidence.waive");
  expectHalt(G, G.at("waive", sid, { result: "deny" }));
  notPresentable(sid);

  sid = gap();
  H.assertAsk(G.at("reproduction", sid, { result: "waive" }), "reproduction-evidence.waive");
  expectHalt(G, G.at("waive", sid, { result: "approve" }), "blocked");
  expectRun(G, G.at("waive", sid, { result: "approve", input: { reason: "needs a real device" } }),
    [WAIVED, "RUN bin/workflow/reproduction-evidence disclose --session <sid>"]);
  notPresentable(sid);
});
caseEnd();
