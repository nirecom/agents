"use strict";
// Tests: hooks/workflow-state/glossary-check/scope/sources.js, hooks/workflow-state/glossary-check/record.js, hooks/workflow-state/glossary-check/intent-approval.js
// Tags: TL2, hooks, workflow-state, glossary, glossary-check, intent-approval, scope:issue-specific
// #3314 S2: a step after clarify_intent reads the intent `## Glossary` rows only from an approved
// intent. An unapproved row resolves no finding; the code intent-glossary-unapproved, with the way to
// re-approve, reaches the drift check and the completion refusal.
// Regression cases (pass before the change): "sessions without intent rows ...", "an edit only
// inside ## Issues ...", "clarify_intent reads its own unapproved rows".
// # TL3 gap: a real Claude session following the refusal text by itself is not checked.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { noNewFailures } = require("../lib/case-verdict");

const restoreIsolation = isolate();
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "g3314-transcripts-"));
delete process.env.CLAUDE_PROJECT_DIR;
process.chdir(os.tmpdir());

const F = require("../lib/glossary-check-fixture");
const { evaluateGlossaryCheck, glossaryRefusalOfComplete } =
  require(path.join(F.ROOT, "hooks/workflow-state/glossary-check/record.js"));
after(() => {
  restoreIsolation();
  F.finish();
});

const CODE = "intent-glossary-unapproved";
const LATER_STEPS = F.GLOSSARY_STEPS.filter((s) => s !== "clarify_intent");
// A row whose exact spelling is the variant resolves the finding once the row counts.
const ROW = `| ${F.VARIANT} | session | add | The name of a field in the fixture. |\n`;
const INTENT = F.planBody("intent", F.TERM);
const NO_SECTION = INTENT.slice(0, INTENT.indexOf("## Glossary"));
const EMPTY_SECTION = `${NO_SECTION}## Glossary\n\n| Term | Category | Operation | Definition |\n|---|---|---|---|\n`;

const approveIntent = (sid) => F.appendRaw(sid, [F.approvalEvent(sid, "clarify_intent")]);
const evaluate = (s, step) => evaluateGlossaryCheck(s.sid, step, F.readState(s.sid), { repoDir: s.repo });
const show = (r) => `exit=${r.code} ${r.out}${r.err}`;
const openCount = (sid, step) => (((F.recordOf(sid, step) || {}).findings) || []).length;

// Drops every approval of the intent from the raw state: a session that never took CONFIRM_INTENT.
function unapproveIntent(sid) {
  const file = F.statePath(sid);
  const st = JSON.parse(fs.readFileSync(file, "utf8"));
  st.events = st.events.filter((e) => !(e.kind === "plan_approval" && e.step === "clarify_intent"));
  st.events.forEach((e, i) => { e.seq = i + 1; });
  fs.writeFileSync(file, JSON.stringify(st, null, 2));
}

function judged(name, fn) {
  return () => noNewFailures(F.failureCount, () => {
    try {
      fn();
    } catch (e) {
      F.check(`${name} ran to the end`, false, (e && e.stack) || e);
    }
  });
}

// The guidance names the re-approval, then the re-run, and never blames the fingerprint.
function checkGuidance(label, text) {
  F.check(`${label}: names ${CODE}`, text.includes(CODE), text);
  F.check(`${label}: the way out is the gate, CONFIRM_INTENT and the re-run`,
    text.includes("--gate") && text.includes("GATE_ACTION") && text.includes("CONFIRM_INTENT") &&
    text.includes("check-glossary-drift"), text);
  F.check(`${label}: does not blame the fingerprint`, !text.includes("glossary-fingerprint-unavailable"), text);
}

caseBegin("a row added after the approval resolves nothing until the intent is re-approved", "hooks/workflow-state/glossary-check/scope/sources.js");
test("a row added after the approval resolves nothing until the intent is re-approved", judged("added row", () => {
  for (const step of LATER_STEPS) {
    const s = F.setupStep(`row-${step}`, step, F.VARIANT);
    const first = F.drift(s.sid, step, s.repo);
    F.check(`${step}: the variant is an open finding`, first.code === 1 && openCount(s.sid, step) > 0, show(first));

    F.writePlan(s.sid, "intent", INTENT + ROW);
    const early = F.drift(s.sid, step, s.repo);
    F.check(`${step}: the drift check still stops with the unapproved row`, early.code === 1 || early.code === 2, show(early));
    checkGuidance(`${step} drift check`, early.out + early.err);
    F.check(`${step}: the unapproved row leaves no resolved record`, openCount(s.sid, step) > 0,
      JSON.stringify(F.recordOf(s.sid, step)));
    const v = evaluate(s, step);
    F.check(`${step}: the evaluation returns ${CODE} itself`, !!v && v.ok === false && v.code === CODE, JSON.stringify(v));

    approveIntent(s.sid);
    const again = F.drift(s.sid, step, s.repo);
    F.check(`${step}: re-approval and a re-run resolve the finding`, again.code === 0 && openCount(s.sid, step) === 0, show(again));
    const ok = evaluate(s, step);
    F.check(`${step}: the re-run record passes`, !!ok && ok.ok === true, JSON.stringify(ok));
  }
}));
caseEnd();

caseBegin("rows of an intent that was never approved are refused", "hooks/workflow-state/glossary-check/scope/sources.js");
test("rows of an intent that was never approved are refused", judged("never approved", () => {
  for (const step of ["outline", "review_docs"]) {
    const s = F.setupStep(`never-${step}`, step, F.TERM);
    unapproveIntent(s.sid);
    const r = F.drift(s.sid, step, s.repo);
    F.check(`${step}: the drift check stops`, r.code === 1 || r.code === 2, show(r));
    checkGuidance(`${step} drift check, never approved`, r.out + r.err);
  }
}));
caseEnd();

caseBegin("the completion refusal gives the re-approval guidance", "hooks/workflow-state/glossary-check/record.js");
test("the completion refusal gives the re-approval guidance", judged("completion refusal", () => {
  for (const step of ["outline", "detail", "review_docs"]) {
    const s = F.setupStep(`done-${step}`, step, F.TERM);
    const r = F.drift(s.sid, step, s.repo);
    F.check(`${step}: a clean record is written`, r.code === 0, show(r));
    F.writePlan(s.sid, "intent", INTENT + ROW);

    const v = evaluate(s, step);
    const recovery = String((v && v.detail && v.detail.recovery) || "");
    F.check(`${step}: the evaluation returns ${CODE}`, !!v && v.ok === false && v.code === CODE, JSON.stringify(v));
    F.check(`${step}: the recovery carries no single quote`, recovery !== "" && !recovery.includes("'"), recovery);
    const res = F.completeInProcess(s.sid, step, s.repo);
    F.check(`${step}: completion is refused with ${CODE}`, F.refusedWith(res, CODE), JSON.stringify(res));
    checkGuidance(`${step} completion`, String(res.message || ""));
    F.check(`${step}: ${step} is not complete`, F.statusOf(s.sid, step) !== "complete", F.statusOf(s.sid, step));

    approveIntent(s.sid);
    F.drift(s.sid, step, s.repo);
    const done = F.completeInProcess(s.sid, step, s.repo);
    F.check(`${step}: completes after the re-approval and a re-run`, done.ok === true, JSON.stringify(done));
  }
}));
caseEnd();

caseBegin("an already-complete plan step names the unapproved intent", "hooks/workflow-state/glossary-check/record.js");
test("an already-complete plan step names the unapproved intent", judged("already complete", () => {
  for (const step of ["outline", "detail"]) {
    const s = F.setupStep(`past-${step}`, step, F.TERM, { ownStatus: "complete" });
    F.drift(s.sid, step, s.repo);
    F.writePlan(s.sid, "intent", INTENT + ROW);
    const code = glossaryRefusalOfComplete(s.sid, step, F.readState(s.sid), { repoDir: s.repo });
    F.check(`${step}: glossaryRefusalOfComplete is ${CODE}`, code === CODE, String(code));
  }
}));
caseEnd();

caseBegin("sessions without intent rows are judged as before", "hooks/workflow-state/glossary-check/scope/sources.js");
test("sessions without intent rows are judged as before", judged("no rows", () => {
  const shapes = { "no intent.md": null, "no Glossary section": NO_SECTION, "an empty Glossary table": EMPTY_SECTION };
  for (const [label, body] of Object.entries(shapes)) {
    for (const step of ["outline", "review_docs"]) {
      for (const [word, want] of [[F.TERM, 0], [F.VARIANT, 1]]) {
        const s = F.setupStep(`norows-${step}`, step, word);
        unapproveIntent(s.sid);
        if (body === null) fs.unlinkSync(F.planPath(s.sid, "intent"));
        else F.writePlan(s.sid, "intent", body);
        const r = F.drift(s.sid, step, s.repo);
        F.check(`${step}, ${label}, "${word}": the drift check exits ${want}`,
          r.code === want && (want === 0 || r.out.includes(F.VARIANT)), show(r));
        const v = evaluate(s, step);
        F.check(`${step}, ${label}, "${word}": the evaluation is unchanged`,
          !!v && (want === 0 ? v.ok === true : v.code === "glossary-findings-unresolved"), JSON.stringify(v));
      }
    }
  }
}));
caseEnd();

caseBegin("an edit only inside ## Issues keeps the approved rows readable", "hooks/workflow-state/glossary-check/scope/sources.js");
test("an edit only inside ## Issues keeps the approved rows readable", judged("issues edit", () => {
  const s = F.setupStep("issues", "review_docs", F.TERM);
  F.writePlan(s.sid, "intent", INTENT.replace("- #1 fixture\n", "- #1 fixture\n- #2 backfilled title\n"));
  const r = F.drift(s.sid, "review_docs", s.repo);
  F.check("review_docs: an ## Issues edit needs no re-approval", r.code === 0, show(r));
}));
caseEnd();

caseBegin("clarify_intent reads its own unapproved rows", "hooks/workflow-state/glossary-check/scope/sources.js");
test("clarify_intent reads its own unapproved rows", judged("clarify_intent", () => {
  const s = F.setupStep("own", "clarify_intent", F.VARIANT);
  unapproveIntent(s.sid);
  const before = F.drift(s.sid, "clarify_intent", s.repo);
  F.check("clarify_intent: the variant is reported without the row", before.code === 1, show(before));
  F.writePlan(s.sid, "intent", F.planBody("intent", F.VARIANT) + ROW);
  const r = F.drift(s.sid, "clarify_intent", s.repo);
  F.check("clarify_intent: the unapproved row counts before the approval", r.code === 0, show(r));
  const v = evaluate(s, "clarify_intent");
  F.check("clarify_intent: the evaluation passes", !!v && v.ok === true, JSON.stringify(v));
}));
caseEnd();
