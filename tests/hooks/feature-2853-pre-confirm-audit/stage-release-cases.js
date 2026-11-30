"use strict";
// #3170 S3 cases of ../feature-2853-pre-confirm-audit.js: once a plan stage's in-flight run is released at
// the run cap (the conventional-audit choice, or `--audit-route pm`), the guidance names the stage form
// `WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: <stage> <reason>` without the released run id, and that stage
// acceptance lets the gate pass with no new run. The caller owns the case markers.
const PR = require("./pm-route-cases");
const D = require("./driver");

const STAGE_FORM = "WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: outline";
const REASON = "the user reviewed the findings at the audit run cap";
const conventional = `echo "<<WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN: outline ${REASON}>>"`;
const stageAccept = `echo "<<WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: outline ${REASON}>>"`;

// cappedSubagent(check, tag) -> sid with TR2 at the cap and the third (subagent-route) run in flight.
function cappedSubagent(check, tag) {
  PR.fx().setOwners({ 3901: null });
  const sid = PR.session([3901]);
  for (let n = 1; n <= 3; n += 1) {
    if (n > 1) D.editPlan(sid, "outline", n);
    PR.gateAt(sid);
  }
  check(`${tag} fixture: TR2 at the cap with a run in flight`, PR.tr2(sid) === 3 && ["pending", "in_progress"].includes(D.audit(sid).audit_phase), D.show(D.audit(sid)));
  return { sid, inFlight: D.audit(sid).audit_run_id || "" };
}

// cappedPm(check, tag) -> sid where the fourth `--audit-route pm` released the third run at the cap.
function cappedPm(check, tag) {
  const F = PR.fx();
  const A = F.pm("pm-a");
  F.setOwners({ 3901: A });
  const sid = PR.session([3901]);
  let g = null;
  for (let n = 1; n <= 3; n += 1) g = PR.gateAt(sid, ["--audit-route", "pm"]);
  const released = PR.runOf(g);
  g = PR.gateAt(sid, ["--audit-route", "pm"]);
  check(`${tag} fixture: the cap released the in-flight run`, PR.tr2(sid) === 3 && !["pending", "in_progress"].includes(D.audit(sid).audit_phase), D.show(D.audit(sid)));
  return { sid, released, g };
}

// conventionalReleaseGuides(check): the conventional-audit choice at the cap guides to the stage form.
function conventionalReleaseGuides(check) {
  const { sid, inFlight } = cappedSubagent(check, "S3-C");
  const out = PR.mark(sid, conventional);
  check("S3-C conventional choice at the cap: the message names the stage form", out.includes(STAGE_FORM), out);
  check("S3-C conventional choice at the cap: the released run id is not shown", inFlight !== "" && !out.includes(inFlight), out);
}

// pmReleaseGuides(check): the gate answer after the `--audit-route pm` release names the stage form only.
function pmReleaseGuides(check) {
  const { released, g } = cappedPm(check, "S3-P");
  check("S3-P pm release at the cap: audit-block", g.action === "audit-block", g.out || g.err);
  check("S3-P pm release at the cap: the hint names the stage form", g.hint.includes(STAGE_FORM), g.hint);
  check("S3-P pm release at the cap: the released run id is not shown", released !== "" && !g.hint.includes(released), g.hint);
}

// stageAcceptancePassesGate(check): after a PM force arm and a cap release, the stage acceptance opens the gate.
function stageAcceptancePassesGate(check) {
  const { sid } = cappedPm(check, "S3-A");
  const before = PR.ledgerLen(sid);
  const out = PR.mark(sid, stageAccept);
  check("S3-A stage acceptance is recorded", /recorded/.test(out) && !/NOT recorded|malformed|refused/i.test(out), out);
  const g = PR.gateAt(sid);
  check("S3-A after the stage acceptance the gate asks", g.action === "ask", g.out || g.err);
  check("S3-A the acceptance arms and counts nothing", PR.ledgerLen(sid) === before && PR.tr2(sid) === 3, D.show(D.audit(sid)));
}

module.exports = { conventionalReleaseGuides, pmReleaseGuides, stageAcceptancePassesGate };
