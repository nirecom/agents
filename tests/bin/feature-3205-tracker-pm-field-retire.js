"use strict";
// tests/bin/feature-3205-tracker-pm-field-retire.js
// Tests: bin/lib/tracker-fields/expected.js, bin/lib/tracker-fields/judge.js, skills/migrate-tracker/scripts/repair.js, skills/migrate-tracker/scripts/delete-deprecated.js, bin/lib/forge-failure.js
// Tags: TL2, scope:issue-specific, issue-3205, pm-field, migrate, projects-v2, forge
// #3205 retires the Project pm field: the board needs three fields; a pm field still on a board is the
// deprecated-pm-field diagnostic (NEEDED until the user chose to keep it); repair never backfills; delete-deprecated
// deletes only on --apply and records --keep; the pm-field failure reasons are gone. Assumed: judge({fields, board})
// takes the board as "<owner>/<number>", the --board value of delete-deprecated.
// TL3 gap: the field list and field-delete of a real GitHub board; gh is a fake on PATH (fake-gh.js).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const P = require("../lib/pm-state-fixture");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pm-field-retire-"));
const bin = path.join(tmp, "bin");
fs.mkdirSync(bin);
const LOG = path.join(tmp, "gh.log");
const fwd = (p) => String(p).replace(/\\/g, "/");
fs.writeFileSync(path.join(bin, "gh"), `#!/bin/bash\nexec node '${fwd(path.join(__dirname, "feature-3205-tracker-pm-field-retire", "fake-gh.js"))}' "$@"\n`, { mode: 0o755 });
const PATH_KEY = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
const savedPath = process.env[PATH_KEY];
process.env[PATH_KEY] = `${bin}${path.delimiter}${savedPath}`;
process.env.FAKE_GH_LOG = fwd(LOG);
after(() => { process.env[PATH_KEY] = savedPath; delete process.env.FAKE_GH_LOG; delete process.env.FAKE_GH_PM; fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const brief = (r) => JSON.stringify(r).slice(0, 600);
const kinds = (r) => ((r && r.diagnostics) || []).map((d) => d.kind);
const { listStateRoots } = require(path.join(P.ROOT, "hooks", "workflow-state", "state-io", "state-root"));
const keptPath = () => path.join(listStateRoots()[0], "tracker-pm-field-kept.json");
const STATUS = { name: "Status", dataType: "SINGLE_SELECT", options: [{ name: "Todo" }, { name: "In Progress" }, { name: "Done" }] };
const THREE = [{ name: "Content Date", dataType: "DATE" }, STATUS, { name: "session-id", dataType: "TEXT" }];
const WITH_PM = THREE.concat([{ name: "pm", dataType: "TEXT" }]);
const judge = (nodes, extra) => P.load("bin/lib/tracker-fields/judge.js").judge(Object.assign({ fields: { ok: true, nodes }, board: "o/5" }, extra || {}));
const ghCalls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const deletes = () => ghCalls().filter((c) => /field-delete/.test(c.argv.join(" ")) || /deleteProjectV2Field/.test(`${c.argv.join(" ")} ${c.stdin}`));

// dd(args, withPm) -> {status, out, kv} of delete-deprecated.js against the fake gh; the log starts empty.
function dd(args, withPm) {
  fs.writeFileSync(LOG, "");
  const env = Object.assign({}, process.env, { FAKE_GH_PM: withPm ? "1" : "0" });
  const r = cp.spawnSync(process.execPath, [path.join(P.ROOT, "skills", "migrate-tracker", "scripts", "delete-deprecated.js"), ...args], { encoding: "utf8", env, cwd: tmp, timeout: 60000 });
  const kv = {};
  for (const line of String(r.stdout || "").split(/\r?\n/)) { const m = /^([A-Z_]+)=(.*)$/.exec(line); if (m) kv[m[1]] = m[2]; }
  return { status: r.status, out: `${r.stdout || ""}${r.stderr || ""}`, kv };
}

caseBegin("tracker-fields-three", "bin/lib/tracker-fields/expected.js");
test("T1 the board needs three fields (no pm), and --names prints those three", () => {
  const E = P.load("bin/lib/tracker-fields/expected.js");
  assert.deepStrictEqual(E.EXPECTED_FIELDS.map((f) => f.name), ["Content Date", "Status", "session-id"]);
  assert.strictEqual(E.PM, undefined, "expected.js still exports PM");
  const r = cp.spawnSync(process.execPath, [path.join(P.ROOT, "bin", "lib", "tracker-fields", "expected.js"), "--names"], { encoding: "utf8" });
  assert.deepStrictEqual(String(r.stdout).split(/\r?\n/).filter(Boolean), ["Content Date", "Status", "session-id"]);
});
caseEnd();

caseBegin("judge-deprecated-pm-field", "bin/lib/tracker-fields/judge.js");
test("J1 a board with the three fields and no pm is neither NEEDED nor diagnosed", () => {
  const r = judge(THREE);
  assert.deepStrictEqual([r.needed, r.missing, r.diagnostics], [false, [], []], brief(r));
});
test("J2 a pm field still on the board is deprecated-pm-field and NEEDED while no keep is recorded", () => {
  fs.rmSync(keptPath(), { force: true });
  const r = judge(WITH_PM);
  assert.strictEqual(r.needed, true, brief(r));
  assert.deepStrictEqual(r.missing, [], brief(r));
  assert.deepStrictEqual(kinds(r), ["deprecated-pm-field"], brief(r));
});
test("J3 once delete-deprecated --keep recorded the board, the diagnostic stays but is not NEEDED", () => {
  fs.rmSync(keptPath(), { force: true });
  const k = dd(["--board", "o/5", "--keep"], true);
  assert.strictEqual(k.status, 0, k.out);
  const r = judge(WITH_PM);
  assert.strictEqual(r.needed, false, brief(r));
  assert.deepStrictEqual(kinds(r), ["deprecated-pm-field"], brief(r));
  assert.strictEqual(judge(WITH_PM, { board: "o/6" }).needed, true, "a keep for o/5 covered another board");
  fs.rmSync(keptPath(), { force: true });
});
test("J4 the judge reads no pm field values: holders and a failed value read leave no value diagnostic", () => {
  const r = judge(WITH_PM, { holders: { "o/r#1": ["PM-a"] }, values: { ok: false, reason: "timeout" } });
  for (const k of ["undecidable", "unbackfilled", "backfill-conflict"]) assert.ok(!kinds(r).includes(k), brief(r));
});
caseEnd();

caseBegin("repair-no-backfill", "skills/migrate-tracker/scripts/repair.js");
// run(judges) -> {r, calls}: judge answers judges[i] on its i-th call; ensure succeeds; a backfill is recorded if made.
function run(judges) {
  const calls = [];
  let j = 0;
  const r = P.load("skills/migrate-tracker/scripts/repair.js").repair({
    judge: () => { calls.push("judge"); return judges[Math.min(j++, judges.length - 1)]; },
    ensure: () => { calls.push("ensure"); return { ok: true }; },
    backfill: () => { calls.push("backfill"); return { ok: true, written: [], skipped: [], failed: [] }; },
  });
  return { r, calls };
}
const CLEAN = { needed: false, missing: [], diagnostics: [] };
test("R1 a missing field is prepared and judged again, with no backfill after", () => {
  const { r, calls } = run([{ needed: true, missing: ["Status"], diagnostics: [] }, CLEAN]);
  assert.strictEqual(r.ok, true, brief(r));
  assert.deepStrictEqual(calls, ["judge", "ensure", "judge"]);
});
test("R2 a deprecated pm field alone (NEEDED, nothing missing) prepares nothing and backfills nothing", () => {
  const { calls } = run([{ needed: true, missing: [], diagnostics: [{ kind: "deprecated-pm-field", message: "x" }] }]);
  assert.deepStrictEqual(calls, ["judge"]);
});
test("R3 an old unbackfilled diagnostic no longer starts a backfill", () => {
  const { calls } = run([{ needed: false, missing: [], diagnostics: [{ kind: "unbackfilled", count: 1, message: "x" }] }]);
  assert.deepStrictEqual(calls, ["judge"]);
});
caseEnd();

caseBegin("delete-deprecated", "skills/migrate-tracker/scripts/delete-deprecated.js");
test("D1 without --apply the pm field is named and nothing is deleted", () => {
  const r = dd(["--board", "o/5"], true);
  assert.strictEqual(r.kv.DEPRECATED_FIELD, "o/5 PVTF_pm", r.out);
  assert.ok(!("DELETED" in r.kv), r.out);
  assert.deepStrictEqual(deletes(), [], r.out);
});
test("D2 --apply deletes the pm field by its id and says DELETED", () => {
  const r = dd(["--board", "o/5", "--apply"], true);
  assert.strictEqual(r.status, 0, r.out);
  assert.strictEqual(r.kv.DEPRECATED_FIELD, "o/5 PVTF_pm", r.out);
  assert.ok("DELETED" in r.kv, r.out);
  const d = deletes();
  assert.strictEqual(d.length, 1, JSON.stringify(ghCalls()));
  assert.ok(`${d[0].argv.join(" ")} ${d[0].stdin}`.includes("PVTF_pm"), JSON.stringify(d));
});
test("D3 --keep deletes nothing, says KEPT and records the board in the state root", () => {
  fs.rmSync(keptPath(), { force: true });
  const r = dd(["--board", "o/5", "--keep"], true);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok("KEPT" in r.kv, r.out);
  assert.deepStrictEqual(deletes(), []);
  assert.ok(fs.existsSync(keptPath()) && fs.readFileSync(keptPath(), "utf8").includes("o/5"), r.out);
  fs.rmSync(keptPath(), { force: true });
});
test("D4 a board without a pm field says ABSENT and deletes nothing", () => {
  const r = dd(["--board", "o/5", "--apply"], false);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok("ABSENT" in r.kv && !("DELETED" in r.kv), r.out);
  assert.deepStrictEqual(deletes(), []);
});
caseEnd();

caseBegin("pm-field-reasons-retired", "bin/lib/forge-failure.js");
const CODES = ["pm-field-absent", "pm-field-unset-held", "pm-field-ambiguous", "pm-field-truncated"];
test("F1 forge-failure keeps no pm-field reason and its structure advice no longer names the pm field", () => {
  const F = P.load("bin/lib/forge-failure.js");
  for (const k of CODES) assert.ok(!F.NOT_RETRYABLE.has(k), `NOT_RETRYABLE still holds ${k}`);
  assert.doesNotMatch(F.nextActionOf("cycle"), /pm field/i);
});
// walk(dir) -> every .js / .sh file below dir.
function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") out.push(...walk(p)); } else if (/\.(js|sh)$/.test(e.name)) out.push(p);
  }
  return out;
}
test("F2 no source under bin/, hooks/ or skills/ still emits a pm-field reason code", () => {
  const hits = [];
  for (const top of ["bin", "hooks", "skills"]) {
    for (const f of walk(path.join(P.ROOT, top))) {
      const text = fs.readFileSync(f, "utf8");
      for (const k of CODES) if (text.includes(k)) hits.push(`${path.relative(P.ROOT, f)}: ${k}`);
    }
  }
  assert.deepStrictEqual(hits, []);
});
caseEnd();
