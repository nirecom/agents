"use strict";
// Tests: bin/workflow/lib/next-step/verdict.js, bin/workflow/lib/next-step/release-part-note.js, bin/render-final-report.js, hooks/lib/final-report-schema.js, bin/lib/resume-session/session-upstream-view.js, bin/lib/resume-session/render.js
// Tags: feature-2581, release-part, next-step, final-report, resume-session, scope:issue-specific, TL2, pwsh-not-required
// #2581: where a split issue stands is shown by next-step and /resume-session, and the final report lists every PR.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const P = require("../lib/release-part-fixture");

const restore = isolate();
const { F, io } = P;
const SB = F.makeBase("f2581vw-");
const V = require("../lib/verbatim-display-fixture");
fs.mkdirSync(path.join(SB, "transcripts"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SB, "transcripts");
const REPO = F.makeRepo(path.join(SB, "repo"));
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

// next(sid): what next-step prints for the session.
function next(sid) {
  const r = F.runNode([F.rel("bin/workflow/next-step"), "--session", sid], { cwd: REPO, env: { ...process.env, CLAUDE_PROJECT_DIR: REPO } });
  return { ...r, part: (/(?<![\d/])(\d+\/\d+)(?![\d/])/.exec(r.out) || [])[1] };
}

caseBegin("next-step-shows-the-part-and-the-total", "bin/workflow/lib/next-step/release-part-note.js");
test("next-step-shows-the-part-and-the-total", () => {
  const sid = P.session("vw-step", { cwd: REPO, parts: P.PARTS });
  const seen = [next(sid).part];
  P.nextPart(sid, 1);
  seen.push(next(sid).part);
  P.nextPart(sid, 2);
  P.settle(sid, ["branching_complete"]);
  seen.push(next(sid).part);
  assert.deepStrictEqual(seen, ["1/3", "2/3", "3/3"]);
  P.append(sid, P.ended(3));
  assert.strictEqual(next(sid).part, "3/3", "an end that keeps the last part");
});
caseEnd();

caseBegin("next-step-starts-the-next-worktree-after-a-boundary", "bin/workflow/lib/next-step/verdict.js");
test("next-step-starts-the-next-worktree-after-a-boundary", () => {
  const sid = P.session("vw-boundary", { cwd: REPO, parts: P.PARTS });
  P.nextPart(sid, 1);
  P.append(sid, P.checked(2, P.sha("a")));
  const r = next(sid);
  assert.match(`${P.kv(r.out, "NEXT_SKILL")} ${P.kv(r.out, "NEXT_HINT")}`, /\/worktree-start/, r.out);
  assert.strictEqual(r.part, "2/3", r.out);
});
caseEnd();

caseBegin("next-step-without-parts-prints-what-it-did", "bin/workflow/lib/next-step/verdict.js");
test("next-step-without-parts-prints-what-it-did", () => {
  const plain = next(P.session("vw-none", { cwd: REPO }));
  assert.strictEqual(plain.part, undefined, plain.out);
  const cancelled = P.session("vw-cancelled", { cwd: REPO, parts: P.PARTS });
  P.append(cancelled, P.declared([]));
  assert.strictEqual(next(cancelled).out.replaceAll("vw-cancelled", "vw-none"), plain.out);
});
caseEnd();

// --- the final report ---
// report(sid, events, n): the report of a session whose last PR is that of part n.
function report(sid, events, n) {
  P.session(sid, { step: "pre_final_report_gate", cwd: REPO });
  if (events.length) P.append(sid, ...events);
  V.writeEnvFile(sid, P.envOf(n));
  return V.register(sid).replaceAll(sid, "<sid>").split("\n");
}
const pulls = (lines) => lines.flatMap((l) => l.match(/\/pull\/\d+/g) || []).map((u) => Number(u.slice(6)));

caseBegin("the-final-report-lists-every-pr-under-the-url", "bin/render-final-report.js");
test("the-final-report-lists-every-pr-under-the-url", () => {
  const before = report("vw-rep-plain", [], 3);
  // Delivered out of order on purpose: the list follows the part numbers.
  const lines = report("vw-rep-three", [P.declared(), P.delivered(2), P.delivered(1), P.delivered(3)], 3);
  const url = lines.findIndex((l) => /^- URL: .*\/pull\/103$/.test(l));
  assert.ok(url > 0, lines.join("\n"));
  const added = lines.slice(url + 1, lines.indexOf("", url));
  assert.deepStrictEqual(pulls(added).filter((n) => n !== 103), [101, 102], lines.join("\n"));
  for (const l of added) assert.match(l, /^\s*- /, "one list line for each");
  assert.deepStrictEqual([...lines.slice(0, url + 1), ...lines.slice(url + 1 + added.length)], before, "nothing else changed");
});
caseEnd();

caseBegin("a-record-of-an-earlier-issue-is-not-listed", "hooks/lib/final-report-schema.js");
test("a-record-of-an-earlier-issue-is-not-listed", () => {
  const sid = P.session("vw-rep-next", { step: "pre_final_report_gate", cwd: REPO });
  P.append(sid, P.declared(P.PARTS.slice(0, 2)), P.delivered(1), P.delivered(2));
  P.boundary(sid, "reinit-entry");
  V.writeEnvFile(sid, P.envOf(7));
  assert.deepStrictEqual(pulls(V.register(sid).split("\n")), [107]);
});
caseEnd();

// --- /resume-session ---
const { buildUpstreamView } = require(F.rel("bin/lib/resume-session/session-upstream-view.js"));
const { renderUpstreamView } = require(F.rel("bin/lib/resume-session/render.js"));
function viewOf(up, parts, go = () => {}) {
  P.session(up, { cwd: REPO, parts });
  go(up);
  io().writeState(`${up}-d`, io().createInitialState(`${up}-d`, { cwd: REPO, git_branch: "feature/fixture" }));
  const view = buildUpstreamView({ downstreamSid: `${up}-d`, upstreamSid: up });
  assert.strictEqual(view.inherit_result.ok, true, JSON.stringify(view.inherit_result));
  return view;
}

caseBegin("the-upstream-view-holds-the-part-and-the-total", "bin/lib/resume-session/session-upstream-view.js");
test("the-upstream-view-holds-the-part-and-the-total", () => {
  assert.deepStrictEqual(viewOf("vw-up-first", P.PARTS).release_parts, { current: 1, total: 3 });
  assert.deepStrictEqual(viewOf("vw-up-second", P.PARTS, (sid) => P.nextPart(sid, 1)).release_parts, { current: 2, total: 3 });
  assert.ok(!viewOf("vw-up-none").release_parts);
});
caseEnd();

caseBegin("the-rendered-view-has-one-line-for-it", "bin/lib/resume-session/render.js");
test("the-rendered-view-has-one-line-for-it", () => {
  const view = viewOf("vw-up-line", P.PARTS, (sid) => P.nextPart(sid, 1));
  const { release_parts: where, ...bare } = view;
  assert.ok(where, "the view names no release part");
  const [lines, before] = [view, bare].map((v) => renderUpstreamView(v).split("\n"));
  const at = lines.findIndex((l, i) => l !== before[i]);
  assert.match(lines[at] || "", /\b2\b.*\b3\b/);
  assert.deepStrictEqual(lines.filter((_, i) => i !== at), before);
  // Right after the line that says how much was adopted.
  assert.strictEqual(before[at - 1], granularity(before), lines.join("\n"));
});
// The line about the adoption is the one a refused adoption replaces.
function granularity(before) {
  const refused = renderUpstreamView({ ...viewOf("vw-up-ref"), inherit_result: { attempted: false, reason: "x" } }).split("\n");
  return before[refused.findIndex((l) => l.includes("(x)"))];
}
caseEnd();
