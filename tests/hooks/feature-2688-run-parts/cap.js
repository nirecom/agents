"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js
// Tags: TL2, hooks, run-tests, run-parts, fail-closed, scope:issue-specific, issue-3115
// #3115: over MAX_PARTS, a part whose removal changes nothing leaves first. When every part still
// holds something open, the oldest leaves and the window is marked truncated until a full run.
// The window is seeded; only the runs that overflow it go through the hook.

const F = require("../../lib/run-tests-outcome-fixture");
const D = require("./drive");
const R = require("./route");
const { check, eq } = F;

const MAX_PARTS = 50;
const name = (i) => `tests/hooks/n${i}.js`;

// A recorded part of one selected test; `ok` says whether it passed.
function part(r, seq, p, ok, version) {
  return {
    seq, selection: [p], failing: ok ? [] : [p], exits: ok ? {} : { [p]: 1 }, hits: 0, hit_ids: [], hit_summary: [],
    unrunnable: 0, unrunnable_tests: [], input_version: version || `v${seq}`, passed: ok ? [p] : [],
    enumerated: true, green: ok, absent: [], root: r.cwd,
  };
}

// seedWindow(r, items) — run_tests pending on MAX_PARTS parts; items: [path, ok] per part.
function seedWindow(r, items, extra) {
  F.writeFiles(r.cwd, Object.fromEntries(items.map(([p]) => [p, "\"use strict\";\n"])));
  const parts = items.map(([p, ok], i) => part(r, i + 1, p, ok));
  const failing = [...new Set(parts.flatMap((e) => e.failing))].sort();
  F.seed(r.sid, [F.status("run_tests", "pending"), F.note("run_outcome", "fail"), F.note("failing_tests", failing),
    F.note("run_parts", parts)].concat(extra || []));
}
const isTruncated = (sid) => (D.parts(sid) || []).some((e) => e.truncated === true);

function closedPartsLeaveFirst() {
  const r = R.route("dispatch");
  seedWindow(r, Array.from({ length: MAX_PARTS }, (_, i) => (i === 0 ? [r.A, false] : [name(i), true])));
  r.run([r.B], { pass: [r.B] });
  R.want("one open part among 49 closed ones, one part too many", r, "pending", [r.A]);
  check("cap: the window stays at MAX_PARTS", () => eq((D.parts(r.sid) || []).length, MAX_PARTS, "run_parts length"));
  check("cap: nothing is marked truncated", () => eq(isTruncated(r.sid), false, "truncated"));
  r.run([r.A], { pass: [r.A] });
  check("cap: closing the open failure completes run_tests", () => eq(F.runTests(r.sid).status, "complete", "status"));
}

function allOpenIsTruncated() {
  const r = R.route("version");
  seedWindow(r, Array.from({ length: MAX_PARTS }, (_, i) => [name(i), false]));
  r.run([r.A], { fail: [r.A] });
  check("cap: 50 open parts of different versions plus one: truncated", () => eq(isTruncated(r.sid), true, "truncated"));
  const rest = Array.from({ length: MAX_PARTS - 1 }, (_, i) => name(i + 1));
  check("cap: only the oldest part leaves", () => eq((D.parts(r.sid) || []).map((e) => e.selection), rest.concat(r.A).map((p) => [p]), "run_parts selections"));
  check("cap: truncated sits on the part just added", () => eq((D.parts(r.sid) || []).map((e) => e.truncated === true).lastIndexOf(true), MAX_PARTS - 1, "index of the last truncated part"));
  check("cap: the new failure and every failure still in the window stay open", () => {
    const f = D.failing(r.sid) || [];
    const lost = rest.concat(r.A).filter((p) => !f.includes(p));
    return lost.length === 0 ? null : `not in failing_tests: ${lost.join(", ")}`;
  });
  const all = [r.A].concat(Array.from({ length: MAX_PARTS }, (_, i) => name(i)));
  r.run(all, { pass: all });
  check("cap: a partial run that closes every known failure stays pending", () => eq(F.runTests(r.sid).status, "pending", "status"));
  R.wantOpen("cap: truncated", r, true);
  r.run([], { pass: all });
  check("cap: a full run closes truncated", () => eq(F.runTests(r.sid).status, "complete", "status"));
}

// The accepted failure leaves the verdict but not the history: with its record broken it must reappear.
function acceptedFailureSurvivesTheCap() {
  const r = R.route("dispatch");
  const items = Array.from({ length: MAX_PARTS }, (_, i) => (i === 0 ? [r.A, false] : [name(i), true]));
  const accept = {
    kind: "block", state: "valid", path: r.A, class: "undetermined", detail: "unrunnable-at-base", exit: 1, new_lines: [],
    base_observation: "not-observed", scope: "inside", digest: "d".repeat(64), missing: null, reason: "fixture", note: null, at_part: MAX_PARTS,
  };
  seedWindow(r, items, [F.note("failure_accepts", [accept]), F.note("failing_tests", []), F.note("completion_basis", "baseline-block-accepted"),
    F.status("run_tests", "complete")]);
  r.run([r.B], { pass: [r.B] });
  check("cap: an accepted failure stays accepted over the cap", () => eq(F.runTests(r.sid).status, "complete", "status"));
  F.seed(r.sid, [F.note("failure_accepts", "garbage")]);
  r.run([r.C], { pass: [r.C] });
  check("cap: with the accept record unreadable the failure (or truncated) is back", () => {
    eq(F.runTests(r.sid).status, "pending", "status");
    return (D.failing(r.sid) || []).includes(r.A) || isTruncated(r.sid) ? null : `failing=${F.show(D.failing(r.sid))}, not truncated`;
  });
}

module.exports = { closedPartsLeaveFirst, allOpenIsTruncated, acceptedFailureSurvivesTheCap };
