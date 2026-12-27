"use strict";
// Tests: bin/lib/pm-notify/cli.js, bin/workflow/lib/next-step/cli.js
// Tags: TL2, scope:issue-specific, issue-3205, pm-id, pm-notify, next-step, pm-level
// #3205: the CLI surfaces that name a PM take a PM id (or name), never the retired tag:
// bin/pm-notify dispatches its verbs and turns a refusal into REASON= lines with exit 1/2 (check-header is retired, #3222);
// next-step's usage names --audit-route pm[:<id|name>], which is only accepted with --gate.
// TL3 gap (what this test does NOT catch):
// - a live session choosing the PM audit route from the GATE_HINT a real gate prints.
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pm-cli-surface-"));
after(() => { fs.rmSync(cwd, { recursive: true, force: true }); restore(); });
const ROOT = path.resolve(__dirname, "..", "..");
const { main } = require(path.join(ROOT, "bin", "lib", "pm-notify", "cli"));
const P3144 = require("../hooks/feature-3144-pm-review-writer/fixture");

// notify(argv) -> {code, out, err} of an in-process bin/pm-notify run.
function notify(argv) {
  let out = "";
  let err = "";
  const code = main(argv, { out: (s) => { out += s; }, err: (s) => { err += s; } });
  return { code, out, err };
}
// nextStep(args) -> {code, out, err} of the real bin/workflow/next-step in a neutral cwd.
function nextStep(args) {
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "workflow", "next-step"), ...args], { cwd, env: process.env, encoding: "utf8", timeout: 60000, windowsHide: true });
  return { code: r.status, out: String(r.stdout || ""), err: String(r.stderr || "") };
}

caseBegin("pm-notify-cli-dispatch", "bin/lib/pm-notify/cli.js");
test("C1 an unknown or missing verb is a usage refusal (exit 2, REASON=usage) listing every verb, check-header no longer among them", () => {
  for (const argv of [["bogus"], [], ["toString"]]) {
    const r = notify(argv);
    assert.deepStrictEqual([r.code, r.out.trim()], [2, "REASON=usage"], JSON.stringify(r));
    for (const verb of ["record", "next", "settle", "close", "inbox", "detach"]) assert.match(r.err, new RegExp(verb), JSON.stringify(r));
    assert.doesNotMatch(r.err, /check-header/, JSON.stringify(r));
  }
});
test("C2 a verb's refusal keeps its own REASON line and exit code: settle with a bad --result is a usage error", () => {
  const r = notify(["settle", "--id", "note-x", "--result", "bogus"]);
  assert.strictEqual(r.code, 2, JSON.stringify(r));
  assert.match(r.out, /^REASON=usage$/m, JSON.stringify(r));
  assert.match(r.err, /^pm-notify: /m, JSON.stringify(r));
});
test("C3 the retired check-header verb (#3222) is an unknown verb: usage refusal, no RESULT line", () => {
  const r = notify(["check-header", "--pm-id", "pm-abcdefghij", "--pm-issues", "", "--closes", "o/r#1"]);
  assert.deepStrictEqual([r.code, r.out.trim()], [2, "REASON=usage"], JSON.stringify(r));
  assert.doesNotMatch(r.out, /^RESULT=/m, JSON.stringify(r));
});
caseEnd();

// #3056: bin/pm-state gains the read-only pml2 subcommand; its usage refusal lists it among the subcommands.
caseBegin("pm-state-cli-pml2-surface", "bin/lib/pm-state/cli.js");
test("C4 bin/pm-state's usage refusal names pml2, and pml2 --repo answers JSON with exit 0 on an empty state root", () => {
  const run = (args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "pm-state"), ...args], { cwd, env: process.env, encoding: "utf8", timeout: 60000, windowsHide: true });
  const u = run(["no-such-command"]);
  assert.strictEqual(u.status, 2, JSON.stringify(u.stderr));
  assert.match(String(u.stderr), /\bpml2\b/);
  const r = run(["pml2", "--repo", "o/x"]);
  assert.strictEqual(r.status, 0, String(r.stderr));
  assert.deepStrictEqual(JSON.parse(String(r.stdout).trim()), { repo: "o/x", pml2: null });
});
caseEnd();

caseBegin("next-step-cli-audit-route", "bin/workflow/lib/next-step/cli.js");
test("S1 --help names --audit-route pm[:<id|name>] and says the value is a PM id or name", () => {
  const r = nextStep(["--help"]);
  assert.strictEqual(r.code, 0, JSON.stringify(r));
  assert.ok(r.out.includes("--audit-route pm[:<id|name>]"), r.out);
  assert.match(r.out, /PM id or name/, r.out);
  assert.doesNotMatch(r.out, /pm\[:<tag>\]/, r.out);
});
test("S2 --audit-route without --gate exits 64; without a value it exits 1", () => {
  const noGate = nextStep(["--session", "s-3205", "--audit-route", "pm:pm-abcdefghij"]);
  assert.strictEqual(noGate.code, 64, JSON.stringify(noGate));
  assert.match(noGate.err, /--audit-route is only meaningful with --gate/, JSON.stringify(noGate));
  const bare = nextStep(["--gate", "--audit-route"]);
  assert.strictEqual(bare.code, 1, JSON.stringify(bare));
  assert.match(bare.err, /--audit-route requires an argument/, JSON.stringify(bare));
});
// #3118: the values the gate accepts, judged where the gate reads them (pickRequested) under the owner stub.
const F = P3144.make(cwd);
const pick = (sid, value) => require(path.join(ROOT, "bin", "workflow", "lib", "next-step", "pm-audit-route.js")).pickRequested(sid, value);
test("S3 --audit-route takes pm, pm:<id|name>, pm-session:<sid> and pm-once:<id|name>", () => {
  require(P3144.PRELOAD).install();
  const A = F.pm("PM-alpha");
  const B = F.pm("PM-beta");
  F.setOwners({ 3901: A, 3902: B });
  const rows = [
    { value: `pm:${B.id}`, once: false },
    { value: "pm:PM-beta", once: false },
    { value: `pm-session:${B.session_id}`, once: false },
    { value: `pm-once:${B.id}`, once: true },
    { value: "pm-once:PM-beta", once: true },
  ];
  for (const { value, once } of rows) {
    const r = pick(F.target([3901, 3902]), value);
    assert.deepStrictEqual([r.pm && r.pm.session_id, r.once], [B.session_id, once], `${value}: ${JSON.stringify(r)}`);
    if (once) assert.strictEqual(r.recorded, false, value);
  }
  const one = pick(F.target([3901]), "pm");
  assert.deepStrictEqual([one.pm && one.pm.session_id, one.once, one.recorded], [A.session_id, false, false], JSON.stringify(one));
  const several = pick(F.target([3901, 3902]), "pm");
  assert.deepStrictEqual([several.refused, several.pms.length], ["several-assigned-pms", 2], JSON.stringify(several));
  F.setOwners({ 3901: null });
  assert.strictEqual(pick(F.target([3901]), "pm").subagent, true);
});
test("S4 any other --audit-route value is refused as audit-route-invalid without a PM", () => {
  require(P3144.PRELOAD).install();
  F.setOwners({ 3901: F.pm("PM-alpha") });
  const sid = F.target([3901]);
  for (const value of ["", "subagent", "PM", "pm:", "pm-session", "pm-session:", "pm-once", "pm-once:", "pm:a b", "pm-session:a/b", "pm-other:x", "xpm:x", "pm:x\npm"]) {
    const r = pick(sid, value);
    assert.deepStrictEqual([r.refused, r.pm], ["audit-route-invalid", undefined], `${JSON.stringify(value)}: ${JSON.stringify(r)}`);
  }
});
caseEnd();
