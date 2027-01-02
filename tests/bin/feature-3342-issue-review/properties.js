"use strict";
// What the final artifact keeps of both sides, and the reporting bar that every reviewer is given (#3342).
// Run by feature-3342-issue-review.js, which holds the case markers; each export registers the tests of one case.

const { test } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const X = require("./fixture");

const SIDE = ["verdict", "target", "children", "related"];
const sideOf = (o) => Object.fromEntries(SIDE.map((k) => [k, o[k]]));
const side = (verdict, over) => ({ verdict, target: null, children: [], related: [], ...over });
const CANDIDATES = [X.candidate(10, { closes_session: true }), X.candidate(11), X.candidate(12)];
const surveyOf = (over) => X.survey({ candidates: CANDIDATES, ...over });
const textOf = (file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");

// [label, the survey's side, the reviewer's side, status]: what each side says stays on its own side.
const SIDES = [
  ["another related issue alone", side("sibling", { related: [10] }), side("sibling", { related: [11] }), "upheld"],
  ["another child", side("make-parent", { children: [10, 11] }), side("make-parent", { children: [10, 12] }), "disputed"],
  ["a parent to make where the survey found nothing", side("none"), side("make-parent", { children: [10, 11] }), "disputed"],
  ["an issue this session closes", side("none"), { ...side("fix-in-session", { target: 10 }), same_fix: true }, "disputed"],
];

function eachSide() {
  for (const [label, mine, theirs, status] of SIDES) {
    test(`each side keeps its own fields: ${label} is ${status}`, () => {
      const r = X.settle(X.request(surveyOf(mine)), X.answer(theirs));
      assert.strictEqual(r.status, status, r.stdout + r.stderr);
      assert.deepStrictEqual([sideOf(r.final), sideOf(r.final.review)], [mine, sideOf(theirs)]);
      assert.deepStrictEqual(r.final.candidates.map((c) => [c.number, c.closes_session]), [[10, true], [11, false], [12, false]]);
    });
  }
}

function noAnswer() {
  test("no answer leaves the review fields null, so that no reader takes the survey's for the reviewer's", () => {
    const { final } = X.settle(X.request(surveyOf(side("sibling", { related: [10] }))), undefined);
    assert.strictEqual(final.review.status, "invalid");
    assert.deepStrictEqual(sideOf(final.review), { verdict: null, target: null, children: null, related: null });
  });
}

function severity() {
  test("severity is recorded as the reviewer wrote it, with the sha256 of the survey it judged", () => {
    const req = X.request(surveyOf());
    const want = crypto.createHash("sha256").update(fs.readFileSync(req.file)).digest("hex");
    for (const level of ["HIGH", "MEDIUM", "LOW", "NOT-DEFECT"]) {
      const { status, final } = X.settle(req, X.answer({ severity: level }));
      assert.deepStrictEqual([status, final.review.severity, final.review.proposal_sha256], ["upheld", level, want]);
    }
  });
}

function sessionCloses() {
  test("the material says for each candidate whether this session closes it", () => {
    const rows = [];
    for (const line of textOf(X.request(surveyOf()).material).split("\n")) {
      const number = /^#(\d+) /.exec(line);
      if (number) rows.push([Number(number[1])]);
      const closes = /^ {2}closes_session: (\S+)$/.exec(line);
      if (closes) rows.at(-1).push(closes[1]);
    }
    assert.deepStrictEqual(rows, [[10, "yes"], [11, "no"], [12, "no"]]);
  });
}

// checkoutWith(criteria) -> the CLI of a copy of this checkout whose review criteria are these lines.
let copy = "";
function checkoutWith(criteria) {
  if (!copy) {
    copy = path.join(X.tmp, "checkout");
    const files = execFileSync("git", ["-C", X.ROOT, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "bin", "hooks", "skills/_shared"], { encoding: "utf8", maxBuffer: 1 << 26 });
    for (const rel of files.split("\0").filter((f) => f && fs.existsSync(path.join(X.ROOT, f)))) {
      fs.mkdirSync(path.dirname(path.join(copy, rel)), { recursive: true });
      fs.copyFileSync(path.join(X.ROOT, rel), path.join(copy, rel));
    }
  }
  fs.writeFileSync(path.join(copy, "skills", "_shared", "review-criteria.md"), `${criteria.join("\n")}\n`);
  return path.join(copy, "bin", "github-issues", "issue-review");
}
// requestIn(cli, sid): X.request on another checkout; the caller judges the result.
function requestIn(cli, sid) {
  const env = { ...process.env, ...X.gh.env, WORKFLOW_PLANS_DIR: X.plans, WORKFLOW_STATE_DIR: path.join(X.tmp, "state"), HOME: X.tmp, USERPROFILE: X.tmp };
  delete env.CLAUDE_CODE_SESSION_ID;
  return spawnSync(process.execPath, [cli, "request", "--artifact", X.writeFile("survey.json", JSON.stringify(surveyOf())), "--session", sid], { encoding: "utf8", env, cwd: X.tmp, timeout: 90000 });
}
const filesOf = (sid) => fs.readdirSync(X.plans).filter((n) => n.startsWith(`${sid}-`));
// barOf(text) -> the lines of the Reporting minimum part of a material that are not blank.
function barOf(text) {
  const all = text.split("\n");
  const from = all.indexOf("## Reporting minimum");
  const to = all.findIndex((l, i) => i > from && /^## /.test(l));
  return from < 0 ? [] : all.slice(from + 1, to).filter((l) => l.trim());
}
const OTHER = ["# Fixture criteria", "## Other", "other line"];
const AFTER = ["## After", "after line"];

function reportingBar() {
  test("the material carries the section the code review uses, and nothing around it", () => {
    const sid = X.newSid();
    const r = requestIn(checkoutWith([...OTHER, "## Reporting minimum", "fixture bar one", "fixture bar two", ...AFTER]), sid);
    assert.strictEqual(r.status, 0, r.stderr);
    const text = textOf(path.join(X.plans, filesOf(sid).find((n) => n.endsWith("-material.md"))));
    const bar = barOf(text);
    const at = bar.indexOf("fixture bar one");
    assert.ok(at >= 0 && bar[at + 1] === "fixture bar two", `the section is missing: ${bar.join(" / ")}`);
    assert.doesNotMatch(text, /other line|after line/);
  });
  test("without a bar to judge against, no request is opened and no file is written", () => {
    for (const [label, criteria] of [["no section", [...OTHER, ...AFTER]], ["an empty section", [...OTHER, "## Reporting minimum", "", ...AFTER]]]) {
      const sid = X.newSid();
      const r = requestIn(checkoutWith(criteria), sid);
      assert.strictEqual(r.status, 1, `${label}: ${r.stderr}`);
      assert.match(r.stderr, /Reporting minimum/, label);
      assert.doesNotMatch(r.stdout, /REQUEST_ID=|MATERIAL_PATH=/, label);
      assert.deepStrictEqual(filesOf(sid), [], label);
    }
  });
}

module.exports = { eachSide, noAnswer, severity, sessionCloses, reportingBar };
