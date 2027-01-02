"use strict";
// --at review and gate of issue-create-driver.js: what follows a review, the confirm gate and the question it may need.
// The dispatcher files an issue without a completed review (G4) only by the user's approval, so that case asks for it.

const F = require("../../../../bin/lib/skill-driver/frame");
const { readFinal } = require("../../../../bin/lib/filing-claim");
const { SCRIPTS, load, why, keyArgs, sidEnv, setBody, missing, storeRows, dropSurvey, end, dialog, itemDialog } = require("./common");
const { toFiling } = require("./filing");
const { toUnreviewed } = require("./unreviewed");

const { step, run, line, quoted, tool, isObject } = F;
const FIX = "fix-in-session";

const reviewOf = (final) => (final && isObject(final.review) ? final.review : {});
const isReviewed = (final) => ["upheld", "disputed"].includes(reviewOf(final).status);
const isWorkflowOff = (c) => c.cli("bin/github-issues/issue-create-claim", ["workflow-off"], { env: sidEnv(c) }).code === 0;
// An objection to a bulk filing disputes it without naming a verdict to file instead.
function hasReviewerSide(s) {
  const { status, objection } = reviewOf(readFinal(s.files.final));
  return status === "disputed" && !objection;
}

// afterReview(c, s): the final artifact is written. The gate is not asked about a missing review: it would spend the normal approval.
function afterReview(c, s) {
  const final = readFinal(s.files.final);
  const review = reviewOf(final);
  if (final && [final.verdict, review.verdict].includes(FIX)) return fixInSession(c, s);
  if (final && !isReviewed(final) && !isWorkflowOff(c)) return toUnreviewed(c, s);
  if (typeof review.reason === "string" && review.reason.startsWith("changes-unmet:")) return askRewrite(c, s, quoted(review.reason, "UNMET"));
  return toGate(c, s);
}

function fixInSession(c, s) {
  dropSurvey(c, s);
  c.save({ ...s, phase: "done" });
  return c.answer("run", [
    run(tool(`${SCRIPTS}/run-fix-in-session.sh`, s.files.final, "auto", { "--closes": s.closes.join(","), "--title": s.title, "--severity": s.req.severity }, ...keyArgs(s))),
    step("Relay its output lines unchanged. The skill ends here: file nothing and ask nothing.")]);
}

function askRewrite(c, s, body) {
  c.save({ ...s, phase: "rewrite" });
  const what = s.rows ? "manifest rows" : "body";
  return c.answer("judge", [body,
    step(`Drop the items listed above from the Changes of the ${what}; keep one only when the user says so, with the user's statement quoted.`),
    c.then("review", `--result revised --input <file with the whole ${what}>`)]);
}

function review(c) {
  const s = load(c, "rewrite");
  if (s.rows) return toGate(c, storeRows(c, { ...s, rows: c.input }));
  setBody(c, s, c.input);
  return missing(s).length > 0 && !s.bypass ? askRewrite(c, s, quoted(`the rewritten body lacks ${missing(s).join(" and ")}`, "UNMET")) : toGate(c, s);
}

function runGate(c, s) {
  const r = c.cli(`${SCRIPTS}/eval-confirm-gate.sh`, [s.files.final, ...keyArgs(s)], { env: sidEnv(c) });
  const has = (text) => r.out.split(/\r?\n/).includes(text);
  const [, reasons] = /^reasons:[ \t]*(.*)$/m.exec(r.out) || [];
  if (r.code !== 0 || reasons === undefined || has("confirm: yes") === has("confirm: no")) return { failed: why("the confirm gate gave no verdict:", r) };
  return { ask: has("confirm: yes"), reasons: reasons.split(/[,\s]+/).filter(Boolean), unjudged: has("text: unjudged"), item: has("dialog: final-list-item"), defer: has("defer: yes") };
}

function toGate(c, given) {
  const g = runGate(c, given);
  if (g.failed) return end(c, given, g.failed);
  const s = { ...given, reasons: g.reasons, unjudged: g.unjudged };
  if (g.item && !s.itemAsked) {
    c.save({ ...s, phase: "gate-dialog" });
    return itemDialog(c, s, s.survey, undefined, c.then("gate", "--result answered"));
  }
  if (g.item || g.defer) return end(c, s, "this finding has no approval yet; leave it in the notes, unfiled");
  const has = (id) => s.reasons.includes(id);
  if (s.g0Approved && (has("G0") || has("G3"))) return end(c, s, `the gate still reports ${s.reasons.join(",")} after the user's approval; nothing is filed`);
  if (s.g3Approved && has("G3")) return end(c, s, "the review result is unreadable a second time; nothing is filed");
  if (has("G4") && !has("G3") && !isWorkflowOff(c)) return toUnreviewed(c, s);
  if (s.g0Approved || !g.ask) return toFiling(c, s);
  if (reviewOf(readFinal(s.files.final)).status === "disputed" || has("G0") || has("G3") || s.reasons.length === 0) return confirm(c, s);
  return s.g3Approved ? toFiling(c, s) : judge(c, s);
}

const gate = (c) => toGate(c, { ...load(c, "gate-dialog"), itemAsked: true });

function judge(c, s) {
  c.save({ ...s, phase: "judge" });
  const final = readFinal(s.files.final) || {};
  const list = (v) => (Array.isArray(v) && v.length > 0 ? v.join(",") : "none");
  return c.answer("judge", [line("REASONS", s.reasons.join(",")), line("VERDICT", final.verdict), line("TARGET", final.target || "none"),
    line("CHILDREN", list(final.children)), line("RELATED", list(final.related)), quoted(final.reason, "WHY"), quoted(reviewOf(final).reason, "REVIEW"),
    step("Check the fired conditions (REASONS) against the verdict and the placement yourself; when you agree, tell the main conversation why in 1-2 sentences."),
    c.then("decide", "--result agree --input <file with that rationale>", "Agree"),
    c.then("decide", "--result disagree", "Disagree or unsure")]);
}

function confirm(c, s) {
  c.save({ ...s, phase: "ask" });
  return dialog(c, "issue-create.confirm-gate", ["confirm-gate", { "--final": s.files.final, "--claim": s.survey, "--reasons": s.reasons.join(","),
    "--text-unjudged": s.unjudged }, ...keyArgs(s)],
  c.then("decide", `--result <approved to file${hasReviewerSide(s) ? " (reviewer when the user took the reviewer's verdict)" : ""}|declined>`));
}

module.exports = { afterReview, isReviewed, hasReviewerSide, toGate, confirm, review, gate };
