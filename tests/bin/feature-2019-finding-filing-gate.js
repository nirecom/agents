"use strict";
// tests/bin/feature-2019-finding-filing-gate.js
// Tests: bin/finding-filing-gate
// Tags: TL2, bin, issue-create, confirm-gate, g0, finding-approval, severity, proposal-sha256, fail-closed, table-driven, scope:issue-specific, bundle-approval, notes-promotion, security, issue-3198
// #2019 S4-4: finding-filing-gate prints `g0: pass|confirm|defer` + `reason:` — pass on a consumed
// approval record or the HIGH auto condition (HIGH claim, `## Severity` HIGH — reason, reviewer HIGH,
// matching proposal_sha256; an approval is spent first when there is one); defer on a HIGH claim the
// reviewer could not judge; confirm otherwise. Texts and Jev: tests/bin/feature-3329-filing-gate.js.
// Assumption: the claim JSON carries severity/title/body at the top level and under `proposal`.
// The eval-confirm-gate.sh wiring: tests/skills/feature-2019-finding-filing-gate.sh.
// TL3 gap: the live Phase 3 hand-off (SKILL.md 3f/3g) and a real codex review.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2019g-"));
after(() => { restore(); fs.rmSync(SCRATCH, { recursive: true, force: true }); });
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
fs.mkdirSync(path.join(SCRATCH, "cwd"));

const ROOT = path.resolve(__dirname, "..", "..");
const GATE = path.join(ROOT, "bin", "finding-filing-gate");
const SID = "5e1d2c3b-2019-4e01-8a9b-0c1d2e3f4e01";
const APPROVAL = path.join(process.env.WORKFLOW_STATE_DIR, `${SID}.finding-filing-approval`);
const CLAIM = path.join(SCRATCH, "claim.json");
const REVIEW = path.join(SCRATCH, "review.json");
const HIGH_BODY = "Crash on save.\n\n## Severity\nHIGH — data loss on every save of a CRLF file";
const ZERO_SHA = "0".repeat(64);

// approval(records) — a fresh approval record of one user input, one row per record (#3329 format).
// `keys` holds one key set per slot; a typed command has keys null.
function approval(records) {
  const at = new Date().toISOString();
  const prompt_id = "a1b2c3d4e5f60718";
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${SID}.finding-filing-prompt`), JSON.stringify({ id: prompt_id }));
  fs.writeFileSync(APPROVAL, records.map((r, i) => {
    const keys = r.keys || null;
    const record = { id: `rec-${i}`, dialog_id: null, slots: keys ? keys.length : 1, at, ...r, keys };
    const row = keys ? { event: "answer", tool_use_id: `toolu_${i}`, records: [record] } : { event: "prompt", record };
    return `\n${JSON.stringify({ prompt_id, at, ...row })}`;
  }).join(""));
}
// claim(severity, body) — the proposal JSON (top level and under `proposal`).
function claim(severity, body) {
  const p = { title: "Save crashes", severity, body };
  fs.writeFileSync(CLAIM, JSON.stringify(Object.assign({ proposal: p }, p)));
}
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// review(status, severity|null, sha|null) — a final-artifact-shaped review; null omits the field.
function review(status, severity, proposalSha) {
  const r = { status };
  if (severity !== null) r.severity = severity;
  if (proposalSha !== null) r.proposal_sha256 = proposalSha;
  fs.writeFileSync(REVIEW, JSON.stringify({ verdict: "none", survey: { verdict: "none" }, review: r }));
}
// g0(args) -> { status, g0: the verdict word, reason: the first reason text, reasons: count of `reason:` lines }.
function g0(args) {
  const env = Object.assign({}, process.env, { CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [GATE, ...args], { env, cwd: path.join(SCRATCH, "cwd"), encoding: "utf8", timeout: 60000 });
  const out = String(r.stdout || "");
  const m = /^g0: (.*)$/m.exec(out);
  const why = /^reason: (.*)$/m.exec(out);
  return { status: r.status, g0: m ? m[1] : "", reason: why ? why[1] : "", reasons: (out.match(/^reason:/gm) || []).length };
}
const gate = (...extra) => g0(["--session", SID, "--review", REVIEW, "--claim", CLAIM, ...extra]);
const rawApproval = () => (fs.existsSync(APPROVAL) ? fs.readFileSync(APPROVAL, "utf8") : "");
// leftKeys() — the keys (or the type) of the records no `used` row names.
function leftKeys() {
  const rows = rawApproval().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const used = new Set(rows.filter((r) => r.event === "used").map((r) => r.record_id));
  return rows.flatMap((r) => (r.record ? [r.record] : r.records || [])).filter((r) => !used.has(r.id)).flatMap((r) => (r.keys ? r.keys.flat() : [r.type])).sort();
}
const hasRecord = (s) => leftKeys().includes(s);

caseBegin("pass-on-approval-record", "bin/finding-filing-gate");
test("pass-on-approval-record: one record passes once; a keyed answer passes only its key", () => {
  claim("MEDIUM", "Save is slow.");
  review("upheld", "MEDIUM", sha(CLAIM));
  approval([{ type: "typed-command" }]);
  const first = gate();
  assert.strictEqual(first.g0, "pass", "typed-command record: pass");
  assert.strictEqual(first.reasons, 1, "exactly one reason line");
  assert.strictEqual(gate().g0, "confirm", "the record is spent");
  approval([{ type: "askuser-answer", dialog_id: "issue-create.confirm-gate", keys: [["9a9a1b1b"]] }]);
  assert.strictEqual(gate("--finding-key", "0f0f0f0f").g0, "confirm", "another key: confirm");
  assert.strictEqual(gate("--finding-key", "9a9a1b1b").g0, "pass", "the answered key: pass");
  assert.strictEqual(gate("--finding-key", "9a9a1b1b").g0, "confirm", "the answer is spent");
  fs.rmSync(APPROVAL, { force: true });
  assert.strictEqual(gate().g0, "confirm", "no approval file: confirm");
});
caseEnd();

caseBegin("typed-command-files-a-low-claim", "bin/finding-filing-gate");
test("typed-command-files-a-low-claim: the typed /issue-create passes a LOW claim once", () => {
  claim("LOW", "Log wording is unclear.");
  review("upheld", "LOW", sha(CLAIM));
  approval([{ type: "typed-command" }]);
  assert.strictEqual(gate().g0, "pass", "LOW claim with a typed-command record: pass");
  assert.ok(!hasRecord("typed-command"), "the typed-command record is consumed");
  assert.strictEqual(gate().g0, "confirm", "second run: confirm");
  fs.rmSync(APPROVAL, { force: true });
});
caseEnd();

caseBegin("high-auto-condition", "bin/finding-filing-gate");
test("high-auto-condition: HIGH claim + evidence + reviewer HIGH + same sha passes with or without an approval", () => {
  claim("HIGH", HIGH_BODY);
  for (const st of ["upheld", "disputed"]) {
    review(st, "HIGH", sha(CLAIM));
    approval([{ type: "typed-command" }]);
    assert.strictEqual(gate().g0, "pass", `${st}, approval present: pass`);
    assert.ok(!hasRecord("typed-command"), `${st}: the approval is spent first`);
    assert.strictEqual(gate().g0, "pass", `${st}, approval spent: pass`);
  }
  fs.rmSync(APPROVAL, { force: true });
});
caseEnd();

caseBegin("high-without-evidence-or-same-review-confirms", "bin/finding-filing-gate");
test("high-without-evidence-or-same-review-confirms: each missing leg of the auto condition confirms", () => {
  // [name, body, review severity, sha mode]
  const ROWS = [
    ["no Severity section", "Crash on save.", "HIGH", "match"],
    ["Severity without a reason", "Crash.\n\n## Severity\nHIGH", "HIGH", "match"],
    ["Severity says MEDIUM", "Crash.\n\n## Severity\nMEDIUM — minor", "HIGH", "match"],
    ["reviewer says MEDIUM", "Crash.\n\n## Severity\nHIGH — data loss", "MEDIUM", "match"],
    ["proposal_sha256 differs", "Crash.\n\n## Severity\nHIGH — data loss", "HIGH", "other"],
    ["proposal_sha256 missing", "Crash.\n\n## Severity\nHIGH — data loss", "HIGH", "none"],
  ];
  for (const [name, body, rsev, shaMode] of ROWS) {
    claim("HIGH", body);
    const s = shaMode === "match" ? sha(CLAIM) : shaMode === "other" ? ZERO_SHA : null;
    review("upheld", rsev, s);
    assert.strictEqual(gate().g0, "confirm", `${name}: confirm`);
  }
});
caseEnd();

caseBegin("high-with-reviewer-unavailable-defers", "bin/finding-filing-gate");
test("high-with-reviewer-unavailable-defers: an unjudged HIGH claim defers; MEDIUM confirms", () => {
  claim("HIGH", HIGH_BODY);
  // [name, status, severity] — fallback-shaped (skipped), codex-shaped invalid, out-of-vocabulary, missing.
  const ROWS = [
    ["fallback skipped review", "skipped", null],
    ["codex invalid review", "invalid", null],
    ["out-of-vocabulary severity", "upheld", "SEVERE"],
    ["severity missing", "upheld", null],
  ];
  for (const [name, st, rsev] of ROWS) {
    review(st, rsev, sha(CLAIM));
    assert.strictEqual(gate().g0, "defer", `${name}: defer`);
  }
  claim("MEDIUM", "Slow.");
  review("invalid", null, null);
  assert.strictEqual(gate().g0, "confirm", "MEDIUM claim with an invalid review: confirm");
});
caseEnd();

caseBegin("bad-input-fails-closed", "bin/finding-filing-gate");
test("bad-input-fails-closed: missing review, broken claim, no --session never pass", () => {
  claim("HIGH", HIGH_BODY);
  review("upheld", "HIGH", sha(CLAIM));
  assert.strictEqual(g0(["--session", SID, "--review", path.join(SCRATCH, "no-such.json"), "--claim", CLAIM]).g0, "confirm", "missing review: confirm");
  const broken = path.join(SCRATCH, "broken.json");
  fs.writeFileSync(broken, "{ not json");
  assert.strictEqual(g0(["--session", SID, "--review", REVIEW, "--claim", broken]).g0, "confirm", "broken claim: confirm");
  assert.strictEqual(g0(["--review", REVIEW, "--claim", CLAIM]).g0, "confirm", "no --session: confirm");
});
caseEnd();

caseBegin("high-with-reviewer-unavailable-consumes-approval", "bin/finding-filing-gate");
test("high-with-reviewer-unavailable-consumes-approval: an approval record turns the defer into a pass", () => {
  claim("HIGH", HIGH_BODY);
  review("invalid", null, sha(CLAIM));
  approval([{ type: "typed-command" }]);
  assert.strictEqual(gate().g0, "pass", "HIGH claim, no reviewer severity, approval present: pass");
  assert.ok(!hasRecord("typed-command"), "the approval record is consumed");
  assert.strictEqual(gate().g0, "defer", "record spent: back to defer");
  fs.rmSync(APPROVAL, { force: true });
});
caseEnd();

// #3198 Step C: `--finding-key` may repeat. Two or more keys skip the HIGH auto condition and always
// consume approvals for every key at once; one missing approval defers with `bundle approval incomplete`
// and consumes nothing. One key keeps the #2019 result. eval-confirm-gate.sh wiring:
// tests/skills/feat-1763-confirm-gate-matrix.sh. Assumption: the defer reason reads `bundle approval incomplete`.
const [KH, KM, KX] = ["a1a1b2b2", "c3c3d4d4", "e5e5f6f6"];
const FINAL = "notes-promotion.final-list";
const keysArgs = (...keys) => keys.flatMap((k) => ["--finding-key", k]);
// highAuto() — a HIGH claim that meets every leg of the #2019 auto condition.
function highAuto() {
  claim("HIGH", HIGH_BODY);
  review("upheld", "HIGH", sha(CLAIM));
}

caseBegin("bundle-skips-high-auto-and-defers", "bin/finding-filing-gate");
test("bundle-skips-high-auto-and-defers: a HIGH+MEDIUM bundle with no approval defers even when the auto condition holds", () => {
  highAuto();
  fs.rmSync(APPROVAL, { force: true });
  const r = gate(...keysArgs(KH, KM));
  assert.strictEqual(r.status, 0, "exit 0");
  assert.strictEqual(r.g0, "defer", "bundle without approval defers (PM point 1: no auto pass for a bundle)");
  assert.match(r.reason, /bundle approval incomplete/, "reason names the incomplete bundle approval");
  assert.strictEqual(r.reasons, 1, "exactly one reason line");
  // The reviewer-unavailable HIGH branch is skipped as well: still the bundle defer.
  review("invalid", null, sha(CLAIM));
  assert.match(gate(...keysArgs(KH, KM)).reason, /bundle approval incomplete/, "unjudged HIGH bundle: bundle defer reason");
  // A MEDIUM-only bundle defers too (never the single-key `confirm`).
  claim("MEDIUM", "Slow.");
  review("upheld", "MEDIUM", sha(CLAIM));
  assert.strictEqual(gate(...keysArgs(KM, KX)).g0, "defer", "MEDIUM bundle without approval defers");
});
caseEnd();

caseBegin("bundle-partial-approval-consumes-nothing", "bin/finding-filing-gate");
test("bundle-partial-approval-consumes-nothing: one approved key out of two defers and leaves the file byte-identical", () => {
  highAuto();
  approval([{ type: "askuser-answer", dialog_id: FINAL, keys: [[KH]] }]);
  const before = rawApproval();
  const r = gate(...keysArgs(KH, KM));
  assert.strictEqual(r.g0, "defer", "partial bundle approval defers");
  assert.match(r.reason, /bundle approval incomplete/, "bundle defer reason");
  assert.strictEqual(rawApproval(), before,"the approval file is byte-identical: the approved key is not spent");
});
caseEnd();

caseBegin("bundle-full-approval-passes-once", "bin/finding-filing-gate");
test("bundle-full-approval-passes-once: every key approved passes and consumes all of them; a rerun defers", () => {
  highAuto();
  approval([[KH, KM], [KX]].map((keys) => ({ type: "askuser-answer", dialog_id: FINAL, keys: [keys] })));
  const r = gate(...keysArgs(KH, KM));
  assert.strictEqual(r.g0, "pass", "fully approved bundle passes");
  assert.deepStrictEqual(leftKeys(), [KX], "both bundle keys consumed; the unrelated key stays");
  assert.strictEqual(gate(...keysArgs(KH, KM)).g0, "defer", "the same bundle again: approvals spent, defer");
  // A typed /issue-create covers the whole bundle once.
  claim("MEDIUM", "Slow.");
  review("upheld", "MEDIUM", sha(CLAIM));
  approval([{ type: "typed-command" }]);
  assert.strictEqual(gate(...keysArgs(KH, KM, KX)).g0, "pass", "typed-command approves a bundle of 3");
  assert.deepStrictEqual(leftKeys(), [], "typed-command record consumed");
});
caseEnd();

caseBegin("single-key-unchanged", "bin/finding-filing-gate");
test("single-key-unchanged: one --finding-key keeps the #2019 results", () => {
  highAuto();
  approval([{ type: "typed-command" }]);
  assert.strictEqual(gate(...keysArgs(KH)).g0, "pass", "HIGH auto condition passes for one key");
  assert.deepStrictEqual(leftKeys(), [], "the auto pass spends the approval first");
  claim("MEDIUM", "Slow.");
  review("upheld", "MEDIUM", sha(CLAIM));
  fs.rmSync(APPROVAL, { force: true });
  assert.strictEqual(gate(...keysArgs(KM)).g0, "confirm", "MEDIUM, no approval: confirm (not the bundle defer)");
  approval([{ type: "askuser-answer", dialog_id: FINAL, keys: [[KM]] }]);
  assert.strictEqual(gate(...keysArgs(KM)).g0, "pass", "MEDIUM with its approval: pass");
});
caseEnd();

caseBegin("other-flags-still-refuse-repeats", "bin/finding-filing-gate");
test("other-flags-still-refuse-repeats: only --finding-key may repeat", () => {
  highAuto();
  approval([{ type: "typed-command" }]);
  const ROWS = [
    ["--session twice", ["--session", SID, "--session", SID, "--review", REVIEW, "--claim", CLAIM]],
    ["--review twice", ["--session", SID, "--review", REVIEW, "--review", REVIEW, "--claim", CLAIM]],
    ["--claim twice", ["--session", SID, "--review", REVIEW, "--claim", CLAIM, "--claim", CLAIM]],
    ["--finding-key with no value", ["--session", SID, "--review", REVIEW, "--claim", CLAIM, "--finding-key"]],
  ];
  for (const [name, args] of ROWS) {
    const r = g0(args);
    assert.strictEqual(r.g0, "confirm", `${name}: confirm`);
    assert.match(r.reason, /bad arguments/, `${name}: bad arguments`);
  }
  assert.deepStrictEqual(leftKeys(), ["typed-command"], "refused arguments consume nothing");
  fs.rmSync(APPROVAL, { force: true });
});
caseEnd();
