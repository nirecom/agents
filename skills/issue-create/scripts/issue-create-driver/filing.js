"use strict";
// The filing command issue-create-driver.js prints; it never runs it. The verdict is the reviewer's only when
// the user took that side of a dispute, and only such a reopen carries a note.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const { readFinal } = require("../../../../bin/lib/filing-claim");
const { why, planFile, dropSurvey, end } = require("./common");

const { run, tool, stop } = F;

function noteOf(c, s) {
  const r = c.cli("bin/github-issues/lib/validate-review-verdict.js", ["--format-note", "--from", s.files.final]);
  return r.code === 0 && r.out.trim() ? r.out.trim() : stop(why("the review note was not written:", r));
}

function manifestOf(c, s, parent) {
  const file = planFile(c, `bulk-dispatch-${parent}.tsv`);
  fs.writeFileSync(file, s.rows);
  return file;
}

const FLAGS = {
  none: () => ({}),
  reopen: (c, s, v) => ({ "--target": v.target, "--merged-finding-file": s.files.body, "--note": s.side === "reviewer" ? noteOf(c, s) : undefined }),
  "sub-of": (_c, _s, v) => ({ "--parent": v.target }),
  "bulk-sub-of": (c, s, v) => ({ "--parent": v.target, "--manifest": manifestOf(c, s, v.target) }),
  "make-parent": (_c, _s, v) => ({ "--children": (v.children || []).join(",") }),
  sibling: (_c, _s, v) => ({ "--related": (v.related || []).join(",") }),
};

function toFiling(c, s) {
  const final = readFinal(s.files.final);
  const v = (s.side === "reviewer" ? final && final.review : final) || {};
  const isBulk = v.verdict === "bulk-sub-of";
  if (!Object.prototype.hasOwnProperty.call(FLAGS, v.verdict) || isBulk !== (s.rows !== undefined)) {
    return end(c, s, `the final artifact holds no verdict this request can be filed by: ${F.oneLine(v.verdict) || "none"}`);
  }
  const flags = FLAGS[v.verdict](c, s, v);
  const { req } = s;
  const cmd = tool("bin/github-issues/issue-create-dispatch.sh", { "--verdict": v.verdict, "--final-artifact": s.files.final }, flags, "--",
    isBulk ? {} : { "--title": s.title, "--body-file": s.files.body }, ...(req.labels || []).flatMap((l) => ["--label", l]),
    { "--assignee": req.assignee, "--milestone": req.milestone, "--reporter-model-text": req.reporter_model_text });
  dropSurvey(c, s);
  c.save({ ...s, phase: "dispatch", verdict: v.verdict, target: v.target, manifest: flags["--manifest"] || "" });
  return c.answer("run", [run(s.bypass ? `env ISSUE_CREATE_SKIP_SCHEMA=1 ${cmd}` : cmd),
    c.then("dispatch", "--result <its exit code> --input <file with its output, unchanged: stdout alone on exit 0, stdout and stderr otherwise>", "Then, whatever its exit code, run")]);
}

module.exports = { toFiling };
