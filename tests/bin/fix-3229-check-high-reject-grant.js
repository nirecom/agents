"use strict";
// tests/bin/fix-3229-check-high-reject-grant.js
// Tests: bin/check-high-reject-grant
// Tags: TL2, bin, cli, concern-ledger, high-reject, user-grant, fail-closed, adversarial, security, regression-3229, scope:issue-specific, pwsh-not-required
// #3229 S3: bin/check-high-reject-grant answers whether the WORKFLOW_HIGH_REJECT_ACCEPTED grant {fmt, discrim}
// sits on the step owning <format>. Exit 0 GRANTED, 1 NOT_GRANTED (also for a format no step owns),
// 2 usage / invalid input / unreadable state. The real CLI runs through its shebang over an isolated state dir.
// TL3 gap: `concern-ledger reject` consulting the CLI is covered by tests/bin/fix-3229-concern-ledger-high-reject.sh.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const fwd = (p) => p.replace(/\\/g, "/");
const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t3229-hrg-")));
delete process.env.CLAUDE_PROJECT_DIR;
process.on("exit", () => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const S = require(path.join(ROOT, "hooks", "workflow-state", "state-io"));
const CLI = fwd(path.join(ROOT, "bin", "check-high-reject-grant"));
const DISCRIM = "a1b2c3d4";
let n = 0;

// seed(tag, grants) -> sid: a state whose steps carry high_reject_grants; grants = { step: [{fmt, discrim}] }.
function seed(tag, grants) {
  const sid = `s-3229-hrg-${tag}-${++n}`;
  S.writeState(sid, S.createInitialState(sid, { cwd: fwd(TMP), git_branch: "fix/fixture" }));
  const ev = Object.entries(grants).map(([step, value]) => ({
    kind: "step_annotation", step, key: "high_reject_grants",
    value: value.map((g) => Object.assign({ reason: "user approved" }, g)),
    provenance: "declared", origin: "fix-3229-test",
  }));
  if (ev.length > 0) S.appendEvents(sid, ev);
  return sid;
}

// grant(args) -> { rc, out, err } of the CLI launched through its shebang.
function grant(args) {
  const r = spawnSync("bash", ["-c", '"$0" "$@"', CLI].concat(args), { cwd: TMP, encoding: "utf8", timeout: 60000 });
  return { rc: r.status, out: (r.stdout || "").replace(/\r/g, ""), err: r.stderr || "" };
}
const ask = (sid, fmt, d) => grant(["--session", sid, "--format", fmt, "--discrim", d]);

caseBegin("a recorded grant answers 0 GRANTED; anything else 1 NOT_GRANTED", "bin/check-high-reject-grant");
test("grant lookup: owning step, discrim and canonical format decide the verdict", () => {
  const sid = seed("hit", {
    detail: [{ fmt: "detail-plan", discrim: DISCRIM }],
    review_security: [{ fmt: "review-security-shared", discrim: "0badf00d" }],
  });
  const empty = seed("empty", {});
  // [label, sid, format, discrim, exit, stdout]
  const CASES = [
    ["granted", sid, "detail-plan", DISCRIM, 0, "GRANTED\n"],
    ["same step, another format", sid, "security-plan", DISCRIM, 1, "NOT_GRANTED\n"],
    ["another discrim", sid, "detail-plan", "ffffffff", 1, "NOT_GRANTED\n"],
    ["another step's format", sid, "outline-plan", DISCRIM, 1, "NOT_GRANTED\n"],
    ["security-code alias of the shared grant", sid, "security-code", "0badf00d", 0, "GRANTED\n"],
    ["shared format itself", sid, "review-security-shared", "0badf00d", 0, "GRANTED\n"],
    ["state without grants", empty, "detail-plan", DISCRIM, 1, "NOT_GRANTED\n"],
    ["no state file", "s-3229-hrg-absent", "detail-plan", DISCRIM, 1, "NOT_GRANTED\n"],
  ];
  const wrong = [];
  for (const [label, s, fmt, d, rc, out] of CASES) {
    const r = ask(s, fmt, d);
    if (r.rc !== rc || r.out !== out) wrong.push(`${label}: exit ${r.rc} stdout ${JSON.stringify(r.out)} (stderr ${r.err.trim().slice(0, 200)})`);
  }
  assert.deepEqual(wrong, []);
});
caseEnd();

caseBegin("a format no workflow step owns is NOT_GRANTED even with a matching record", "bin/check-high-reject-grant");
test("unmapped format: exit 1 naming the format", () => {
  const sid = seed("unmapped", { detail: [{ fmt: "bespoke-fmt", discrim: DISCRIM }] });
  const r = ask(sid, "bespoke-fmt", DISCRIM);
  assert.equal(r.rc, 1, r.err);
  assert.match(r.out, /^NOT_GRANTED \(format bespoke-fmt belongs to no workflow step\)\n$/);
});
caseEnd();

caseBegin("usage errors and invalid input exit 2 without a verdict", "bin/check-high-reject-grant");
test("argument validation: every malformed call exits 2 and prints no verdict", () => {
  const sid = seed("args", { detail: [{ fmt: "detail-plan", discrim: DISCRIM }] });
  const CASES = [
    ["no arguments", []],
    ["missing --discrim", ["--session", sid, "--format", "detail-plan"]],
    ["flag without value", ["--session", sid, "--format", "detail-plan", "--discrim"]],
    ["duplicate flag", ["--session", sid, "--session", sid, "--format", "detail-plan", "--discrim", DISCRIM]],
    ["unknown flag", ["--session", sid, "--format", "detail-plan", "--discrim", DISCRIM, "--force", "1"]],
    ["empty session", ["--session", "", "--format", "detail-plan", "--discrim", DISCRIM]],
    ["traversal session", ["--session", "../x", "--format", "detail-plan", "--discrim", DISCRIM]],
    ["path-like format", ["--session", sid, "--format", "../detail-plan", "--discrim", DISCRIM]],
    ["upper-case format", ["--session", sid, "--format", "Detail-plan", "--discrim", DISCRIM]],
    ["upper-case discrim", ["--session", sid, "--format", "detail-plan", "--discrim", "A1B2C3D4"]],
    ["short discrim", ["--session", sid, "--format", "detail-plan", "--discrim", "a1b2c3"]],
    ["long discrim", ["--session", sid, "--format", "detail-plan", "--discrim", `${DISCRIM}00`]],
  ];
  const wrong = [];
  for (const [label, args] of CASES) {
    const r = grant(args);
    if (r.rc !== 2) wrong.push(`${label}: exit ${r.rc}`);
    if (/GRANTED/.test(r.out)) wrong.push(`${label}: printed a verdict ${JSON.stringify(r.out)}`);
    if (!/^check-high-reject-grant: /.test(r.err)) wrong.push(`${label}: no diagnostic on stderr`);
  }
  assert.deepEqual(wrong, []);
});
caseEnd();

caseBegin("a corrupt state file exits 2 instead of NOT_GRANTED", "bin/check-high-reject-grant");
test("unreadable state: fail with 2, never a verdict", () => {
  const sid = `s-3229-hrg-corrupt-${++n}`;
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`), "{not json");
  const r = ask(sid, "detail-plan", DISCRIM);
  assert.equal(r.rc, 2, `exit (stdout ${r.out})`);
  assert.equal(r.out, "");
  assert.match(r.err, /cannot read state of /);
});
caseEnd();
