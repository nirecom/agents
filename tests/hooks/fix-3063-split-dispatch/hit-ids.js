"use strict";
// Tests: hooks/workflow-run-tests/record-run.js, hooks/workflow-run-tests/dispatch-outcome.js, hooks/workflow-run-tests/hit-summary.js
// Tags: TL2, hooks, run-tests, dispatch-outcome, run-parts, hit-attribution, scope:issue-specific
// #2662: a worker HIT names its test by absolute path on a real full run (run-all passes ids
// through `cygpath -u`, so MSYS form on Windows), while a partial rerun names it repo-relative.
// The recorded id must be repo-relative, made so before the 300-character cap.

const { caseBegin, caseEnd } = require("../../lib/harness");
const F = require("../../lib/run-tests-outcome-fixture");
const D = require("../feature-2688-run-parts/drive");
const K = require("./kit");
const { check, eq, show } = F;
const { A, B } = D;

const TAIL = " tree=/x kind=tracked paths=a.txt";
const hit = (id) => `worktree-change ${id}${TAIL}`;
const summary = (sid) => F.runTests(sid).hit_summary || [];

// The absolute spellings of cwd a run can print. The MSYS one is built by hand: cygpath -u
// would print a temp dir under the /tmp mount, which no real checkout path goes through.
function spellings(cwd) {
  if (process.platform !== "win32") return [["posix", cwd]];
  const msys = cwd.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
  return [["drive-letter", cwd], ["msys", msys]];
}

caseBegin("absolute-hit-id-cleared-by-relative-rerun", "hooks/workflow-run-tests/record-run.js");
function absoluteIdClearedByRelativeRerun() {
  const cwd = D.repo();
  for (const [form, root] of spellings(cwd)) {
    const sid = K.session(`hit-abs-${form}`);
    D.dispatch(sid, cwd, 1, [], { pass: 3, hits: 2 }, [], [hit(`${root}/${B}`), hit(`${root}/${A}`)]);
    check(`#2662 ${form}: the absolute HIT ids are recorded repo-relative`, () => eq(summary(sid), [hit(B), hit(A)], "hit_summary"));
    D.dispatch(sid, cwd, 2, [B], { pass: 1 });
    check(`#2662 ${form}: a relative rerun of b clears b's HIT and keeps a's`, () => {
      const rt = F.runTests(sid);
      eq([rt.status, rt.hit_count, rt.hit_summary], ["pending", 1, [hit(A)]], "status, hit_count, hit_summary");
    });
    D.dispatch(sid, cwd, 3, [A], { pass: 1 });
    check(`#2662 ${form}: rerunning the last HIT test completes run_tests`, () => eq(F.runTests(sid).status, "complete", "status"));
  }
}
caseEnd();

caseBegin("long-absolute-hit-id-keeps-relative-id", "hooks/workflow-run-tests/dispatch-outcome.js");
function longAbsoluteIdKeepsItsRelativeId() {
  const cwd = D.repo();
  for (const [form, root] of spellings(cwd)) {
    const stem = "tests/hooks/";
    const rel = `${stem}${"n".repeat(Math.max(1, 290 - root.length - 1 - stem.length - 3))}.js`;
    const sid = K.session(`hit-long-${form}`);
    check(`#2662 ${form}: precondition — tree= falls past 300 characters only in the absolute form`, () => {
      const abs = hit(`${root}/${rel}`).indexOf(" tree=");
      const short = hit(rel).length;
      return abs > 300 && short <= 300 ? null : `absolute tree= at ${abs}, relative line length ${short}`;
    });
    D.dispatch(sid, cwd, 1, [], { pass: 3, hits: 1 }, [], [hit(`${root}/${rel}`)]);
    check(`#2662 ${form}: a long absolute id is recorded as the whole relative HIT line`, () => eq(summary(sid), [hit(rel)], "hit_summary"));
  }
}
caseEnd();

caseBegin("hit-ids-outside-repo-stay-unchanged", "hooks/workflow-run-tests/hit-summary.js");
function idsOutsideRepoStayUnchanged() {
  const cwd = D.repo();
  const sid = K.session("hit-outside");
  const lines = spellings(cwd).flatMap(([, root]) => [hit(`${root}-other/${B}`), hit(`${root}/../elsewhere/${B}`)]);
  lines.push(hit("/outside-2662/tests/hooks/b.js"), `command-guard (no test id) gh --version ${cwd}/${B}`);
  D.dispatch(sid, cwd, 1, [], { pass: 3, hits: lines.length }, [], lines);
  check("#2662: ids outside the repo and non-worktree-change hits are recorded as printed", () => eq(summary(sid), lines, "hit_summary"));
  D.dispatch(sid, cwd, 2, [B], { pass: 1 });
  check("#2662: a rerun of b clears none of them", () => {
    const rt = F.runTests(sid);
    return rt.status === "pending" && rt.hit_count === lines.length ? null : `status=${rt.status} hit_count=${show(rt.hit_count)}`;
  });
}
caseEnd();

module.exports = { absoluteIdClearedByRelativeRerun, longAbsoluteIdKeepsItsRelativeId, idsOutsideRepoStayUnchanged };
