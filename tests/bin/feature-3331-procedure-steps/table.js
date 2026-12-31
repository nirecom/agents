"use strict";
// The ordinary way through every module of bin/procedure-steps (#3331), so that each point is reached once.
// No case markers. TABLE[name](P) -> [{title, steps: [[point, {result, input}, want, cli?]], o}] for P.walk().
// Assumed points, results and inputs are the ones in these rows; each entry file states the branches.
const fs = require("node:fs");
const path = require("node:path");
const { S, M1, go, ask, done } = require("./world");
const F = require("./fixtures");

const T = S.triage;
const PPC = "pm-pre-pr-contact";
const PEER = "bin/find-peer --session pm-full-1 --agents-file";
const proposal = { title: "Fixture title", background: "Fixture background", changes: "Fixture change", target_repo: "example/widget", artifact_dir: "C:/x/artifacts" };
const JEV = "RESULT=need-subagent\nTICKET=t-1\nSUBAGENT=fixture-judge\nJEV_INPUT_FILE=C:/x/jev.md\nANSWER_FILE=C:/x/answer.txt\nSOURCES_DIR=C:/x/sources\n";
const judge = (stage, point) => ["start", { input: { point: point || "complexity-judge", stage } },
  go("queried", { cmds: [["bin/workflow/jev-judge query", "--session <sid> ", `--point ${point || "complexity-judge"} `, `--stage ${stage} `]] })];
const FINALIZE = [["bin/workflow/jev-judge finalize", "--session <sid> ", "--ticket t-1 "]];
const contact = (kind, input) => ["start", { result: kind, input }, go("peer"), { [S.pmDestination]: F.PM }];
const plansDraft = (worker, seq) => `C:/x/plans/<sid>-worker-${worker}${seq ? `-${seq}` : ""}.draft.json`;
const DISPATCH = "DISPATCH=C:/x/dispatch\nTARGET_MAIN_ROOT=C:/x/main\nPLANS_DIR=C:/x/plans\n";
const dispatch = (worker) => `C:/x/dispatch ${worker} C:/x/main C:/x/p.json `;
const publish = (worker, seq) => [["bin/worker-dispatch-payload", "--session <sid> ", `--worker ${worker} `, `--draft ${plansDraft(worker, seq)} `, ...(seq ? [`--seq ${seq} `] : [])]];
const DRIFT = "  DRIFT: detail \"payload file\" -> \"payload\" at detail.md:4\n  FIX: write the registered spelling in the text\n";
const CHECK = (step) => [["bin/check-glossary-drift", "--session <sid> ", `--step ${step} `, "--record "]];
const upstreamStart = (format, more) => ["start", { input: { format, round: 2, report: "C:/x/report r2.md", ...more } },
  go("rows", { cmds: [["bin/review-loop-upstream list", "--session <sid> ", `--format ${format} `, "--round 2 ", "--from-report C:/x/report r2.md "]] })];
const LOCATE = [["bin/course-correction-record locate", "--session <sid> "]];
const decide = (id, choice, fmt = "detail-plan") => ["bin/review-loop-upstream decide", `--format ${fmt} `, `--id ${id} `, `--text-hash h-${id} `, `--choice ${choice} `, "--reason "];
const ALERT = "bin/supervisor-write-alert";
const alertStart = { wsid: "wf-1", effective: "eff-1", transcript: "C:/x/transcript 1.jsonl" };

const TABLE = {
  "detail-planner": () => [{ title: "light form", steps: [
    ["start", { result: "light" }, go("draft", { has: ["## Open decisions"], not: ["Files to modify"] })],
    ["draft", { result: "written" }, done()]] }],
  "outline-planner": () => [
    { title: "single approach", steps: [["start", {}, go("choose")], ["choose", { result: "single" }, done({ has: ["SINGLE_APPROACH_JUSTIFIED", "DELIVERY_PLAN"] })]] },
    { title: "revision", steps: [["revise", {}, done({ has: ["ROUND_RESPONSE"] })]] }],
  "web-researcher": () => [{ title: "complete", steps: [
    ["start", { input: { topic: "fixture", artifact_dir: "C:/x/artifacts" } }, go("finish", { has: ["C:/x/artifacts"] })],
    ["finish", { input: { queries: 4, failed_queries: 0, sources: 6, report: "C:/x/artifacts/r 1.md" } }, done({ has: ["STATUS=complete", "C:/x/artifacts/r 1.md"] })]] }],
  "security-scanner": () => [{ title: "findings", steps: [
    ["start", { result: "readable" }, go("report")], ["report", { result: "findings" }, done({ has: ["## Concern Delta"] })]] }],
  "file-investigation": () => [{ title: "up to the archive", steps: [["start", {}, go("files")], ["files", { result: "unclear" }, go("log")],
    ["log", { result: "unclear" }, go("history")], ["history", { result: "unclear" }, go("archive")], ["archive", { result: "clear" }, done()]] }],
  "issue-create-survey": (P) => {
    const artifact = P.inputFile({ schema_version: 3, verdict: "none", candidates: [{ number: 21 }] });
    return [{ title: "two candidates", steps: [
      ["start", { input: proposal }, go("search")],
      ["search", { input: { kw: ["alpha", "beta", "gamma"], st: ["delta", "epsilon", "zeta"] } }, go("hits", { cmds: "gh issue list " })],
      ["hits", { input: { numbers: [21, 22, 21] } }, go("relations", { cmds: [["gh issue view 21 ", "--repo example/widget "], ["gh issue view 22 ", "--repo example/widget "],
        "bin/github-issues/candidate-relations.sh example/widget 21,22 "] })],
      ["relations", { result: 0 }, go("artifact", { has: ["RELATIONS_MODE=batched"] })],
      ["artifact", { file: artifact }, done({ cmds: [`~chmod 600 ${artifact} `], has: ["STATUS=complete"] })]] }];
  },
  "supervisor-alert": () => [
    { title: "codex answered", steps: [
      ["start", { input: alertStart }, go("codex", { cmds: [["bin/supervisor-findings-codex", "--mode alert ", "--sid eff-1 ", "--wsid wf-1 ", "--transcript C:/x/transcript 1.jsonl ", "wf-1-intent.md "]] })],
      ["codex", { input: "STATUS: SUCCESS\nOUTFILE: C:/x/found 1.jsonl\n" }, go("finalize", { cmds: [[ALERT, "--ingest-generated-jsonl C:/x/found 1.jsonl ", "--session-id eff-1 "]] })],
      ["finalize", { result: "notice" }, go("verified", { cmds: [[ALERT, "--last-run-at ", "--cumulative-severity notice ", "--clear-alert-armed-at ", "--set-alert-phase done ", "--session-id eff-1 "],
        ["bin/supervisor-finalize-verify", "--session-id eff-1 "]] })],
      ["verified", { result: 0 }, done()]] },
    { title: "own review", steps: [
      ["start", { input: alertStart }, go("codex", { cmds: "bin/supervisor-findings-codex " })],
      ["codex", { input: "STATUS: SKIPPED\n" }, go("findings")],
      ["findings", { input: [{ categories: "intent", severity: "error", detail: "first" }, { categories: "scope", severity: "notice", detail: "second" }] },
        go("finalize", { cmds: [[ALERT, "--finding-severity error ", "--finding-detail first ", "--finding-reporter supervisor ", "--session-id eff-1 "], [ALERT, "--finding-detail second "]] })]] },
    { title: "acknowledged", steps: [["resume", { input: { effective: "eff-1" } }, done({ cmds: [[ALERT, "--set-alert-phase paused ", "--session-id eff-1 "]] })]] }],
  [PPC]: () => [
    { title: "one contact before the PR", o: { cli: { [S.findPeer]: F.PROBED } }, steps: [
      contact("pre-pr"), ["peer", { input: F.LIST }, go("probed", { has: ["peer-7", "[peer-probe v1] nonce=n7"] })],
      ["probed", { input: F.LIST }, go("sent", { has: [M1, "peer-7"] })], ["sent", { result: "ok" }, go("ack", { cmds: F.wait(600) })],
      ["ack", { result: "received", input: "fixture ack\n" }, go("remarks")], ["remarks", { result: "none" }, done({ cmds: [F.RESUME] })]] },
    { title: "the user chooses the PM", steps: [
      ["start", { result: "pre-pr" }, ask(`${PPC}.owner-unresolved`, "choose"), { [S.pmDestination]: [F.askRule("several-candidates", 2)] }],
      ["choose", { result: 2 }, go("peer"), { [S.pmDestination]: F.PM }],
      ["peer", { input: F.LIST }, ask(`${PPC}.pm-missing`, "missing"), { [S.findPeer]: F.noPeer("not-in-list") }],
      ["missing", { result: "pick", input: { pm: "PM2" } }, go("peer"), { [S.pmDestination]: F.PM }],
      ["peer", { input: F.LIST }, go("sent")], ["sent", { result: "ok" }, go("ack", { cmds: F.wait(600) })],
      ["ack", { result: "timeout" }, ask(`${PPC}.ack-failed`, "unanswered", { cmds: [F.RESUME] })],
      ["unanswered", { result: "continue" }, done()]] },
    { title: "the audited plan has no PM", steps: [
      ["start", { result: "plan", input: { audit_run: "run-1" } }, go("gate", { cmds: [`${S.nextStep} --gate --audit-route pm `] }), { [S.pmDestination]: [F.askRule("several-candidates", 2)] }],
      ["gate", { input: F.gate("audit-wait", { reason: "detail: pm-route:ask", hint: "a (rerun next-step --gate --audit-route pm:PM1) b (rerun next-step --gate --audit-route pm-session:pm-full-2)" }) }, ask("pm-review.no-answer", "gate-choice")],
      ["gate-choice", { result: 2 }, go("gate", { cmds: [`${S.nextStep} --gate --audit-route pm-session:pm-full-2 `] })]] },
    { title: "the review of the PR reached its cap", steps: [
      ["start", { result: "user-verified", input: { pr: 7 } }, go("peer", { cmds: [["~bin/pm-instructions", "--timing before-user-verification ", "--session <sid> "]] }), { [S.pmDestination]: F.PM }],
      ["peer", { input: F.LIST }, go("append", { cmds: [["bin/review-rounds append", "--session <sid> ", "--format pm-review ", "--request ", "--pm-sid pm-full-1 ", "--pr 7 "]] })],
      ["append", { result: 6, input: "review-rounds: pm-review append refused: cap-reached:3\n" }, ask("pm-review.cap-reached", "cap")],
      ["cap", { result: "conventional", input: { reason: "the reviewer is away" } }, done({ cmds: ["echo <<WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN: PR#7 the reviewer is away>> "] })]] }],
  "worker-dispatch": () => [
    { title: "foreground", o: { cli: { [S.paths]: DISPATCH } }, steps: [
      ["start", { input: { worker: "doc-append" } }, go("publish", { has: [plansDraft("doc-append")] })],
      ["publish", {}, go("payload", { cmds: publish("doc-append") })],
      ["payload", { input: "PAYLOAD=C:/x/p.json\n" }, go("result", { cmds: [dispatch("doc-append")] })], ["result", { result: 0 }, done()]] },
    { title: "background", o: { cli: { [S.paths]: DISPATCH } }, steps: [
      ["start", { input: { worker: "test-runner", timeout_seconds: 571 } }, go("publish")], ["publish", {}, go("payload", { cmds: publish("test-runner") })],
      ["payload", { input: "PAYLOAD=C:/x/p.json\n" }, go("notice", { cmds: [F.PAUSE, dispatch("test-runner")], has: ["run_in_background"] })],
      ["notice", {}, go("outcome", { cmds: [F.RESUME, "skills/run-tests/scripts/show-dispatch-outcome.sh --session <sid> "] })],
      ["outcome", { input: "OUTCOME=present\n---\nstatus: passed\n" }, done()]] }],
  "commit-push-dispatch": () => [{ title: "pushed", steps: [
    ["start", { result: "push_branch" }, go("outcome")],
    ["outcome", { input: "status: pushed\nsummary: fixture\n" }, done({ cmds: [["*bin/workflow/handoff-append", "--class E ", "--step push_branch ", "--key commit-push:pushed "]] })]] }],
  "upstream-inconsistency": () => [{ title: "one question", steps: [upstreamStart("detail-plan"),
    ["rows", { input: `${F.row("C1", "ask")}\nDIALOG_SOURCE=${F.source("detail-plan", "C1")}\n` }, go("located", { cmds: LOCATE })],
    ["located", { result: 0, input: "C:/x/transcript 1.jsonl\n" }, go("rows", { cmds: "bin/review-loop-upstream list ", has: ["C:/x/transcript 1.jsonl"] })],
    ["rows", { input: `${F.row("C1", "ask")}\nDIALOG_SOURCE=${F.source("detail-plan", "C1")}\n` }, ask(F.source("detail-plan", "C1"), "answer")],
    ["answer", { input: { C1: { choice: "A", reason: "follow the outline" } } }, done({ cmds: [decide("C1", "A")], has: ["REVISE=C1"] })]] }],
  "confirm-plan": () => [
    { title: "approved in the dialog", steps: [
      ["start", { result: "detail" }, { action: "present", next: "confirmed" }, { [S.nextStep]: F.gate("ask") }],
      ["confirmed", { input: { summary: "the fixture plan" } }, done({ cmds: ["echo <<WORKFLOW_CONFIRM_DETAIL: the fixture plan>> "] })]] },
    { title: "approved scope change", steps: [
      ["start", { result: "detail" }, { action: "present-and-stop", next: "scope-approved" }, { [S.nextStep]: F.gate("present-and-stop") }],
      ["scope-approved", {}, done(), { [S.nextStep]: [{ match: "--scope-change-approved", stdout: F.gate("proceed") }, { stdout: F.gate("present-and-stop") }] }]] }],
  "glossary-drift": () => [
    { title: "a finding is fixed and checked again", steps: [
      ["start", { result: "detail" }, go("checked", { cmds: CHECK("detail") })], ["checked", { result: 1, input: DRIFT }, go("decide", { has: ["FINDING:", "payload file"] })],
      ["decide", { result: "fixed" }, go("checked", { cmds: CHECK("detail") })], ["checked", { result: 0 }, done()]] },
    { title: "a reviewer's concern", steps: [
      ["reviewer", { result: "code", input: { id: "C3", term: "payload", reason: "kept as is" } },
        done({ cmds: [["bin/concern-ledger accept", "--session-id <sid> ", "--format review-security-shared ", "--id C3 ", "--reason kept as is "]] })]] }],
  "jev-judge": () => [
    { title: "with the subagent", steps: [judge("write-code"),
      ["queried", { result: 0, input: JEV }, go("answered", { has: ["fixture-judge", "C:/x/jev.md", "C:/x/answer.txt", "C:/x/sources"] })],
      ["answered", {}, go("finalized", { cmds: FINALIZE })],
      ["finalized", { result: 0, input: "RESULT=ok\nSETTLE=ok\nSIGNALS_CSV=S1-a,S2-b\n" }, done({ cmds: [["bin/workflow/derive-complexity-level", "--stage write_code ", "--signals S1-a,S2-b "]] })]] },
    { title: "without the judge", steps: [judge("write-code"),
      ["queried", { result: 3, input: "" }, go("failsafe", { cmds: [["bin/workflow/jev-judge failsafe", "--session <sid> ", "--point complexity-judge ", "--stage write-code ", "--ticket - "]] })],
      ["failsafe", { result: 2, input: "" }, done({ cmds: [["bin/workflow/derive-complexity-level", "--stage write_code ", "--signals S0-undecidable "]] })]] }],
  "notes-promotion": (P) => {
    const n = F.notes(P, { finalList: F.FINAL, testFailureHandoff: [F.entry("dddddddd", 9, "a failing test")] });
    return [{ title: "one of two options is filed", o: { cli: n.cli }, steps: [
      ["start", { input: F.CALLER }, go("handoff", { cmds: [`${T} handoff ${n.file} 9 `] })],
      ["handoff", { input: "handoff: accepted\n" }, go("prepared", { cmds: [[`${T} consult prepare ${n.file} `, "--session <sid> ", "--closes 7 "]] })],
      ["prepared", { input: F.prepared(F.SELF) }, go("self", { has: ["The follow-ups are judged in this session.", F.SELF] })],
      ["self", {}, go("resolved", { cmds: [[`${T} consult resolve ${n.file} `, "--session <sid> ", `--self-file ${F.SELF} `]] })],
      ["resolved", { input: F.RESOLVED }, go("dialog", { cmds: [[`${T} consult dialog ${n.file} `, "--session <sid> "]] })],
      ["dialog", { input: F.DIALOG }, ask("notes-promotion.final-list", "answer")],
      ["answer", { input: { selected: ["One finding"] } }, go("filed", { has: ["NEXT_SKILL=issue-create", "--finding-key aaaaaaaa"] })],
      ["filed", { result: "created", input: { number: 21 } }, done({
        cmds: [[`${T} annotate ${n.file} `, " 21 "], [`${T} dispose ${n.file} `, "key=bbbbbbbb,key=cccccccc discard "]],
        has: ["[declined] second", "[declined] third", "turn the fixture lamp off"] })]] }];
  },
  "pm-notify": () => [{ title: "one note, one probe", o: { cli: { [S.findPeer]: F.PROBED } }, steps: [
    ["start", {}, go("note", { cmds: ["bin/pm-notify next "] })],
    ["note", { input: "SEND\nID=note-1\nPM_ID=PM1\nPM_NAME=pm-one\nSESSION=pm-full-1\nISSUE=#7\nPOINT=plan-approved\n" }, go("peer")],
    ["peer", { input: F.LIST }, go("probed", { has: ["peer-7", "[peer-probe v1] nonce=n7"] })],
    ["probed", { input: F.LIST }, go("sent", { has: [M1, "peer-7", "plan-approved", "#7"] })],
    ["sent", { result: "ok" }, go("ack", { cmds: F.wait(60) })],
    ["ack", { result: "received", input: "fixture ack\n" }, go("note", { cmds: [F.RESUME, "bin/pm-notify settle --id note-1 --result ack ", "bin/pm-notify next "] })],
    ["note", { input: "" }, done()]] }],
  "pml2-kpi": () => [{ title: "a broken HARD line", steps: [["start", {}, go("line", { has: ["qcd-kpi-report"] })],
    ["line", { input: { id: "C-wps", level: "HARD", days: 0, owner: "PM1", issue: "example/widget#7", max_fixers: 2 } }, go("reserved", { cmds: [["bin/qcd-kpi reserve-fixer", "--issue example/widget#7 "]] })],
    ["reserved", { result: 0 }, done({ has: ["PM1"], not: ["bin/pm-notify"] })]] },
  { title: "the fix is dropped", steps: [["release", { input: { issue: "example/widget#7" } }, done({ cmds: [["bin/qcd-kpi release-fixer", "--issue example/widget#7 "]] })]] }],
  "append-vs-new": () => [{ title: "a language without tests", steps: [
    ["start", { input: { caller: "write-tests", add_lines: 40, groups: [["bin/a.js"], ["bin/tool.rb"]] } }, ask("write-tests.unsupported-language", "answer"),
      { [S.finder]: F.tsv([F.APPEND, F.UNSUPPORTED]) }],
    ["answer", { result: "skip" }, done({ has: ["tests/bin/a.js"] }), { [S.finder]: F.tsv([F.APPEND]) }]] }],
  "user-verified": () => [{ title: "one category", steps: [
    ["start", {}, ask("user-verified.tl4-single", "tl4", { has: ["Did you check ui?"] }), { [S.preflight]: F.preflight({ rc: 1, cats: ["ui"] }) }],
    ["tl4", { result: "yes" }, go("echo", { has: ["pr: https://github.com/example/widget/pull/7 (#7 abc1234)"] })],
    ["echo", { input: { reason: "PR #7 is ready" } }, done({ cmds: ["echo <<WORKFLOW_USER_VERIFIED: PR #7 is ready>> "] })]] }],
};

// diverged(P, o) -> the cwd of a real repository ahead of and behind origin/main; o: {rewritten, noLog, noLocal}.
function diverged(P, o = {}) {
  const dir = P.W.repo("diverged repo");
  const g = (...a) => P.W.git(dir, ...a).trim();
  const main = g("symbolic-ref", "--short", "HEAD");
  const commit = (parent, name) => g("commit-tree", `${parent}^{tree}`, "-p", parent, "-m", name);
  const base = g("rev-parse", "HEAD");
  const old = commit(base, "remote one");
  if (!o.noLog) g("update-ref", "--create-reflog", "-m", "fetch", `refs/remotes/origin/${main}`, old);
  g("-c", `core.logAllRefUpdates=${!o.noLog}`, "update-ref", "-m", "fetch", `refs/remotes/origin/${main}`, commit(o.rewritten ? base : old, "remote two"));
  if (o.rewritten) g("update-ref", `refs/heads/${main}`, old);
  if (!o.noLocal) g("commit", "-q", "--allow-empty", "-m", "local one");
  g("config", `branch.${main}.remote`, "origin");
  g("config", `branch.${main}.merge`, `refs/heads/${main}`);
  return { dir, main, old };
}
TABLE["diverged-main"] = (P) => {
  const kept = diverged(P);
  const lost = diverged(P, { rewritten: true, noLog: true });
  return [{ title: "the remote only advanced", o: { cwd: kept.dir }, steps: [["start", {}, done({ cmds: [`git merge --no-edit origin/${kept.main} `] })]] },
    { title: "the old remote commit is unknown", o: { cwd: lost.dir }, steps: [["start", {}, { action: "ask_user", next: "commit" }],
      ["commit", { result: lost.old }, { action: "ask_user", next: "approved", has: [`git rebase --onto origin/${lost.main} ${lost.old} ${lost.main}`] }],
      ["approved", { result: "no" }, { action: "stop" }]] }];
};

// The reviewer of a plan format when the codex CLI is unusable: [format, stage, reviewer, plan suffixes of the
// tradeoffs, leaf of the saved report, leaf of the draft].
const FALLBACKS = [
  ["outline-plan", "make-outline-plan", "outline-reviewer", ["intent"], "outline-fallback-raw.md", "outline.md"],
  ["detail-plan", "make-detail-plan", "detail-reviewer", ["outline", "intent"], "detail-fallback-raw.md", "detail.md"],
  ["security-plan", "review-plan-security", "plan-security-reviewer", ["outline", "intent"], "security-plan-fallback-raw.md", "detail.md"],
];
const BRIEF = "FALLBACK_ROUND=1\nC1 [HIGH] an earlier concern\n";
// fallbackSteps(P, row, brief) -> {sid, steps}: the whole way, with the saved report in place.
function fallbackSteps(P, [format, stage, reviewer, , raw], brief = BRIEF) {
  const sid = P.W.session("workflow_init");
  fs.writeFileSync(path.join(P.W.plansDir, `${sid}-${raw}`), "## Codex Plan Review: APPROVED\n");
  const wrapper = `skills/${stage}/scripts/run-codex-review-loop.sh`;
  return { sid, steps: [["start", { result: format }, go("brief", { cmds: [[wrapper, "--fallback-brief "]] })],
    ["brief", { result: 0, input: brief }, go("report", { has: [reviewer, "fixture-model", "C:/x/accepted tradeoffs.md", `<sid>-${raw}`] })],
    ["report", {}, done({ cmds: [[wrapper, "--prestaged-report ", `<sid>-${raw} `, `--prestaged-producer ${reviewer} `, "--prestaged-exec PERFORMED "]] })]] };
}
TABLE["codex-review-fallback"] = (P) => FALLBACKS.map((row) => {
  const { sid, steps } = fallbackSteps(P, row);
  return { title: row[0], o: { sid }, steps };
});

module.exports = { TABLE, FALLBACKS, BRIEF, fallbackSteps, PPC, PEER, proposal, judge, FINALIZE, JEV, contact, DISPATCH, dispatch, publish, plansDraft, DRIFT, CHECK, upstreamStart, LOCATE, decide, ALERT, alertStart, diverged };
