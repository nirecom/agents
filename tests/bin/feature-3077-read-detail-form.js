"use strict";
// Tests: hooks/lib/jev/two-stage/detail-form.js, bin/workflow/read-detail-form, skills/make-detail-plan/SKILL.md
// Tags: TL2, bin, jev, detail-skip, detail-form, table-driven, fail-open, make-detail-plan, scope:issue-specific
// #3077 S13: detailForm(conditions) maps the detail-skip conditions to skip | light | full;
// read-detail-form --session <sid> prints detailForm of the recorded detail skip judgment as one
// line, and full when there is no record (fail-open). make-detail-plan reads it in MDP-1 and, on
// light, hands the light format to the planner and --form light to assemble and the coverage gate.
// TL3 gap (what this test does NOT catch):
// - a live make-detail-plan run actually producing a light detail.md
// Closest-to-action mitigation: the real CLI against a state file written by recordSkipJudgment.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const REPO = path.resolve(__dirname, "..", "..");
const FORM_JS = path.join(REPO, "hooks", "lib", "jev", "two-stage", "detail-form.js");
const CLI = path.join(REPO, "bin", "workflow", "read-detail-form");
const SKILL_MD = path.join(REPO, "skills", "make-detail-plan", "SKILL.md");
const K1 = "sd_single_approach";
const K2 = "sd_no_open_decision";

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f3077-rdf-"));
process.env.AGENTS_STATE_DIR = path.join(ROOT, "agents-state");
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(ROOT, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR, { recursive: true });
const CWD = path.join(ROOT, "cwd");
fs.mkdirSync(CWD, { recursive: true });
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const detailForm = () => {
  const m = require(FORM_JS);
  const fn = typeof m === "function" ? m : m.detailForm;
  assert.strictEqual(typeof fn, "function", "detail-form.js exports detailForm");
  return fn;
};
const state = () => require(path.join(REPO, "hooks", "workflow-state"));
let seq = 0;
const newSid = () => { seq += 1; return `33333333-4444-4555-8666-${String(seq).padStart(12, "0")}`; };
// cli(args): one run; asserts the CLI exists first, so an error-path case never passes on its absence.
const cli = (args) => {
  assert.ok(fs.existsSync(CLI), `premise: ${path.relative(REPO, CLI)} exists`);
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: CWD, env: process.env, encoding: "utf8", timeout: 60000, input: "" });
  const stdout = String(r.stdout || "").replace(/\r/g, "");
  return { status: r.status, stdout, stderr: String(r.stderr || ""), lines: stdout.split("\n").filter((l) => l !== "") };
};
// The single form line of a successful run.
const formOf = (r) => {
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.strictEqual(r.lines.length, 1, `exactly one line (stdout: ${r.stdout})`);
  return r.lines[0].trim();
};

caseBegin("detail-form-table", "hooks/lib/jev/two-stage/detail-form.js");
// [label, conditions, form]
const FORM_ROWS = [
  ["both true", { [K1]: true, [K2]: true }, "skip"],
  ["single true, open decision false", { [K1]: true, [K2]: false }, "light"],
  ["single false, open decision true", { [K1]: false, [K2]: true }, "full"],
  ["both false", { [K1]: false, [K2]: false }, "full"],
  ["empty object", {}, "full"],
  ["K2 missing, K1 true", { [K1]: true }, "full"],
  ["K1 missing, K2 false", { [K2]: false }, "full"],
  ["K1 missing, K2 true", { [K2]: true }, "full"],
  ["K2 null", { [K1]: true, [K2]: null }, "full"],
  ["string \"true\" values (not boolean)", { [K1]: "true", [K2]: "true" }, "full"],
  ["string \"false\" for K2 (not boolean)", { [K1]: true, [K2]: "false" }, "full"],
  ["null conditions", null, "full"],
  ["undefined conditions", undefined, "full"],
];
for (const [label, conds, want] of FORM_ROWS) {
  test(`detailForm(${label}) -> ${want}`, () => {
    assert.strictEqual(detailForm()(conds), want);
  });
}
test("detailForm never returns a value outside skip | light | full", () => {
  const fn = detailForm();
  for (const [, conds] of FORM_ROWS) assert.ok(["skip", "light", "full"].includes(fn(conds)));
});
caseEnd();

caseBegin("read-detail-form-recorded", "bin/workflow/read-detail-form");
// [label, conditions, form]
const CLI_ROWS = [
  ["skip", { [K1]: true, [K2]: true }, "skip"],
  ["light", { [K1]: true, [K2]: false }, "light"],
  ["full", { [K1]: false, [K2]: false }, "full"],
];
for (const [label, conds, want] of CLI_ROWS) {
  test(`recorded detail judgment (${label}): prints ${want} as one line`, () => {
    const sid = newSid();
    state().recordSkipJudgment(sid, "detail", conds, "jev");
    assert.ok(state().readSkipJudgment(sid, "detail"), "premise: the judgment is recorded");
    assert.strictEqual(formOf(cli(["--session", sid])), want);
  });
}
test("the latest detail judgment wins (full, then skip): prints skip", () => {
  const sid = newSid();
  state().recordSkipJudgment(sid, "detail", { [K1]: false, [K2]: false }, "jev");
  state().recordSkipJudgment(sid, "detail", { [K1]: true, [K2]: true }, "jev");
  assert.strictEqual(formOf(cli(["--session", sid])), "skip");
});
test("read-only: the state file is byte-identical after a run, and a second run prints the same", () => {
  const sid = newSid();
  state().recordSkipJudgment(sid, "detail", { [K1]: true, [K2]: false }, "jev");
  const file = require(path.join(REPO, "hooks", "workflow-state", "state-io")).getStatePath(sid);
  const before = fs.readFileSync(file, "utf8");
  const a = formOf(cli(["--session", sid]));
  const b = formOf(cli(["--session", sid]));
  assert.strictEqual(a, "light");
  assert.strictEqual(b, a);
  assert.strictEqual(fs.readFileSync(file, "utf8"), before);
});
caseEnd();

caseBegin("read-detail-form-fail-open", "bin/workflow/read-detail-form");
test("no state file at all: prints full", () => {
  assert.strictEqual(formOf(cli(["--session", newSid()])), "full");
});
test("only an outline judgment recorded (all true): the detail form is still full", () => {
  const sid = newSid();
  state().recordSkipJudgment(sid, "outline", { so_c1: true, so_c2: true }, "jev");
  assert.strictEqual(formOf(cli(["--session", sid])), "full");
});
test("--session missing: exits non-zero and prints neither skip nor light", () => {
  const r = cli([]);
  assert.notStrictEqual(r.status, 0, `stdout: ${r.stdout}`);
  assert.ok(!r.lines.some((l) => /^(skip|light)$/.test(l.trim())), `stdout: ${r.stdout}`);
});
test("--session without a value: exits non-zero and prints neither skip nor light", () => {
  const r = cli(["--session"]);
  assert.notStrictEqual(r.status, 0, `stdout: ${r.stdout}`);
  assert.ok(!r.lines.some((l) => /^(skip|light)$/.test(l.trim())), `stdout: ${r.stdout}`);
});
test("a malformed session id (path traversal): never prints skip or light, writes nothing outside the state dir", () => {
  const r = cli(["--session", "../../etc/x"]);
  assert.ok(!r.lines.some((l) => /^(skip|light)$/.test(l.trim())), `stdout: ${r.stdout}`);
  assert.ok(r.status !== 0 || r.lines.map((l) => l.trim()).join("|") === "full", `status ${r.status}, stdout: ${r.stdout}`);
  assert.ok(!fs.existsSync(path.join(ROOT, "etc")), "no file created by the traversal id");
});
caseEnd();

caseBegin("make-detail-plan-light-branch", "skills/make-detail-plan/SKILL.md");
const SKILL = fs.readFileSync(SKILL_MD, "utf8").replace(/\r/g, "");
// section(re): the text of the ### section whose heading matches re, up to the next ### heading.
const section = (re) => {
  const lines = SKILL.split("\n");
  const i = lines.findIndex((l) => /^###\s/.test(l) && re.test(l));
  if (i < 0) return "";
  const j = lines.findIndex((l, k) => k > i && /^#{2,3}\s/.test(l));
  return lines.slice(i, j < 0 ? lines.length : j).join("\n");
};
const paragraphs = SKILL.split(/\n\s*\n/);
test("MDP-1 reads bin/workflow/read-detail-form", () => {
  const s = section(/MDP-1\b/);
  assert.ok(s, "premise: an MDP-1 section");
  assert.ok(s.includes("read-detail-form"), `MDP-1: ${s.slice(0, 400)}`);
});
test("on light, the detail-planner is told the light format", () => {
  assert.ok(paragraphs.some((p) => /\blight\b/.test(p) && /detail-planner|planner/.test(p)), "a paragraph tying light to the planner");
});
test("the assemble-mandatory.sh run takes --form light on light", () => {
  const p = paragraphs.filter((x) => x.includes("assemble-mandatory.sh"));
  assert.ok(p.length > 0, "premise: the assemble step");
  assert.ok(p.some((x) => x.includes("--form light")), `assemble paragraphs: ${p.join("\n---\n").slice(0, 600)}`);
});
test("the check-issues-class-coverage gate takes --form light on light", () => {
  const p = paragraphs.filter((x) => x.includes("check-issues-class-coverage"));
  assert.ok(p.length > 0, "premise: the coverage gate");
  assert.ok(p.some((x) => x.includes("--form light")), `coverage paragraphs: ${p.join("\n---\n").slice(0, 600)}`);
});
caseEnd();
