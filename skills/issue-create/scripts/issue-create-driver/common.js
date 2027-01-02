"use strict";
// What the parts of issue-create-driver.js share: the stored request and phase, its files, the dialogs.
// phase: board | setup | body | route | route-dialog | survey | review-pm | review-pick | review-sent | review-reply
//   | review-agent | unreviewed | rewrite | gate-dialog | judge | ask | dispatch | record | done

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../../../bin/lib/skill-driver/frame");
const { toWindowsPath } = require("../../../../hooks/lib/branch-diff");

const { line, run, step, tool, need, oneLine } = F;
const SCRIPTS = "skills/issue-create/scripts";

function load(c, ...phases) {
  const s = c.load();
  need(phases.includes(s.phase), `the run is at "${s.phase}", which takes no --at ${c.opts.at}${c.result ? ` --result ${c.result}` : ""}`);
  return s;
}

const why = (what, r) => oneLine(`${what} exit ${r.code === null ? "none" : r.code}: ${r.err || r.out || "no output"}`);
const keyArgs = (s) => s.keys.flatMap((k) => ["--finding-key", k]);
const planFile = (c, name) => `${c.plansDir}/${c.sid}-${name}`;
// A run without a session leaves CLAUDE_CODE_SESSION_ID as the caller has it.
const isSessionless = (c) => c.sid.startsWith("no-session-");
const sidEnv = (c) => (isSessionless(c) ? {} : { CLAUDE_CODE_SESSION_ID: c.sid });
// recorded(c, by, reasons, rationale) -> whether the answer to the confirm question reached its log.
const recorded = (c, by, reasons, rationale) => c.cli(`${SCRIPTS}/record-confirm-decision.sh`, [c.plansDir, c.sid, by, reasons.join(","), oneLine(rationale)]).code === 0;

// newFiles(c) -> the final artifact and body paths of this finding, never those of an earlier one of the session.
function newFiles(c) {
  for (let n = 1; ; n++) {
    const files = { final: planFile(c, `note-issue-create-final-${n}.json`), body: planFile(c, `note-issue-create-body-${n}.md`) };
    if (!Object.values(files).some((f) => fs.existsSync(f))) return files;
  }
}

// setBody(c, s, text): stores the body and its two fields. missing(s) -> the fields the schema wants and lacks.
function setBody(c, s, text) {
  fs.mkdirSync(c.plansDir, { recursive: true });
  fs.writeFileSync(s.files.body, text);
  const r = c.cli(`${SCRIPTS}/body-fields.sh`, [s.files.body]);
  if (r.code !== 0) F.stop(why("the body schema check", r));
  const [background = "", changes = ""] = r.out.split(/\r?\n/);
  Object.assign(s, { background: background.trim(), changes: changes.trim() });
}
const missing = (s) => ["Background", "Changes"].filter((f) => s[f.toLowerCase()] === "");

// The survey artifact holds full bodies of other issues, so it goes as soon as nothing reads it any more.
function dropSurvey(c, s) {
  const p = s.survey && toWindowsPath(s.survey);
  if (p && path.dirname(path.resolve(p)).toLowerCase() === path.resolve(toWindowsPath(c.plansDir)).toLowerCase()) fs.rmSync(p, { force: true });
}

// storeRows(c, s) -> s with the bulk rows in the one file that the reviewer, the approval and the filing all read.
function storeRows(c, s) {
  if (s.rows === undefined) return s;
  const manifest = planFile(c, `bulk-dispatch-${s.req.parent}.tsv`);
  fs.writeFileSync(manifest, s.rows);
  return { ...s, manifest };
}

const dropRequest = (s) => { for (const f of s.request ? [s.request.material, s.request.reply] : []) fs.rmSync(f, { force: true }); };

// end(c, s, reason, body): nothing more happens to this finding. After a failed filing the rows stay for the user.
function end(c, s, reason, body = []) {
  dropSurvey(c, s);
  dropRequest(s);
  if (s.manifest && s.phase !== "dispatch") fs.rmSync(s.manifest, { force: true });
  c.save({ ...s, phase: "done" });
  return c.answer("stop", body, { reason, hint: F.HALT_HINT });
}

// dialog(c, id, args, next): the question another CLI writes, as the AskUserQuestion payload it prints.
const dialog = (c, id, args, next) => c.answer("ask_user", [
  line("ASK_ID", id), run(tool("bin/filing-approval-dialog", ...args)),
  step(`Pass its output unchanged to AskUserQuestion (metadata.source=${id}).`), next]);

const itemDialog = (c, s, claim, into, next) => dialog(c, "notes-promotion.final-list",
  ["final-list-item", { "--claim": claim, "--into": into }, ...keyArgs(s), "--text-unjudged"], next);

module.exports = {
  SCRIPTS, load, why, keyArgs, planFile, isSessionless, sidEnv, recorded, newFiles, setBody, missing, storeRows, dropSurvey, dropRequest, end, dialog, itemDialog,
};
