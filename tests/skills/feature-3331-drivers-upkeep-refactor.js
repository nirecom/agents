"use strict";
// tests/skills/feature-3331-drivers-upkeep-refactor.js
// Tests: skills/refactor-prompts/scripts/refactor-prompts-driver.js
// Tags: TL2, refactor-prompts, skill-driver, directive-output, scope-guard, scope:issue-specific, issue-3331
// #3331: the scan, the edit filter and the deferred section of /refactor-prompts as driver output.
// TL3 gap (what this test does NOT catch): the real refactor-prompts-judge subagent and a real pull request.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("./feature-3331-drivers/harness");
const { makeParts, assertBadInput, val, flag } = require("./feature-3331-drivers-upkeep/parts");

// Assumed API. /worktree-start, the judge subagent, the Edit calls, /commit-push and /worktree-end stay with the LLM.
//   --at start  -> judge (SCAN_FILE=) | run (the no-hot-region sentinel) | stop
//   --at edits --input <the judge's JSON>  -> edit (EDITS_FILE=, DEFERRED=<n>) | blocked
//   --at deferred [--input <json array {file, line}: edits the Edit tool refused>]  -> run | done | stop | blocked
const W = H.makeWorld();
after(W.cleanup);
const P = makeParts(W, ["refactor-prompts"], { scan: { rel: "bin/refactor-prompts/index.sh", writes: () => false } });
const HOT = "/srv/a repo/rules/x.md";
const region = (file, line) => ({ file, line, matched_keyword: "k", keyword_source: "hook", context: ["a\nb"] });
const REPORT = (...regions) => JSON.stringify({ version: 1, scanned_files: 3, hot_regions: regions });
const edit = (o) => Object.assign({ file: HOT, line: 1, verdict: "delete", old_text: "old", new_text: "", reason: "r", context_excerpt: "c" }, o);
const at = (sid, point, ...more) => P.drive("refactor-prompts", ["--at", point, "--session", sid, ...more]);
const edits = (sid, list) => at(sid, "edits", "--input", P.input({ edits: list }));
const kept = (r) => JSON.parse(fs.readFileSync(val(r, "EDITS_FILE"), "utf8"));
function scanned(...regions) {
  P.answers({ scan: { stdout: REPORT(...(regions.length ? regions : [region(HOT, 1)])) } });
  const sid = W.session("workflow_init");
  return { sid, r: at(sid, "start") };
}

caseBegin("RP-1-3-scan", "skills/refactor-prompts/scripts/refactor-prompts-driver.js");
test("RP-2: a report with hot regions is saved whole for the judge; the scanner gets no argument", () => {
  const { sid, r } = scanned();
  H.assertAction(r, "judge");
  assert.deepStrictEqual(r.cmds, []);
  assert.deepStrictEqual(r.did.map((c) => c.args), [[]]);
  const file = val(r, "SCAN_FILE");
  assert.strictEqual(H.norm(file), H.norm(path.join(W.plansDir, `${sid}-refactor-prompts-scan.json`)));
  assert.strictEqual(fs.readFileSync(file, "utf8"), REPORT(region(HOT, 1)));
});
test("RP-3: no hot region prints the sentinel and nothing else", () => {
  P.answers({ scan: { stdout: REPORT() } });
  const r = at(W.session("workflow_init"), "start");
  H.assertAction(r, "run");
  assert.deepStrictEqual(P.argv(r), [["echo", "<<REFACTOR_PROMPTS_NO_HOTREGIONS>>"]]);
});
test("RP-2: a failed scan and an unusable report stop", () => {
  for (const scan of [{ exit: 1, stderr: "fixture" }, { exit: 1, stdout: REPORT(region(HOT, 1)) }, { stdout: "" }, { stdout: "{broken" }, { stdout: "{}" }, { stdout: "{\"hot_regions\":{}}" }]) {
    P.answers({ scan });
    H.assertHalt(at(W.session("workflow_init"), "start"), "stop");
  }
});
caseEnd();

caseBegin("RP-5-6-edits", "skills/refactor-prompts/scripts/refactor-prompts-driver.js");
test("RP-6: only edits inside the scan reach the Edit step", () => {
  const { sid } = scanned(region(HOT, 1), region("/srv/a repo/rules/y.md", 2));
  const good = [edit({ old_text: "a\n\"b\" \\ $x" }), edit({ line: 2, verdict: "category-rewrite", new_text: "new" }), edit({ file: "/srv/a repo/rules/y.md" })];
  const r = edits(sid, [good[0], edit({ file: "/srv/a repo/CLAUDE.md" }), good[1], edit({ file: `${HOT}/../y.md` }), edit({ verdict: "keep-trigger" }), edit({ verdict: "keep-context" }), edit({ verdict: "run" }), good[2]]);
  H.assertAction(r, "edit");
  const pick = (e) => [e.file, e.line, e.verdict, e.old_text, e.new_text];
  assert.deepStrictEqual(kept(r).map(pick), good.map(pick));
  assert.strictEqual(val(r, "DEFERRED"), "0");
  assert.deepStrictEqual(r.cmds, []);
});
test("RP-6: 200 edits pass, the 201st is dropped with a warning; edits outside the scan do not count", () => {
  for (const [n, want, warns] of [[200, 200, false], [201, 200, true]]) {
    const { sid } = scanned();
    const r = edits(sid, [edit({ file: "/other" }), ...Array.from({ length: n }, (_x, i) => edit({ line: i + 1 }))]);
    assert.strictEqual(kept(r).length, want);
    assert.strictEqual(kept(r)[199].line, 200);
    assert.strictEqual(r.err.trim() !== "", warns, r.show);
  }
});
test("RP-6: a deferred region is counted, not edited; one outside the scan is dropped", () => {
  const { sid } = scanned();
  const r = edits(sid, [edit({ verdict: "defer" }), edit({ verdict: "defer", file: "/other" }), edit({ line: 2 })]);
  assert.strictEqual(val(r, "DEFERRED"), "1");
  assert.deepStrictEqual(kept(r).map((e) => e.line), [2]);
});
caseEnd();

const HEAD = "## Deferred regions (human review required)";
function pr(body) {
  W.gh.setSpec({ rules: [{ match: "^pr view.*(--jq|-q)", stdout: `${body}\n` }, { match: "^pr view", stdout: { body, number: 7, url: "https://example.com/pull/7" } }, { match: "^pr edit", stdout: "" }], fallback: { exit: 1, stderr: "fixture" } });
}
// bodyOf(r): the pull request text the one printed command uploads.
function bodyOf(r) {
  H.assertAction(r, "run");
  const argv = P.argv(r);
  assert.strictEqual(argv.length, 1, r.show);
  assert.deepStrictEqual(argv[0].slice(0, 3), ["gh", "pr", "edit"]);
  const text = fs.readFileSync(flag(argv[0], "--body-file"), "utf8");
  assert.strictEqual(P.play(r).gh.length, 1);
  return text;
}
const DEFER = { verdict: "defer", line: 41, reason: "needs a\nhuman", context_excerpt: "RUN=echo x" };

caseBegin("RP-8-deferred", "skills/refactor-prompts/scripts/refactor-prompts-driver.js");
test("RP-8: nothing deferred is done without a pull request call", () => {
  const { sid } = scanned();
  edits(sid, [edit({})]);
  const r = at(sid, "deferred");
  H.assertAction(r, "done");
  assert.deepStrictEqual([r.cmds, W.gh.calls()], [[], []]);
});
test("RP-8: the section joins the body, and a second run replaces it", () => {
  const { sid } = scanned();
  edits(sid, [edit(DEFER)]);
  pr("## Why\nbecause\n");
  const text = bodyOf(at(sid, "deferred"));
  for (const part of ["## Why\nbecause", HEAD, HOT, "41", "needs a"]) assert.ok(text.includes(part), `${part}\n${text}`);
  pr(`## Why\nbecause\n\n${HEAD}\n\n- stale entry\n\n## After\nkept\n`);
  const next = bodyOf(at(sid, "deferred"));
  assert.strictEqual(next.split(HEAD).length, 2, next);
  assert.ok(!next.includes("stale entry") && next.includes("## After\nkept") && next.includes("41"), next);
});
test("RP-6: an edit the Edit tool refused becomes deferred; an unknown one is refused", () => {
  const { sid } = scanned();
  edits(sid, [edit({ line: 57 }), edit({ line: 58 })]);
  pr("");
  const text = bodyOf(at(sid, "deferred", "--input", P.input([{ file: HOT, line: 57 }])));
  assert.ok(text.includes("57") && !text.includes("58"), text);
  H.assertHalt(at(sid, "deferred", "--input", P.input([{ file: "/other", line: 1 }])), "blocked");
});
test("RP-8: an unreadable pull request stops instead of overwriting its body", () => {
  const { sid } = scanned();
  edits(sid, [edit(DEFER)]);
  W.gh.setSpec({ rules: [], fallback: { exit: 1, stderr: "fixture" } });
  H.assertHalt(at(sid, "deferred"), "stop");
});
caseEnd();

caseBegin("RP-common-arguments-and-state", "skills/refactor-prompts/scripts/refactor-prompts-driver.js");
test("RP-common: argument errors exit 2", () => {
  const base = (p) => ["--at", p, "--session", "sid-usage"];
  H.assertUsage(P.runner("refactor-prompts"), base("start"), [base("edits"), [...base("start"), "--result", "ok"]]);
});
test("RP-common: a point out of turn, a broken state and a bad input are blocked", () => {
  const sid = W.session("workflow_init");
  for (const r of [edits(sid, [edit({})]), at(sid, "deferred")]) H.assertHalt(r, "blocked");
  P.answers({ scan: { stdout: REPORT(region(HOT, 1)) } });
  at(sid, "start");
  H.assertHalt(at(sid, "deferred"), "blocked");
  assertBadInput(P, (f) => at(sid, "edits", "--input", f), [{}, { edits: {} }, { edits: [1] }]);
  edits(sid, [edit({})]);
  assertBadInput(P, (f) => at(sid, "deferred", "--input", f), [{}, [1]]);
  W.breakControl(sid);
  for (const r of [edits(sid, [edit({})]), at(sid, "deferred")]) H.assertHalt(r, "blocked");
});
caseEnd();
