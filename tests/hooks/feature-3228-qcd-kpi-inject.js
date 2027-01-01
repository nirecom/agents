"use strict";
// Tests: hooks/lib/qcd-kpi/inject.js, hooks/lib/pm-instructions/inject.js, hooks/session-start.js, hooks/post-compact.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, pm-session, session-start, post-compact, fail-open, conv-lang, install-marker, job-log, pm-level, issue-3331, omitted-line
// #3228 S8 (detail plan): renderQcdKpiBlock(now) reads the QCD-KPI ledger: header [qcd-kpi] (level pml2: the census header [qcd-kpi qcd_max_fixer_sessions=…]), the D-OIS line (#3383: always there), one line per broken line, one `unmeasured:` line, a no-ledger line,
// 2048 bytes at most. The PM role gets it after the duties block from both SessionStart and PostCompact.
// Split, in feature-3228-qcd-kpi/: inject-p3-cases.js (opts.level, empty rows, value unit); omitted-cases.js (byte cap, #3331 omitted line).
// Assumed: the child env's CONV_LANG picks the reference label (japanese -> the Japanese label, english/noop -> reference).
// lang-check: ignore -- the Japanese reference label is user-facing output pinned by tests (functional data).
// TL3 gap (what this test does NOT catch):
// - a real Claude Code host feeding the injected text to the model.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../bin/feature-3228-qcd-kpi/fixture");
const W8 = require("./feature-3019-pm-instructions/world");
const { ON, expectHere, restOf } = require("./feature-3228-qcd-kpi/expected-seed");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-inject-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-top");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
const CFG = path.join(TMP, "cfg");
fs.mkdirSync(CFG);
// The census reads MAX_SESSIONS_PER_HOST from AGENTS_MAIN_ROOT (CFG)/.env only; children never carry it in their env.
fs.writeFileSync(path.join(CFG, ".env"), "MAX_SESSIONS_PER_HOST=7\n");
const NOW = "2026-12-05T03:00:00.000Z";
const PROBE = path.join(__dirname, "feature-3228-qcd-kpi", "render-probe.js");
// A Claude config dir with no sessions/ dir: the census of a PML2 block is unknown; never the developer's real one.
const NO_SESSIONS_CONFIG = path.join(TMP, "no-sessions", ".claude");
// The census reads <os.homedir()>/.agents/session-reservations: children get a tmp HOME / USERPROFILE.
const HOME = expectHere(path.join(TMP, "home"));
let n = 0;

// stateWith(rows) -> a fresh AGENTS_STATE_DIR whose ledger holds rows (null -> no ledger file), next to a spike
// result computed at NOW with no spikes, so no case sees the #3328 S11 `spike(stale)` mark (that file owns it).
function stateWith(rows) {
  const dir = path.join(TMP, `state-${++n}`);
  fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
  if (rows) F.writeLines(F.ledgerPathIn(path.join(dir, "logs")), rows);
  fs.writeFileSync(path.join(dir, "logs", "qcd-kpi-spike.json"), JSON.stringify({ computed_at: NOW, day: NOW.slice(0, 10), spikes: [], data_short: 0 }));
  return dir;
}
// block(rows, env, opts) -> renderQcdKpiBlock(NOW, opts)'s output in a child, on the PC expected to measure.
function block(rows, env = {}, opts = undefined) {
  const e = Object.assign({}, process.env, { AGENTS_STATE_DIR: stateWith(rows), AGENTS_MAIN_ROOT: CFG, CONV_LANG: "english", CLAUDE_CONFIG_DIR: NO_SESSIONS_CONFIG, HOME, USERPROFILE: HOME }, ON, env);
  delete e.CLAUDE_CODE_SESSION_ID;
  if (!("MAX_SESSIONS_PER_HOST" in env)) delete e.MAX_SESSIONS_PER_HOST;
  const r = cp.spawnSync(process.execPath, [PROBE, NOW, ...(opts ? [JSON.stringify(opts)] : [])], { cwd: TMP, env: e, encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(`probe exit=${r.status}: ${String(r.stderr).split("\n").find((l) => /Error|Cannot find/.test(l)) || r.stderr}`);
  return JSON.parse(r.stdout).out;
}
const broke = (terms, reference = false) => ({ breached: true, terms, reference });
const fresh = "2026-12-05T02:00:00.000Z";

caseBegin("render-breaches", "hooks/lib/qcd-kpi/inject.js");
const BREACH = [
  F.ledgerRow({ kpi_id: "D-TTR", unit: "h", value: 200, baseline: 24, priority: 2, owner_pm: "pm-ownera0001", measured_at: fresh, hard: broke(["abs"]), warn: broke(["abs"]) }),
  F.ledgerRow({ kpi_id: "D-OIS", unit: "count", value: 690, baseline: 680, priority: 1, owner_pm: "pm-ownerb0001", measured_at: fresh, warn: broke(["ratio"]) }),
  F.ledgerRow({ kpi_id: "C-RTR", value: 1, measured_at: fresh }),
];
test("3228 S8: with no level the header is exactly [qcd-kpi]; neither QCD_MAX_SESSIONS nor census fields appear", () => {
  const out = block(BREACH, { QCD_MAX_SESSIONS: "7" });
  assert.strictEqual(String(out).split("\n")[0], "[qcd-kpi]", String(out));
  assert.ok(!out.includes("QCD_MAX_SESSIONS") && !out.includes("qcd_max_fixer_sessions"), out);
});
// #3228 p3-7: a space separates the value from its unit (`value=200 h`), was `value=200h`.
test("3228 S8: a broken HARD line -> `<id> HARD value=<v> <unit> baseline=<b> line=<term> owner=<pm> measured=<full ledger time>`", () => {
  assert.match(block(BREACH), /^D-TTR HARD value=200 h baseline=24 line=.*abs.* owner=pm-ownera0001 measured=2026-12-05T02:00:00\.000Z$/m);
});
test("3228 S8 (#3328 WARN): a broken WARN line is shown with its own term", () => {
  assert.match(block(BREACH), /^D-OIS WARN value=690 count baseline=680 line=.*ratio.* owner=pm-ownerb0001 measured=2026-12-05T02:00:00\.000Z$/m);
});
test("3228 S8: a measured row with no broken line is not shown", () => {
  assert.ok(!/^C-RTR\b/m.test(block(BREACH)), block(BREACH));
});
test("3228 S8: broken rows come in priority order", () => {
  const out = block(BREACH);
  const [warn, hard] = [out.search(/^D-OIS WARN value=/m), out.search(/^D-TTR HARD value=/m)];
  assert.ok(warn >= 0 && warn < hard, out);
});
test("3228 S8 (#3383 D-OIS line): all measured, fresh and unbroken -> the header and the D-OIS line only", () => {
  assert.deepStrictEqual(restOf(block([F.ledgerRow({ kpi_id: "C-RTR", measured_at: fresh })])), ["[qcd-kpi]"]);
});
caseEnd();

caseBegin("render-unmeasured-and-stale", "hooks/lib/qcd-kpi/inject.js");
const UNM = [
  F.ledgerRow({ kpi_id: "Q-ORC", measured_at: "2026-12-04T03:00:00.000Z" }),
  F.ledgerRow({ kpi_id: "Q-ORC", status: "unmeasured", value: null, reason: "timeout", measured_at: fresh }),
  // value null: a Jev-unmeasured KPI with a value is marked on its own line instead (#3228 T-D5, inject-p3-cases jevMark).
  F.ledgerRow({ kpi_id: "Q-CFR", jev_part: "unmeasured", value: null, measured_at: fresh }),
  F.ledgerRow({ kpi_id: "Q9", cadence: "daily", measured_at: "2026-11-15T03:00:00.000Z" }),
];
test("3228 S8: one `unmeasured:` line holds a just-written unmeasured row with its reason", () => {
  const lines = block(UNM).split("\n").filter((l) => l.startsWith("unmeasured:"));
  assert.strictEqual(lines.length, 1, block(UNM));
  assert.match(lines[0], /\bQ-ORC\(timeout\)/);
});
test("3228 S8: a jev_part still unmeasured and a stale row join the same line", () => {
  const line = block(UNM).split("\n").find((l) => l.startsWith("unmeasured:")) || "";
  assert.match(line, /\bQ-CFR\(/);
  assert.match(line, /\bQ9\(/);
});
test("3228 S8: no ledger -> `no QCD-KPI ledger (cron jobs not installed)`", () => {
  assert.match(String(block(null)), /no QCD-KPI ledger \(cron jobs not installed\)/);
});
caseEnd();

caseBegin("render-no-ledger-three-states", "hooks/lib/qcd-kpi/inject.js");
// #3228 reopen D5: with no ledger, cron-jobs.jsonl (or a rotated generation) wins, then the install marker
// logs/cron-jobs-install.json; with neither the not-installed line stays as it was.
const RAN = "no QCD-KPI ledger (cron jobs ran but wrote none; see cron-jobs.jsonl)";
const NEVER_RAN = "no QCD-KPI ledger (cron jobs installed but never ran; check the scheduled task)";
const NOT_INSTALLED = "no QCD-KPI ledger (cron jobs not installed)";
// noLedger(files) -> what follows the header and the D-OIS line for a state dir with no ledger and the given logs/ files.
function noLedger(files) {
  const dir = stateWith(null);
  for (const f of files) fs.writeFileSync(path.join(dir, "logs", f), f.startsWith("cron-jobs-install") ? "{\"v\":1,\"scheduler\":\"crontab\"}\n" : "{\"event\":\"end\",\"name\":\"qcd-kpi\",\"exit_code\":1}\n");
  return restOf(block(null, { AGENTS_STATE_DIR: dir })).slice(1).join("\n");
}
test("3228 D5: no ledger, cron-jobs.jsonl present -> the ran-but-wrote-none line", () => {
  assert.strictEqual(noLedger(["cron-jobs.jsonl"]), RAN);
});
test("3228 D5: no ledger, only the marker -> the installed-but-never-ran line", () => {
  assert.strictEqual(noLedger(["cron-jobs-install.json"]), NEVER_RAN);
});
test("3228 D5: no ledger, no jsonl, no marker -> the not-installed line, unchanged", () => {
  assert.strictEqual(noLedger([]), NOT_INSTALLED);
});
test("3228 D5: only a rotated cron-jobs.jsonl.1 still counts as ran", () => {
  assert.strictEqual(noLedger(["cron-jobs.jsonl.1"]), RAN);
});
test("3228 D5: jsonl and marker both present -> ran wins", () => {
  assert.strictEqual(noLedger(["cron-jobs-install.json", "cron-jobs.jsonl"]), RAN);
});
test("3228 D5: a ledger present ignores the jsonl and the marker (no no-ledger line)", () => {
  const dir = stateWith([F.ledgerRow({ kpi_id: "C-RTR", measured_at: fresh })]);
  for (const f of ["cron-jobs.jsonl", "cron-jobs-install.json"]) fs.writeFileSync(path.join(dir, "logs", f), "{}\n");
  assert.ok(!/no QCD-KPI ledger/.test(String(block(null, { AGENTS_STATE_DIR: dir }))));
});
test("3228 D5: inject.js exports the three no-ledger texts", () => {
  const m = require(path.join(F.ROOT, "hooks", "lib", "qcd-kpi", "inject.js"));
  assert.deepStrictEqual([m.NO_LEDGER, m.NO_LEDGER_RAN, m.NO_LEDGER_NEVER_RAN], [NOT_INSTALLED, RAN, NEVER_RAN]);
});
caseEnd();

caseBegin("render-reference-label", "hooks/lib/qcd-kpi/inject.js");
const REF = [
  F.ledgerRow({ kpi_id: "Q-ORC", value: 1, components: { high: 1 }, measured_at: fresh, hard: broke(["abs"], true) }),
  F.ledgerRow({ kpi_id: "D-OIS", value: 690, baseline: 680, priority: 2, measured_at: fresh, warn: broke(["ratio"]) }),
];
test("3228 S8: a reference HARD line reads 参考値 under CONV_LANG=japanese", () => {
  assert.match(block(REF, { CONV_LANG: "japanese" }), /^Q-ORC HARD 参考値 value=/m);
});
test("3228 S8: the same line reads `reference` under a noop CONV_LANG", () => {
  assert.match(block(REF, { CONV_LANG: "english" }), /^Q-ORC HARD reference value=/m);
});
test("3228 S8: a non-reference line carries no label", () => {
  assert.match(block(REF, { CONV_LANG: "japanese" }), /^D-OIS WARN value=/m);
});
caseEnd();

const OMIT = require("./feature-3228-qcd-kpi/omitted-cases")({ block });
caseBegin("render-cap", "hooks/lib/qcd-kpi/inject.js");
OMIT.cap();
caseEnd();
caseBegin("render-cap-keeps-unmeasured-count", "hooks/lib/qcd-kpi/inject.js");
OMIT.unmeasuredCount();
caseEnd();
caseBegin("render-omitted-line", "hooks/lib/qcd-kpi/inject.js");
OMIT.omittedLine();
caseEnd();
caseBegin("render-omitted-line-boundary", "hooks/lib/qcd-kpi/inject.js");
OMIT.boundary();
caseEnd();
caseBegin("render-omitted-line-minimal-forms", "hooks/lib/qcd-kpi/inject.js");
OMIT.minimalForms();
caseEnd();
caseBegin("render-omitted-line-every-kpi-broken", "hooks/lib/qcd-kpi/inject.js");
OMIT.everyKpiBroken();
caseEnd();

const P3 = require("./feature-3228-qcd-kpi/inject-p3-cases")({ TMP, CFG, NOW, stateWith });
caseBegin("render-empty-rows", "hooks/lib/qcd-kpi/inject.js");
P3.emptyRows();
caseEnd();
caseBegin("render-one-line-per-kpi", "hooks/lib/qcd-kpi/inject.js");
P3.oneLinePerKpi();
caseEnd();
caseBegin("render-value-unit", "hooks/lib/qcd-kpi/inject.js");
P3.valueUnit();
caseEnd();
caseBegin("render-level-pml2", "hooks/lib/qcd-kpi/inject.js");
P3.levelPml2();
caseEnd();
caseBegin("render-level-pml2-list-unreadable", "hooks/lib/qcd-kpi/inject.js");
P3.levelPml2ListUnreadable();
caseEnd();
caseBegin("render-census-header", "hooks/lib/qcd-kpi/inject.js");
P3.censusHeader();
caseEnd();
caseBegin("render-rounding", "hooks/lib/qcd-kpi/inject.js");
P3.rounding();
caseEnd();
caseBegin("render-jev-mark", "hooks/lib/qcd-kpi/inject.js");
P3.jevMark();
caseEnd();

caseBegin("pm-hooks-carry-block", "hooks/lib/pm-instructions/inject.js");
const S = W8.makeShared(TMP);
const w = W8.makeWorld(S, "qcd");
const pmSid = W8.P.uuid(0x32280001);
const wf = W8.P.uuid(0x32280002);
w.pm(pmSid, W8.P.pm({ id: "pm-qcdaaaaaaa", name: "PM-qcd", issues: [5101] }));
w.plain(wf);
w.intent(wf, ["#5101"]);
expectHere(S.home);
const LED = Object.assign({ AGENTS_STATE_DIR: stateWith([F.ledgerRow({ kpi_id: "D-TTR", unit: "h", value: 200, baseline: 24, measured_at: new Date().toISOString(), hard: broke(["abs"]) })]) }, ON);
test("3228 S8: the PM library output is the duties block followed by the QCD-KPI block", () => {
  const r = w.probe({ sid: pmSid, deadline: "hook" }, LED);
  const v = String(r.value);
  assert.ok(v.startsWith("[pm-instructions role=pm "), W8.brief(r));
  assert.ok(v.indexOf("[qcd-kpi") > v.indexOf("[pm-instructions"), W8.brief(r));
});
test("3228 S8: PostCompact's library call returns within the 5 s hook budget", () => {
  const r = w.probe({ sid: pmSid, deadline: "hook" }, LED);
  assert.ok(String(r.value).includes("[qcd-kpi"), W8.brief(r));
  assert.ok(r.innerMs < 5000, `${r.innerMs} ms`);
});
test("3228 S8: the real duties md is not truncated when the QCD-KPI block follows it", () => {
  const v = String(w.probe({ sid: pmSid, deadline: "hook" }, LED).value);
  assert.ok(v.includes("[qcd-kpi"), "the QCD-KPI block is missing");
  const duties = v.slice(0, v.indexOf("[qcd-kpi"));
  assert.ok(!/truncated at/.test(duties), "the duties block was truncated");
  assert.ok(Buffer.byteLength(duties, "utf8") <= W8.MAX_BYTES, `${Buffer.byteLength(duties, "utf8")} bytes`);
});
test("3228 S8 (#3383 D-OIS line): a ledger that cannot be read leaves the duties block, the QCD header and the D-OIS line (fail-open)", () => {
  const bad = path.join(TMP, "state-bad");
  fs.mkdirSync(F.ledgerPathIn(path.join(bad, "logs")), { recursive: true });
  const r = w.probe({ sid: pmSid, deadline: "hook" }, Object.assign({}, ON, { AGENTS_STATE_DIR: bad }));
  const v = String(r.value);
  assert.ok(v.startsWith("[pm-instructions role=pm "), W8.brief(r));
  assert.ok(v.includes("[qcd-kpi"), W8.brief(r));
  restOf(v.slice(v.indexOf("[qcd-kpi")));
});
for (const [file, event] of [["session-start.js", "SessionStart"], ["post-compact.js", "PostCompact"]]) {
  test(`3228 S8: ${event} gives a PM session the QCD-KPI block`, () => {
    const r = w.hook(file, pmSid, event, LED);
    assert.strictEqual(r.code, 0, r.err);
    assert.ok(r.ctx.includes("[qcd-kpi") && /^D-TTR HARD /m.test(r.ctx), r.ctx.slice(-600));
  });
  test(`3228 S8: ${event} gives a workflow session no QCD-KPI block`, () => {
    const r = w.hook(file, wf, event, LED);
    assert.strictEqual(r.code, 0, r.err);
    assert.ok(!r.ctx.includes("[qcd-kpi"), r.ctx.slice(-600));
  });
}
caseEnd();
