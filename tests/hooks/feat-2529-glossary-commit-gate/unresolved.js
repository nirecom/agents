"use strict";
// A current glossary_check record that still holds a DRIFT finding blocks the commit gate with
// glossary-findings-unresolved. Two exits let the step pass (#3314): the text is fixed, or the
// spelling is a row of the approved intent. A grant left in an older state is no exit.

const F = require("../../lib/glossary-check-fixture");
const G = require("./gate");

const ROW = `| ${F.VARIANT} | session | add | The name of a field in the fixture. |\n`;

// A session whose current record at `step` holds the open finding of F.VARIANT.
function openFinding(tag, step, label) {
  const s = F.setupStep(`${tag}-${step}`, step, F.VARIANT, { ownStatus: "complete" });
  if (step === "review_tests") G.recordReviewScope(s.sid, s.repo);
  G.recordOk(label, F.drift(s.sid, step, s.repo), 1);
  const rec = F.recordOf(s.sid, step);
  F.check(`${label}: the current record holds a finding`, !!rec && (rec.findings || []).length > 0, JSON.stringify(rec));
  const reason = G.blocks(`${label}, record current`, G.scan(s.sid, s.repo), step, "glossary-findings-unresolved", true);
  F.check(`${label}: the reason names the unresolved term`, reason.includes(`(${F.TERM})`), reason);
  return Object.assign(s, { rec });
}

function fixTheText(step) {
  const label = `gate ${step} unresolved finding, fix the text`;
  const s = openFinding("gate-unres", step, label);

  const grants = s.rec.findings.map((f) => ({ norm: f.norm, fingerprint: s.rec.fingerprint, reason: "older state" }));
  F.appendRaw(s.sid, [F.annotationEvent(step, "glossary_check", Object.assign({}, s.rec, { grants }))]);
  G.blocks(`${label}, matching grant of an older state`, G.scan(s.sid, s.repo), step, "glossary-findings-unresolved", true);

  F.stageFile(s.repo, F.TARGET[step], F.targetBody(step, F.TERM));
  if (step === "review_tests") G.recordReviewScope(s.sid, s.repo);
  G.recordOk(`${label} re-record`, F.drift(s.sid, step, s.repo), 0);
  G.passes(`${label}, after the re-record`, G.scan(s.sid, s.repo), step);
}

function writeIntoIntent(step) {
  const label = `gate ${step} unresolved finding, write into intent`;
  const s = openFinding("gate-row", step, label);

  F.writePlan(s.sid, "intent", F.planBody("intent", F.TERM) + ROW);
  G.blocks(`${label}, row not approved`, G.scan(s.sid, s.repo), step, "intent-glossary-unapproved", true);

  F.appendRaw(s.sid, [F.approvalEvent(s.sid, "clarify_intent")]);
  G.blocks(`${label}, row approved but not re-recorded`, G.scan(s.sid, s.repo), step, "glossary-check-stale", true);
  G.recordOk(`${label} re-record`, F.drift(s.sid, step, s.repo), 0);
  G.passes(`${label}, after the approval and the re-record`, G.scan(s.sid, s.repo), step);
}

function run() {
  for (const step of F.RS_STEPS) {
    fixTheText(step);
    writeIntoIntent(step);
  }
}

module.exports = { run };
