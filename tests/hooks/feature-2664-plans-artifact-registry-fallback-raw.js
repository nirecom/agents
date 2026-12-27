"use strict";
// Tests: hooks/lib/plans-artifact-registry.js, hooks/lib/plans-artifact-registry.json
// Tags: TL2, feature-2478, plans-dir, registry, review-tests, fallback-raw, continuing-marker, recovery, scope:issue-specific, plans-dir-lint, feature-2434, control-dir, classification, table-driven, pwsh-not-required
// #2664 work unit 5-4 / 5-2a — the review_tests recovery reads two names the registry must know:
// the exit-3 fallback output <sid>-test-review-fallback-raw.md (an artifact kind already in the JSON
// table but with no path builder), and the exit-1/5 evidence test-review-continuing.txt (a new
// review-round-state control file beside test-review-terminal.txt).
// TL3 gap: none — the registry is a pure table; the readers are covered by
// tests/hooks/feature-2664-review-tests-recovery.js and the wrapper by
// tests/skills/feature-2664-review-tests-continuing-marker.sh.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2664r-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const ROOT = path.resolve(__dirname, "..", "..");
const REG = require(path.join(ROOT, "hooks", "lib", "plans-artifact-registry.js"));
const SID = "0f3c2a1b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const PLANS = path.join(TMP, "plans");

caseBegin("fallback-raw-path-builder", "hooks/lib/plans-artifact-registry.js");
test("getPlansArtifactPath builds <plansDir>/<sid>-test-review-fallback-raw.md", () => {
  let got;
  try {
    got = REG.getPlansArtifactPath(SID, "test-review-fallback-raw", { plansDir: PLANS });
  } catch (e) {
    got = `threw: ${e.message}`;
  }
  assert.strictEqual(got, path.join(PLANS, `${SID}-test-review-fallback-raw.md`));
});
test("the built name still parses as the test-review-fallback-raw artifact", () => {
  const p = REG.parsePlansEntry(`${SID}-test-review-fallback-raw.md`);
  assert.deepStrictEqual(p && { sid: p.sid, kind: p.kind, verdict: p.verdict },
    { sid: SID, kind: "test-review-fallback-raw", verdict: "artifact" });
});
test("control: the neighbouring test-review builder is unchanged", () => {
  assert.strictEqual(REG.getPlansArtifactPath(SID, "test-review", { plansDir: PLANS }),
    path.join(PLANS, `${SID}-test-review.md`));
});
caseEnd();

caseBegin("continuing-marker-control-kind", "hooks/lib/plans-artifact-registry.json");
test("test-review-continuing.txt is a review-round-state control file", () => {
  const p = REG.parsePlansEntry(`${SID}-test-review-continuing.txt`);
  assert.deepStrictEqual(p && { sid: p.sid, kind: p.kind, verdict: p.verdict },
    { sid: SID, kind: "review-round-state", verdict: "control" });
});
test("and it is migratable like the terminal marker", () => {
  const re = (REG.MIGRATABLE_KINDS.find((k) => k.kind === "review-round-state") || {}).re;
  assert.ok(re, "review-round-state is a migratable kind");
  assert.ok(re.test("test-review-terminal.txt"), "terminal marker matches (control)");
  assert.ok(re.test("test-review-continuing.txt"), "continuing marker matches");
});
test("every review format gets the continuing name (the regex is format-generic)", () => {
  for (const fmt of REG.FORMAT_TOKENS) {
    assert.strictEqual(REG.classifyPlansEntry(`${SID}-${fmt}-continuing.txt`), "control", fmt);
  }
});
test("control: an unrelated suffix stays out of review-round-state", () => {
  const p = REG.parsePlansEntry(`${SID}-test-review-continuation.txt`);
  assert.ok(!p || p.kind !== "review-round-state", JSON.stringify(p));
});
caseEnd();

// #2478: the loop keeps every format's fallback raw. The plan formats share the plan-fallback-raw
// kind (<stage>-fallback-raw.md); test-review keeps its own kind for the review-tests lookup.
caseBegin("plan-fallback-raw-kind", "hooks/lib/plans-artifact-registry.json");
test("each plan stage's fallback raw is a plan-fallback-raw artifact", () => {
  for (const stage of ["outline", "detail", "security-plan"]) {
    const p = REG.parsePlansEntry(`${SID}-${stage}-fallback-raw.md`);
    assert.deepStrictEqual(p && { sid: p.sid, kind: p.kind, verdict: p.verdict },
      { sid: SID, kind: "plan-fallback-raw", verdict: "artifact" }, stage);
  }
});
test("control: the test-review fallback raw keeps its own kind", () => {
  assert.strictEqual((REG.parsePlansEntry(`${SID}-test-review-fallback-raw.md`) || {}).kind,
    "test-review-fallback-raw");
});
test("the retired pending and discarded hand-off files are no review-rounds kind", () => {
  for (const name of ["detail-plan-review-rounds-fallback-pending.json",
    "test-review-review-rounds-fallback-discarded.json"]) {
    const p = REG.parsePlansEntry(`${SID}-${name}`);
    assert.ok(!p || p.kind !== "review-rounds", `${name}: ${JSON.stringify(p)}`);
  }
});
test("control: the record and its unrecorded side file stay review-rounds", () => {
  for (const name of ["detail-plan-review-rounds.jsonl", "security-plan-review-rounds-unrecorded.jsonl"]) {
    assert.strictEqual((REG.parsePlansEntry(`${SID}-${name}`) || {}).kind, "review-rounds", name);
  }
});
caseEnd();

// #1301: review-code-security RCS-2 saves the security-scanner reply as <sid>-security-code-fallback-raw.md.
caseBegin("security-code-fallback-raw-kind", "hooks/lib/plans-artifact-registry.json");
test("security-code-fallback-raw.md is its own artifact kind", () => {
  const p = REG.parsePlansEntry(`${SID}-security-code-fallback-raw.md`);
  assert.deepStrictEqual(p && { sid: p.sid, kind: p.kind, verdict: p.verdict },
    { sid: SID, kind: "security-code-fallback-raw", verdict: "artifact" });
});
test("it is not ambiguous: classifyPlansEntry gives artifact (an ambiguous match reads unknown)", () => {
  assert.strictEqual(REG.classifyPlansEntry(`${SID}-security-code-fallback-raw.md`), "artifact");
});
test("control: security-plan-fallback-raw.md stays plan-fallback-raw", () => {
  assert.strictEqual((REG.parsePlansEntry(`${SID}-security-plan-fallback-raw.md`) || {}).kind,
    "plan-fallback-raw");
});
test("control: a near-miss name is not the security-code raw", () => {
  const p = REG.parsePlansEntry(`${SID}-security-code-fallback-raw.txt`);
  assert.ok(!p || p.kind !== "security-code-fallback-raw", JSON.stringify(p));
});
caseEnd();

// #3118: pm keeps the session's destination in <sid>.control/pm-destination.json.
caseBegin("pm-destination-control-kind", "hooks/lib/plans-artifact-registry.json");
test("pm-destination.json is its own control kind", () => {
  const p = REG.parsePlansEntry(`${SID}-pm-destination.json`);
  assert.deepStrictEqual(p && { sid: p.sid, kind: p.kind, verdict: p.verdict },
    { sid: SID, kind: "pm-destination", verdict: "control" });
  assert.strictEqual(REG.classifyPlansEntry(`${SID}-pm-destination.json`), "control");
});
test("control: near-miss names are not the pm destination", () => {
  for (const name of ["pm-destination.txt", "pm-destination.json.tmp", "pm-destinationXjson"]) {
    const p = REG.parsePlansEntry(`${SID}-${name}`);
    assert.ok(!p || p.kind !== "pm-destination", `${name}: ${JSON.stringify(p)}`);
  }
});
caseEnd();

// ── #2434 classification ─────────────────────────────────────────────────────
// The inventory table, sid shapes, unregistered / no-sid, ambiguity and the kind sets. The lint,
// retention and commit-gate consumers are in tests/bin/feature-2434-plans-dir-lint.sh.
const PLANS_DIR = process.env.WORKFLOW_PLANS_DIR;
const STATE_DIR = process.env.WORKFLOW_STATE_DIR;

// The four sid shapes the workflow produces (C1): a UUID, the dated wsid that
// resolve-workflow-session-id.js returns, a derived bundle id, and a test sid.
const SID_UUID = "0199a2f1-cafe-4b0d-9c11-deadbeef0001";
const SID_DATE = "20260601-120000";
const SID_DERIVED = `${SID_UUID}-b1`;
const SID_TEST = "20260509-bundle-a";

const classify = (name, sid) =>
  REG.classifyPlansEntry(name, { plansDir: PLANS_DIR, workflowDir: STATE_DIR, ...(sid ? { sid } : {}) });

// parse(name) — "<verdict>:<kind>:<sid>", "ambiguous" or "null".
function parse(name) {
  const r = REG.parsePlansEntry(name);
  if (r === null) return "null";
  return r.verdict === "ambiguous" ? "ambiguous" : `${r.verdict}:${r.kind}:${r.sid}`;
}

caseBegin("inventory-table-verdicts", "hooks/lib/plans-artifact-registry.js");
// Every inventory row, under a UUID sid. The verdict is the whole contract:
// control rows move, artifact rows stay, and nothing in the table is ambiguous.
const inventory = {
  control: [
    // review loop state
    "detail-plan-round-number.txt",
    "outline-plan-last-round.txt",
    "test-review-terminal.txt",
    "test-review-continuing.txt",
    "security-code-unresolved-concerns.json",
    "review-security-shared-concern-ledger.txt",
    "security-plan-concern-ledger-cycle3.txt",
    "detail-plan-concern-ledger-cap-snapshot.txt",
    "outline-plan-concern-carrier.md",
    "security-code-round-2-delta-codex.txt",
    // sole-writer CLIs
    "security-code-exit6-accepted.txt",
    "review-plan-security-exit6-accepted.txt",
    "review-tests-exit6-accepted.txt",
    "outline-risk-signal.txt",
    "detail-risk-signal.txt",
    "worker-commit-push.json",
    "worker-x-1.json",
    "worker-commit-push.dispatched",
    // context, signals, close family, supervisor, init, clarify
    "codex-context.md",
    "codex-context.detail-plan.built",
    "plan.jsonl",
    "changed-files.txt",
    "complexity-signals.txt",
    "detail-signals.txt",
    "write-tests-signals.txt",
    "write-code-signals.txt",
    "finalize-state-1.json",
    "finalize-binding-1.json",
    "issue-close-outcome.json",
    "session-close-gate.json",
    "final-report-env.json",
    "supervisor-state.json",
    "wi-checkpoint.json",
    "risk-signal.json",
    "wt-cleanup-active",
    "workflow-init-aborted-pathA-multiN-label-failure.md",
    "companion-precheck.json",
    "pm-destination.json",
    "intent-scan-block.txt",
    "guard-attempt.tmp",
  ],
  // stay in PLANS_DIR
  artifact: [
    "intent.md",
    "outline.md",
    "detail.md",
    "context.md",
    "survey-code.md",
    "survey-history.md",
    "issue-prefill.md",
    "test-review.md",
    "test-review-fallback-raw.md",
    "outline-fallback-raw.md",
    "detail-fallback-raw.md",
    "security-plan-fallback-raw.md",
    "concerns-log.md",
    "codex-round-2-raw.md",
    "complexity-judge-raw.txt",
    "detail-judge-raw.txt",
    "write-tests-judge-raw.txt",
    "write-code-judge-raw.txt",
    "write-code-files.txt",
    "worker-commit-push.draft.json",
    "worker-x-1.draft.json",
    "issue-create-dispatch.txt",
    "issue-create-survey.json",
    "issue-create-confirm.log",
    "sweep-issues-batch-1.json",
    "sweep-issues-result-12.json",
    "refactor-prompts-scan.json",
    "note-topic.md",
    "note-topic.json",
    "user-requested-topic.md",
    "sweep-plans-approved-sessions.txt",
    "jev-0123456789abcdef-answer.txt",
  ],
};
for (const [want, names] of Object.entries(inventory)) {
  for (const name of names) {
    test(`inventory: ${name} is ${want}`, () => assert.strictEqual(classify(`${SID_UUID}-${name}`), want));
  }
}
caseEnd();

caseBegin("sid-shapes-parse-alike", "hooks/lib/plans-artifact-registry.js");
// The kind is parsed from the remainder, never carved from the sid's shape, so
// a sid holding dashes of its own must still come back whole.
const assertParsesTo = (name, sid) => {
  const r = REG.parsePlansEntry(name);
  assert.strictEqual(r && r.sid, sid);
  assert.ok(r.kind, "kind is set");
};
for (const sid of [SID_UUID, SID_DATE, SID_DERIVED, SID_TEST]) {
  test(`sid shape ${sid}: the round-number control file parses to its sid`, () =>
    assertParsesTo(`${sid}-detail-plan-round-number.txt`, sid));
  test(`sid shape ${sid}: the detail artifact parses to its sid`, () => assertParsesTo(`${sid}-detail.md`, sid));
  test(`sid shape ${sid}: round-number classifies as control`, () =>
    assert.strictEqual(classify(`${sid}-detail-plan-round-number.txt`), "control"));
  test(`sid shape ${sid}: detail.md classifies as artifact`, () =>
    assert.strictEqual(classify(`${sid}-detail.md`), "artifact"));
}
// The derived sid's files are its own: '<uuid>' cut leaves 'b1-...', which is
// no kind, so the only candidate is the full '<uuid>-b1'.
test("a derived sid's control file is not mistaken for its parent's", () =>
  assertParsesTo(`${SID_DERIVED}-test-review-round-number.txt`, SID_DERIVED));
caseEnd();

caseBegin("unregistered-and-no-sid", "hooks/lib/plans-artifact-registry.js");
// A name matching no kind is a session's file when a session provably exists
// under that prefix (its context / intent in PLANS, or its state json in WF).
fs.writeFileSync(path.join(PLANS_DIR, `${SID_UUID}-context.md`), "");
fs.writeFileSync(path.join(STATE_DIR, `${SID_DATE}.json`), "");
const evidenceCases = [
  ["an unknown name under a sid with a context.md is unregistered", `${SID_UUID}-foo.md`, "unregistered"],
  // #2558: worker logs left PLANS_DIR, so the session-close log is no longer a kind.
  ["a sid-prefixed session-close worker log is unregistered (#2558)",
    `${SID_UUID}-session-close-worker.log`, "unregistered"],
  ["a sid-prefixed stamped finalize worker log is unregistered (#2558)",
    `${SID_UUID}-finalize-worker-2026-09-28T01-02-03-456Z.log`, "unregistered"],
  // #2708: the sweep-issues kind is the numbered batch / result pair; the old TSV pair is retired.
  ...["sweep-issues-survivors.tsv", "sweep-issues-decisions.tsv", "sweep-issues-batch-x.json"].map((name) =>
    [`a sid-prefixed ${name} is unregistered (#2708)`, `${SID_UUID}-${name}`, "unregistered"]),
  ["an unknown name under a sid with a workflow state json is unregistered",
    `${SID_DATE}-scratch.txt`, "unregistered"],
  ["a worker stamp log with no session behind any prefix is no-sid",
    "2026-09-28T01-02-03-456Z-commit-push.log", "no-sid"],
  // The fast path: the guard's current sid needs no stat at all.
  ["an unknown name under the caller's own sid is unregistered without evidence",
    "20991231-235959-anything.bin", "unregistered", "20991231-235959"],
  ["the same name with no ctx sid and no evidence is no-sid", "20991231-235959-anything.bin", "no-sid"],
];
for (const [label, name, want, ownSid] of evidenceCases) {
  test(label, () => assert.strictEqual(classify(name, ownSid), want));
}
caseEnd();

caseBegin("ambiguous-kind-table", "hooks/lib/plans-artifact-registry.js");
// With a test-only table in which 'x-y.txt' and 'y.txt' are both kinds,
// 'a-x-y.txt' splits two ways — ambiguous is reported, never a silent pick.
const injected = { controlKinds: [/^x-y\.txt$/, /^y\.txt$/], artifactKinds: [] };
test("a name that parses under two sid prefixes is ambiguous", () =>
  assert.strictEqual(REG.parsePlansEntry("a-x-y.txt", injected).verdict, "ambiguous"));
test("and a name with a single parse is not", () =>
  assert.strictEqual(REG.parsePlansEntry("a-q-y.txt", injected).verdict, "control"));
caseEnd();

caseBegin("session-progress-name-boundaries", "hooks/lib/plans-artifact-registry.js");
// #2594: the progress artifact is <sid>-session-progress.md. Its old name <sid>-progress.md
// collided with user-requested topics ending in "progress" (ambiguous under two sid splits).
const PG_SID = "9d66b47d-8d7d-4798-a4ce-83a78b939281";
for (const [name, want] of [
  [`${PG_SID}-session-progress.md`, `artifact:progress:${PG_SID}`],
  [`${PG_SID}-user-requested-project-progress.md`, `artifact:user-requested:${PG_SID}`],
  // the old name matches no kind at any split once the regex is session-progress\.md
  [`${PG_SID}-progress.md`, "null"],
  // Documented residual (tracked separately: sid-boundary guessing): a user-requested topic
  // ending in "session" also reads as progress at a longer sid; a parser change must surface here.
  [`${PG_SID}-user-requested-x-session-progress.md`, "ambiguous"],
]) {
  test(`session-progress: ${name} parses as ${want}`, () => assert.strictEqual(parse(name), want));
}
caseEnd();

caseBegin("format-tokens-and-kind-sets", "hooks/lib/plans-artifact-registry.js");
const migratable = (name) => REG.MIGRATABLE_KINDS.some((k) => k.re.test(name));
test("FORMAT_TOKENS lists exactly the six review formats", () =>
  assert.deepStrictEqual([...REG.FORMAT_TOKENS].sort(),
    ["detail-plan", "outline-plan", "review-security-shared", "security-code", "security-plan", "test-review"]));
test("no format token is a dash-suffix of another", () => {
  const tokens = REG.FORMAT_TOKENS;
  assert.ok(tokens.length > 0, "tokens exist");
  assert.deepStrictEqual(tokens.filter((a) => tokens.some((b) => a !== b && a.endsWith(`-${b}`))), []);
});
test("MIGRATABLE_KINDS is a subset of CONTROL_KINDS", () => {
  const control = new Set(REG.CONTROL_KINDS.map((k) => String(k.re)));
  assert.ok(REG.MIGRATABLE_KINDS.length > 0, "migratable kinds exist");
  assert.deepStrictEqual(REG.MIGRATABLE_KINDS.filter((k) => !control.has(String(k.re))), []);
});
test("a switched control kind is migratable", () =>
  assert.strictEqual(migratable("detail-plan-terminal.txt"), true));
test("the short-lived guard-attempt marker is not migratable", () =>
  assert.strictEqual(migratable("guard-attempt.tmp"), false));
test("legacyBasename is the pre-#2434 <sid>-<name> spelling", () =>
  assert.strictEqual(REG.legacyBasename(SID_UUID, "detail-plan-terminal.txt"), `${SID_UUID}-detail-plan-terminal.txt`));
test("getPlansArtifactPath throws on an unregistered kind", () =>
  assert.throws(() => REG.getPlansArtifactPath("s1", "no-such-kind", {}), /unregistered artifact kind: no-such-kind/));
test("SOURCE_LINT_EXCEPTIONS is an array", () => assert.ok(Array.isArray(REG.SOURCE_LINT_EXCEPTIONS)));
// #2478: the loop records the fallback round itself, so the `review-rounds` kind drops the pending and
// discarded hand-off files; the plan-stage fallback raw is the plan-fallback-raw artifact kind.
// #1993 S12: <fmt>-codex-context.md is the codex-context kind under the session's own sid, not <sid>-<fmt>.
for (const [name, kind] of [
  ["detail-plan-review-rounds.jsonl", "control:review-rounds"],
  ["security-plan-review-rounds-unrecorded.jsonl", "control:review-rounds"],
  ["detail-plan-review-rounds-fallback-pending.json", null],
  ["test-review-review-rounds-fallback-discarded.json", null],
  ["outline-fallback-raw.md", "artifact:plan-fallback-raw"],
  ["detail-fallback-raw.md", "artifact:plan-fallback-raw"],
  ["security-plan-fallback-raw.md", "artifact:plan-fallback-raw"],
  ["test-review-fallback-raw.md", "artifact:test-review-fallback-raw"],
  ["security-code-fallback-raw.md", "artifact:security-code-fallback-raw"],
  ["codex-context.md", "control:codex-context"],
  ["test-review-codex-context.md", "control:codex-context"],
  ["security-code-codex-context.md", "control:codex-context"],
]) {
  const want = kind === null ? "null" : `${kind}:${PG_SID}`;
  test(`kind set: ${name} parses as ${want}`, () => assert.strictEqual(parse(`${PG_SID}-${name}`), want));
}
caseEnd();

caseBegin("sid-grammar-single-source", "hooks/lib/plans-artifact-registry.js");
// C1: the sid grammar lives in state-io/core.js only. The registry imports it
// and holds no sid regex of its own.
const source = fs.readFileSync(path.join(ROOT, "hooks", "lib", "plans-artifact-registry.js"), "utf8");
test("the registry names SESSION_ID_VALID_RE", () => assert.ok(source.includes("SESSION_ID_VALID_RE")));
test("and requires it from state-io/core", () => assert.match(source, /require\([^)\n]*state-io\/core/));
test("and does not redefine the sid character class", () => assert.ok(!source.includes("[A-Za-z0-9_-]+$")));
caseEnd();
