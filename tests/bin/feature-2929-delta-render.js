"use strict";
// Tests: bin/lib/test-review-input/delta-render.js
// Tags: TL2, scope:issue-specific, issue-2929, review-baseline, delta-input, over-limit, unreviewed-marker, dropped-record
// #2929 Step 10: each RT-2 delta target is the diff from its reviewed blob to its index blob. The base is the
// test-review baseline entry, else the recorded review_scope_manifest oid ("-" = none); without a base the
// whole index content is the target. A base that cannot be read is BaselineError("read"). recordOverLimit
// writes the unreviewed marker over-limit:<scope> with the review-scope fingerprint and a Dropped record.
// TL3 gap (what this test does NOT catch):
// - bin/assemble-test-review-input.js choosing deltaTargets vs the full input (feature-1993 / 3193 cover it)
// - a manifest written by a real /review-tests completion; here the annotation is seeded at the stream level
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2929-drender-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const F = require("../hooks/feature-2852-reset-allowance/fixture");
const DR = F.mod("bin/lib/test-review-input/delta-render.js");
const STORE = F.mod("bin/lib/review-baseline/store.js");
const CD = F.mod("hooks/workflow-state/state-io/control-dir.js");
const EVIDENCE = F.mod("hooks/workflow-gate/review-tests-evidence.js");
const REL = "tests/x.sh";
const OTHER = "tests/y.sh";

let n = 0;
function session(tag) {
  const sid = `f2929-dr-${tag}-${process.pid}-${++n}`;
  F.seed(sid, F.history("write_code"));
  // The completed detail's plan: the review-scope fingerprint hashes it in.
  fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-detail.md`), `# Detail ${tag}\n`);
  return sid;
}
function gitOk(repo, args, input) {
  assert.ok(repo && repo.startsWith(TMP), `fixture repo under TMP: ${repo}`);
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 30000, input });
  assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return (r.stdout || "").trim();
}
// repo(tag) — a repo with a base commit; stage(repo, rel, text) writes and stages a file, returning its blob oid.
function repo(tag) {
  const dir = path.join(TMP, tag);
  gitInit(dir);
  fs.writeFileSync(path.join(dir, "README.md"), "fixture\n");
  gitOk(dir, ["add", "README.md"]);
  gitOk(dir, ["-c", "user.email=f2929@example.com", "-c", "user.name=f2929", "commit", "-q", "-m", "base"]);
  return dir;
}
function stage(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
  gitOk(dir, ["add", "--", rel]);
  return gitOk(dir, ["rev-parse", `:${rel}`]);
}
const manifest = (sid, files) => F.append(sid, [F.note("review_tests", "review_scope_manifest", { v: 3, head: null, files, detail: "none" })]);
// lines(k, ...edits) — k script lines, the 1-based lines in edits rewritten.
const lines = (k, ...edits) => Array.from({ length: k }, (_, i) => (edits.includes(i + 1) ? `echo edited ${i + 1}` : `echo ${i + 1}`)).join("\n") + "\n";
const sent = (entries) => ({ entries, modes: {}, dropped: [], withheld: [], base_tree: null, head: null });

caseBegin("delta-targets-manifest-base-and-no-base", "bin/lib/test-review-input/delta-render.js");
test("the manifest oid is the base; a path with no base ('-' or unlisted) is sent whole", () => {
  const wt = repo("mf");
  const sid = session("mf");
  const old = stage(wt, REL, lines(30));
  stage(wt, REL, lines(30, 15));
  stage(wt, OTHER, "echo new\n");
  manifest(sid, { [REL]: old, [OTHER]: "-" });
  const [x, y] = DR.deltaTargets(wt, sid, [REL, OTHER]);
  assert.deepStrictEqual([x.rel, x.info, y.rel, y.info], [REL, "diff", OTHER, ""]);
  assert.match(x.body, /^diff --git a\/tests\/x\.sh b\/tests\/x\.sh$/m, "labelled with the path, not the oids");
  assert.match(x.body, /^-echo 15$/m);
  assert.match(x.body, /^\+echo edited 15$/m);
  assert.strictEqual(y.body, "echo new\n", "a target without a base is its whole index content");
});
caseEnd();

caseBegin("delta-targets-baseline-wins-and-unchanged", "bin/lib/test-review-input/delta-render.js");
test("the test-review baseline entry wins over the manifest; an unchanged target says so", () => {
  const wt = repo("bl");
  const sid = session("bl");
  const v1 = stage(wt, REL, lines(10));
  const v2 = stage(wt, REL, lines(10, 3));
  manifest(sid, { [REL]: v1 });
  STORE.recordBaseline({ sid, format: "test-review", cwd: wt, sent: sent({ [REL]: v2 }), meta: {} });
  const [same] = DR.deltaTargets(wt, sid, [REL]);
  assert.deepStrictEqual(same, { rel: REL, body: "(no change since the reviewed version)\n", info: "diff" }, "base v2 = index v2");
  stage(wt, REL, lines(10, 3, 7));
  const [edited] = DR.deltaTargets(wt, sid, [REL]);
  assert.match(edited.body, /^-echo 7$/m);
  assert.match(edited.body, /^\+echo edited 7$/m);
  assert.ok(!/^[-+]echo (edited )?3$/m.test(edited.body), "the change already reviewed (line 3, in the manifest base) is not re-sent");
});
caseEnd();

caseBegin("delta-targets-missing-base-is-read-failure", "bin/lib/test-review-input/delta-render.js");
test("a base blob missing from the repository is BaselineError read with the reset hint", () => {
  const wt = repo("miss");
  const sid = session("miss");
  stage(wt, REL, lines(5));
  manifest(sid, { [REL]: "e".repeat(40) });
  let err = null;
  try { DR.deltaTargets(wt, sid, [REL]); } catch (e) { err = e; }
  assert.ok(err instanceof DR.BaselineError, `BaselineError expected (got ${err && err.name})`);
  assert.strictEqual(err.kind, "read");
  assert.match(err.message, /reviewed blob e{40} of tests\/x\.sh is missing/);
  assert.match(err.message, /downstream reset/);
});
caseEnd();

caseBegin("record-over-limit-marker-and-dropped", "bin/lib/test-review-input/delta-render.js");
test("recordOverLimit writes over-limit:<scope> with the scope fingerprint and a pending Dropped record", () => {
  const wt = repo("ol");
  const sid = session("ol");
  stage(wt, REL, lines(3));
  stage(wt, OTHER, lines(4));
  assert.deepStrictEqual(DR.recordOverLimit(sid, wt, "delta", [OTHER, REL]), []);
  const marker = fs.readFileSync(CD.controlPath(sid, "test-review-unreviewed.txt"), "utf8").split("\n");
  const fp = EVIDENCE.fingerprintOfScope(EVIDENCE.computeReviewScopeManifest(wt, { sessionId: sid }));
  assert.ok(fp, "the fixture scope has a fingerprint");
  assert.deepStrictEqual(marker.slice(0, 2), ["over-limit:delta", fp]);
  const d = STORE.readDropped(sid, "test-review");
  assert.deepStrictEqual([d.state, d.record.paths, d.record.scope], ["pending", [REL, OTHER], "delta"]);
  const bad = DR.recordOverLimit("../not a sid", wt, "full", [REL]);
  assert.strictEqual(bad.length, 2, `both writes report, none throws: ${bad.join(" | ")}`);
  assert.match(bad[0], /^unreviewed marker not written: /);
  assert.match(bad[1], /^Dropped record not written: /);
});
caseEnd();
