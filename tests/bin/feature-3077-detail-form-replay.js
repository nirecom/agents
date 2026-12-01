"use strict";
// Tests: bin/workflow/jev-judge, hooks/lib/jev/two-stage/replay.js
// Tags: TL2, bin, jev, two-stage, detail-skip, detail-form, replay, mock-server, scope:issue-specific
// #3077 S13: finalize of a detail-skip ticket prints DETAIL_FORM=skip|light|full on the line right
// after SKIP=, from detailForm(final conditions); the SKIP= value itself is unchanged, and an
// outline-skip ticket prints no DETAIL_FORM= line. A re-run of finalize replays the same lines.
// TL3 gap (what this test does NOT catch):
// - make-detail-plan reading DETAIL_FORM= on a live session (it reads read-detail-form instead)
// Closest-to-action mitigation: the real jev-judge CLI against the echo mock Jev server.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const J = require("../hooks/feature-2677-jev/jj-fixture");

const K1 = "sd_single_approach";
const K2 = "sd_no_open_decision";

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f3077-df-"));
const mock = J.startMock(path.join(ROOT, "mock"));
after(() => {
  mock.stop();
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

// run(name, point, answer, probs): CLI query at stage outline, answer written (undefined = none),
// then finalize. -> {fx, q, f, ticket}.
function run(name, point, answer, probs = 0.5) {
  const fx = J.newFx(ROOT, name, { outline: true, stateJson: J.STATE_AT_DETAIL });
  mock.probs(probs);
  const q = J.jj(fx, mock, ["query", "--session", J.SID, "--point", point, "--stage", "outline"]);
  assert.strictEqual(q.status, 0, `${name}: query exit 0 (stdout: ${q.stdout} stderr: ${q.stderr})`);
  const ticket = q.kv("TICKET");
  assert.notStrictEqual(ticket, "<none>", `${name}: query issued a ticket (stdout: ${q.stdout})`);
  if (answer !== undefined) {
    const file = q.kv("ANSWER_FILE");
    assert.ok(file && file !== "-" && file !== "<none>", `${name}: ANSWER_FILE handed back (stdout: ${q.stdout})`);
    fs.writeFileSync(file, answer);
  }
  const f = J.finalize(fx, mock, ticket);
  assert.strictEqual(f.status, 0, `${name}: finalize exit 0 (stderr: ${f.stderr})`);
  return { fx, q, f, ticket };
}

// form(o): the single DETAIL_FORM value, asserting it sits on the line right after SKIP=.
function form(o) {
  const vals = o.all("DETAIL_FORM");
  assert.strictEqual(vals.length, 1, `exactly one DETAIL_FORM= line (stdout: ${o.stdout})`);
  const iSkip = o.lines.findIndex((l) => l.startsWith("SKIP="));
  const iForm = o.lines.findIndex((l) => l.startsWith("DETAIL_FORM="));
  assert.ok(iSkip >= 0, `a SKIP= line (stdout: ${o.stdout})`);
  assert.strictEqual(iForm, iSkip + 1, `DETAIL_FORM= follows SKIP= directly (stdout: ${o.stdout})`);
  return vals[0];
}

const ans = (a, b) => `SKIP_CONDITIONS: ${K1}=${a}, ${K2}=${b}\n`;

caseBegin("detail-form-three-forms", "hooks/lib/jev/two-stage/replay.js");
// [label, answer, DETAIL_FORM, SKIP]
const FORM_ROWS = [
  ["both-true", ans(true, true), "skip", "true"],
  ["single-true-open-false", ans(true, false), "light", "false"],
  ["single-false-open-true", ans(false, true), "full", "false"],
  ["both-false", ans(false, false), "full", "false"],
];
for (const [label, answer, want, skip] of FORM_ROWS) {
  test(`detail-skip, ${label}: DETAIL_FORM=${want} after SKIP=${skip}`, () => {
    const r = run(`df-${label}`, "detail-skip", answer);
    assert.strictEqual(form(r.f), want, `stdout: ${r.f.stdout}`);
    assert.strictEqual(r.f.kv("SKIP"), skip, `SKIP= unchanged (stdout: ${r.f.stdout})`);
  });
}
caseEnd();

caseBegin("detail-form-skip-value-unchanged", "hooks/lib/jev/two-stage/replay.js");
test("light: SKIP=false, the line order RESULT/SKIP/DETAIL_FORM/ADOPTED/MODE/SETTLE keeps the old lines in place", () => {
  const r = run("df-order", "detail-skip", ans(true, false));
  const heads = r.f.lines.map((l) => l.split("=")[0]);
  const at = (k) => heads.indexOf(k);
  for (const k of ["RESULT", "SKIP", "DETAIL_FORM", "ADOPTED", "MODE", "SETTLE"]) assert.ok(at(k) >= 0, `${k} present (stdout: ${r.f.stdout})`);
  assert.ok(at("RESULT") < at("SKIP") && at("DETAIL_FORM") < at("ADOPTED") && at("ADOPTED") < at("MODE") && at("MODE") < at("SETTLE"),
    `order (stdout: ${r.f.stdout})`);
  assert.strictEqual(r.f.kv("SKIP"), "false");
  assert.strictEqual(r.f.kv("SETTLE"), "ok");
});
test("light: the recorded skip judgment keeps all_conditions_met=false (only SKIP=true skips the detail)", () => {
  const r = run("df-rec", "detail-skip", ans(true, false));
  assert.ok(r.f.lines.some((l) => /^RECORDED=detail all_conditions_met=false/.test(l)), `stdout: ${r.f.stdout}`);
  assert.ok(!r.f.lines.some((l) => /^ADVANCED=detail status=skipped/.test(l)), `a light detail is not skipped (stdout: ${r.f.stdout})`);
});
test("skip: SKIP=true and the detail is still advanced as skipped", () => {
  const r = run("df-adv", "detail-skip", ans(true, true));
  assert.strictEqual(r.f.kv("SKIP"), "true");
  assert.ok(r.f.lines.some((l) => /^ADVANCED=detail status=skipped/.test(l)), `stdout: ${r.f.stdout}`);
});
caseEnd();

caseBegin("detail-form-fallback-full", "hooks/lib/jev/two-stage/replay.js");
test("detail-skip, answer file absent (fallback): SKIP=false and DETAIL_FORM=full", () => {
  const r = run("df-absent", "detail-skip", undefined);
  assert.strictEqual(r.f.kv("SKIP"), "false");
  assert.strictEqual(form(r.f), "full", `stdout: ${r.f.stdout}`);
});
test("detail-skip, Jev adopts both keys true without the subagent: DETAIL_FORM=skip", () => {
  const r = run("df-jev", "detail-skip", undefined, 0.97);
  assert.strictEqual(r.f.kv("SKIP"), "true", `premise: Jev decided both keys (stdout: ${r.q.stdout} / ${r.f.stdout})`);
  assert.strictEqual(form(r.f), "skip");
});
caseEnd();

caseBegin("detail-form-replay-idempotent", "bin/workflow/jev-judge");
test("a second finalize of the same ticket replays the same SKIP= and DETAIL_FORM= lines", () => {
  const r = run("df-again", "detail-skip", ans(true, false));
  const again = J.finalize(r.fx, mock, r.ticket);
  assert.strictEqual(again.status, 0, `stderr: ${again.stderr}`);
  assert.strictEqual(form(again), "light", `stdout: ${again.stdout}`);
  assert.strictEqual(again.kv("SKIP"), r.f.kv("SKIP"));
});
caseEnd();

caseBegin("outline-skip-no-detail-form", "bin/workflow/jev-judge");
for (const [label, answer] of [["both-true", "SKIP_CONDITIONS: so_c1=true, so_c2=true\n"], ["both-false", "SKIP_CONDITIONS: so_c1=false, so_c2=false\n"]]) {
  test(`outline-skip, ${label}: no DETAIL_FORM= line, SKIP= still printed`, () => {
    const fx = J.newFx(ROOT, `os-${label}`, {});
    mock.probs(0.5);
    const q = J.jj(fx, mock, ["query", "--session", J.SID, "--point", "outline-skip", "--stage", "complexity"]);
    assert.strictEqual(q.status, 0, `query (stderr: ${q.stderr})`);
    fs.writeFileSync(q.kv("ANSWER_FILE"), answer);
    const f = J.finalize(fx, mock, q.kv("TICKET"));
    assert.strictEqual(f.status, 0, `finalize (stderr: ${f.stderr})`);
    assert.notStrictEqual(f.kv("SKIP"), "<none>", `stdout: ${f.stdout}`);
    assert.deepStrictEqual(f.all("DETAIL_FORM"), [], `stdout: ${f.stdout}`);
  });
}
caseEnd();
