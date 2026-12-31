"use strict";
// --at body, route and survey of issue-create-driver.js: from a request with a body to the artifact the review reads.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const { toWindowsPath } = require("../../../../hooks/lib/branch-diff");
const { SCRIPTS, REVIEW_NOTE, load, why, keyArgs, planFile, setBody, missing, end, itemDialog } = require("./common");
const { toReview } = require("./review");

const { step, run, line, tool, need, stop, isObject, parseKv, inHint } = F;
const DISPATCH_DIRECTIVE = (root) => `Follow \`${root}/rules/shell-commands.md\` (already loaded); end with \`Command-form deviations\` counting every blocked or rejected command (or \`0\`), unless your reply format is fixed.`;

function askBody(c, s) {
  c.save({ ...s, phase: "body" });
  return c.ask("issue-create.body-missing", {
    question: `The issue body lacks ${missing(s).join(" and ")}. How should it go on?`,
    options: ["fix-now: write the missing field into the body", "template: fill in the Background / Changes template", "bypass: file it as it is (emergency only)"],
  }, [c.then("body", "--result <fix-now|template|bypass>")]);
}

function body(c) {
  const s = load(c, "body");
  if (c.result === "bypass") return toRoute(c, { ...s, bypass: true });
  if (c.input === undefined) {
    return c.answer("judge", [
      step(c.result === "template" ? "Give the user the headings `## Background` and `## Changes`, each with <TBD> below it, and take the filled text."
        : `Write ${missing(s).join(" and ")} into the body.`),
      c.then("body", `--result ${c.result} --input <file with the whole body>`)]);
  }
  setBody(c, s, c.input);
  return missing(s).length > 0 ? askBody(c, s) : toRoute(c, s);
}

// emptyArtifact(c, s, verdict, parent): the survey artifact of a route that runs no survey.
function emptyArtifact(c, s, verdict, parent) {
  const flags = { "--title": s.title, "--background": s.background, "--changes": s.changes, "--parent": parent, "--severity": s.req.severity,
    "--body": s.req.skip_survey ? s.req.body : fs.readFileSync(s.files.body, "utf8"), "--target-repo": s.repo };
  const out = planFile(c, "issue-create-survey.json");
  const r = c.cli(`${SCRIPTS}/make-empty-verdict.sh`, [out, verdict, ...Object.entries(flags).filter(([, v]) => v).flat()]);
  if (r.code !== 0) stop(why("the survey artifact was not written:", r));
  return { ...s, survey: out };
}

function bulk(c, s) {
  const { parent, manifest } = s.req;
  if (!parent || !manifest) stop("skip_survey needs parent and manifest in the request");
  let rows;
  try {
    rows = fs.readFileSync(toWindowsPath(manifest), "utf8");
  } catch (e) {
    stop(`the manifest cannot be read: ${e.message}`);
  }
  if (rows.trim() === "") stop("the manifest is empty");
  return toReview(c, { ...emptyArtifact(c, s, "bulk-sub-of", parent), rows });
}

const notice = (s) => (s.closes.length === 0 ? [] : [line("NOTICE",
  `A goal of this session (${s.closes.map((n) => `#${n}`).join(", ")}) comes back to it as a this-pr entry; anything else is filed now and implemented in a separate session. Tell the user.`)]);

function placement(c, s) {
  const { placement_into: into, placement_parent: parent } = s.req;
  if (s.keys.length === 0) stop("a placement needs finding_keys in the request");
  c.save({ ...s, phase: "route" });
  return c.answer("run", [notice(s), run(tool(`${SCRIPTS}/run-placement.sh`, { "--placement-into": into, "--placement-parent": into ? undefined : parent,
    "--target-repo": s.repo, "--title": s.title, "--background": s.background, "--changes": s.changes, "--out": placementOut(c), "--notes": "auto" }, ...keyArgs(s))),
  c.then("route", "--input <file with its stdout, unchanged>")], { hint: REVIEW_NOTE_AT_ROUTE });
}
const placementOut = (c) => planFile(c, "issue-create-survey.json");
const REVIEW_NOTE_AT_ROUTE = `For the next call: ${REVIEW_NOTE}`;

function worker(c, s) {
  c.save({ ...s, phase: "survey" });
  const root = F.ROOT.replace(/\\/g, "/");
  const prompt = {
    title: s.title, background: s.background, changes: s.changes, body: fs.readFileSync(s.files.body, "utf8"), severity: s.req.severity,
    target_repo: s.repo, session_id: c.sid, artifact_dir: c.plansDir, agents_main_root: root,
    closes_issues: s.closes.length > 0 ? s.closes : undefined, dispatch_directive: DISPATCH_DIRECTIVE(root),
  };
  return c.answer("launch-worker", [notice(s), line("WORKER", "issue-create-survey-worker"), line("WORKER_PROMPT", JSON.stringify(prompt)),
    step("Launch WORKER (Agent tool, subagent_type) with WORKER_PROMPT as its whole prompt."),
    c.then("survey", "--result <its status> [--input <its artifact_path, when complete>]")], { hint: `For the call after it: ${REVIEW_NOTE}` });
}

function toRoute(c, s) {
  if (s.req.skip_survey) return bulk(c, s);
  if (s.req.placement_into || s.req.placement_parent) return placement(c, s);
  return s.foreign ? toReview(c, emptyArtifact(c, s, "none")) : worker(c, s);
}

function route(c) {
  if (c.result === "answered") return placement(c, { ...load(c, "route-dialog"), itemAnswered: true });
  const s = load(c, "route");
  const kv = parseKv(c.input);
  const out = placementOut(c);
  if (kv.ROUTE === "survey") return worker(c, s);
  if (kv.ROUTE === "artifact") return toReview(c, { ...s, survey: out });
  if (kv.ROUTE === "stopped" && kv.DIALOG === "final-list-item" && !s.itemAnswered && s.req.placement_into) {
    c.save({ ...s, phase: "route-dialog" });
    return itemDialog(c, s, out, s.req.placement_into, c.then("route", "--result answered"));
  }
  const reasons = {
    merged: `the finding is recorded as a comment on #${s.req.placement_into}; nothing more to file`,
    failed: `the comment on #${s.req.placement_into} failed; the finding stays in the notes`,
    stopped: "the user has not approved this finding; it stays in the notes",
  };
  return end(c, { ...s, survey: out }, reasons[kv.ROUTE] || "the placement script printed no known ROUTE=; the finding stays in the notes");
}

function survey(c) {
  const s = load(c, "survey");
  if (c.result === "failed") return end(c, s, "the survey failed; report the worker's error");
  if (c.result === "no_candidates") return toReview(c, emptyArtifact(c, s, "none"));
  const file = c.input || planFile(c, "issue-create-survey.json");
  let artifact;
  try {
    artifact = JSON.parse(fs.readFileSync(toWindowsPath(file), "utf8"));
  } catch (e) {
    need(false, `the survey artifact ${inHint(file)} cannot be read: ${e.message}`);
  }
  need(isObject(artifact), "the survey artifact is not a JSON object");
  return toReview(c, { ...s, survey: file.replace(/\\/g, "/") });
}

module.exports = { askBody, toRoute, body, route, survey };
