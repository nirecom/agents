"use strict";
// tests/skills/feature-3331-drivers-upkeep-docs.js
// Tests: skills/update-docs/scripts/update-docs-driver.js, bin/lib/skill-driver/step-gate.js
// Tags: TL2, update-docs, skill-driver, directive-output, confirm-gate, glossary, scope:issue-specific, issue-3331
// #3331: what /update-docs gathers (UD-1..5), Path A and Path B, and the glossary promotion as driver output.
// TL3 gap (what this test does NOT catch): a live session that shows the CONFIRM_DOCS question, edits only after the approval, runs RUN=git add
// after the edits, and dispatches the doc-append worker of Path B from the DISPATCH= lines.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("./feature-3331-drivers/harness");
const { makeParts, assertNoGo, assertBadInput, all, val, flag } = require("./feature-3331-drivers-upkeep/parts");

// Assumed API. Both points read the project the driver is started in; its edits stay with the LLM.
//   --at start  -> judge: CHANGES_FILE=, INTENT_MD=, TRANSLATE_TO=, the GATE_* lines, ASK_ID= when the gate asks,
//                  RUN=git add, and NOTES_FILE= (worktree on) or DISPATCH= (off) | stop | blocked
//   --at promote --input <json {related: [{term, link}], translations?: {term: text}}>  -> run | blocked
const W = H.makeWorld();
after(W.cleanup);
const P = makeParts(W, ["update-docs"], {
  gate: { rel: "bin/workflow/next-step", writes: (a) => !a.includes("--gate") },
  lang: { rel: "bin/glossary-definition-lang", writes: () => false },
  promote: { rel: "bin/glossary-promote", writes: () => true },
});
const gate = (action, value = "ON") => ({ stdout: `GATE_ACTION=${action}\nGATE_FUTURE_KEY=kept as is\nREASON="docs: CONFIRM_DOCS=${value}, fixture"\n` });
const ASK = gate("ask");

function project() {
  const dir = W.repo("a project");
  for (const [f, text] of [["docs/a.md", "a\n"], ["README.md", "r\n"], ["CHANGELOG.md", "c\n"], ["src.txt", "s\n"]]) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  W.git(dir, "add", ".");
  W.git(dir, "commit", "-q", "-m", "subject-marker");
  return dir;
}
function fixture(o = {}) {
  P.answers({ gate: o.gate || ASK, lang: o.lang || { stdout: "TRANSLATE_TO=none REASON=same\n" }, promote: {} });
  return W.session("docs");
}
const at = (sid, point, cwd, o = {}) => P.drive("update-docs", ["--at", point, "--session", sid, ...(o.input ? ["--input", P.input(o.input)] : [])],
  { cwd, gitFail: o.gitFail, env: { ENFORCE_WORKTREE: o.worktree || "on", CLAUDE_CODE_SESSION_ID: sid } });
const staged = (dir) => W.git(dir, "diff", "--cached", "--name-only").split("\n").filter(Boolean).sort();

caseBegin("UD-1-5-gather", "skills/update-docs/scripts/update-docs-driver.js");
test("UD-1: unstaged, staged and committed changes are gathered in one file", () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, "src.txt"), "index-marker\n");
  W.git(dir, "add", "src.txt");
  fs.writeFileSync(path.join(dir, "docs/a.md"), "unstaged-marker\n");
  const sid = fixture();
  const r = at(sid, "start", dir);
  H.assertAction(r, "judge");
  const text = fs.readFileSync(val(r, "CHANGES_FILE"), "utf8");
  for (const m of ["unstaged-marker", "index-marker", "subject-marker"]) assert.ok(text.includes(m), m);
  assert.strictEqual(H.norm(val(r, "INTENT_MD")), H.norm(path.join(W.plansDir, `${sid}-intent.md`)));
  assert.deepStrictEqual(staged(dir), ["src.txt"], "the driver itself staged a file");
});
test("UD-5: the gate decides between the question and going on; its lines pass through", () => {
  for (const [name, source] of [["ask", "update-docs.proposal-approve"], ["proceed", undefined]]) {
    const r = at(fixture({ gate: gate(name) }), "start", project());
    H.assertAction(r, "judge");
    assert.strictEqual(r.kv.ASK_ID, source);
    for (const l of [`GATE_ACTION=${name}`, "GATE_FUTURE_KEY=kept as is"]) assert.ok(r.lines.includes(l), `${l}\n${r.show}`);
  }
});
test("UD-5: a gate that neither asks nor proceeds, or is about another step, stops", () => {
  const dir = project();
  const other = { stdout: ASK.stdout.replace("\"docs:", "\"detail:") };
  for (const g of [gate("audit-block"), gate("none"), gate("other"), other, { stdout: "" }, { exit: 1, stdout: ASK.stdout }]) H.assertHalt(at(fixture({ gate: g }), "start", dir), "stop");
});
test("UD-3: the translation language is relayed, a failed lookup stops", () => {
  const dir = project();
  for (const [out, want] of [["TRANSLATE_TO=english\n", "english"], ["TRANSLATE_TO=none REASON=same\n", "none"]]) {
    const r = at(fixture({ lang: { stdout: out } }), "start", dir);
    assert.strictEqual(val(r, "TRANSLATE_TO").split(" ")[0], want);
    const [call] = r.did.filter((c) => c.name === "lang");
    assert.strictEqual(H.norm(flag(call.args, "--repo")), H.norm(dir));
  }
  H.assertHalt(at(fixture({ lang: { exit: 1, stderr: "fixture" } }), "start", dir), "stop");
});
test("UD-1: no repository and a git failure give no command", () => {
  assertNoGo(at(fixture(), "start", W.neutral));
  for (const gitFail of ["diff", "log"]) assertNoGo(at(fixture(), "start", project(), { gitFail }));
});
caseEnd();

caseBegin("UD-8-9-paths", "skills/update-docs/scripts/update-docs-driver.js");
test("UD-8: Path A names the notes file and stages docs and README only", () => {
  const dir = project();
  const r = at(fixture(), "start", dir);
  assert.strictEqual(H.norm(val(r, "NOTES_FILE")), H.norm(path.join(dir, "WORKTREE_NOTES.md")));
  assert.deepStrictEqual(all(r, "DISPATCH"), []);
  for (const f of ["docs/a.md", "docs/new.md", "README.md", "CHANGELOG.md", "src.txt"]) fs.writeFileSync(path.join(dir, f), "edited\n");
  P.play(r, { cwd: dir });
  assert.deepStrictEqual(staged(dir), ["README.md", "docs/a.md", "docs/new.md"]);
});
test("UD-9: Path B dispatches the worker and stages CHANGELOG.md too", () => {
  const dir = project();
  const r = at(fixture(), "start", dir, { worktree: "off" });
  H.assertAction(r, "judge");
  const [history, ...more] = all(r, "DISPATCH");
  assert.match(String(history), /\bdoc-append\b.*\bhistory\b/, r.show);
  for (const l of more) assert.match(l, /\bdoc-append\b.*\bchangelog\b/, r.show);
  assert.strictEqual(val(r, "NOTES_FILE"), undefined);
  for (const f of ["docs/a.md", "README.md", "CHANGELOG.md", "src.txt"]) fs.writeFileSync(path.join(dir, f), "edited\n");
  P.play(r, { cwd: dir });
  assert.deepStrictEqual(staged(dir), ["CHANGELOG.md", "README.md", "docs/a.md"]);
});
caseEnd();

const RELATED = [{ term: "Term A", link: "[doc's name](../a.md)" }, { term: "b=c", link: "[x](y.md)" }];

caseBegin("UD-5-promote", "skills/update-docs/scripts/update-docs-driver.js");
test("UD-5: the promotion gets the intent, the project and one --related per add row", () => {
  for (const related of [[], RELATED]) {
    const dir = project();
    const sid = fixture();
    at(sid, "start", dir);
    const r = at(sid, "promote", dir, { input: { related } });
    H.assertAction(r, "run");
    const { did } = P.play(r, { cwd: dir });
    assert.deepStrictEqual(did.map((c) => c.name), ["promote"]);
    const [{ args }] = did;
    assert.deepStrictEqual(args.slice(0, 2).map(H.norm), [path.join(W.plansDir, `${sid}-intent.md`), dir].map(H.norm));
    assert.deepStrictEqual(args.slice(2), related.flatMap((x) => ["--related", `${x.term}=${x.link}`]));
  }
});
test("UD-5: approved translations travel in a file, only when a language is named", () => {
  const dir = project();
  const translations = { "Term A": "it's \"one\"\nline" };
  for (const [lang, want] of [["TRANSLATE_TO=english\n", translations], ["TRANSLATE_TO=none REASON=same\n", undefined]]) {
    const sid = fixture({ lang: { stdout: lang } });
    at(sid, "start", dir);
    const [argv] = P.argv(at(sid, "promote", dir, { input: { related: RELATED, translations } }));
    const file = flag(argv, "--translated-definitions");
    assert.deepStrictEqual(file && JSON.parse(fs.readFileSync(file, "utf8")), want);
  }
});
test("UD-5: a named language without translations is blocked", () => {
  const dir = project();
  const sid = fixture({ lang: { stdout: "TRANSLATE_TO=english\n" } });
  at(sid, "start", dir);
  H.assertHalt(at(sid, "promote", dir, { input: { related: RELATED } }), "blocked");
});
caseEnd();

caseBegin("UD-common-arguments-and-state", "skills/update-docs/scripts/update-docs-driver.js");
test("UD-common: argument errors exit 2", () => {
  const base = (p) => ["--at", p, "--session", "sid-usage"];
  H.assertUsage(P.runner("update-docs"), base("start"), [base("promote"), [...base("start"), "--result", "ok"]]);
});
test("UD-common: promoting without a state, on a broken one or with a bad input is blocked", () => {
  const dir = project();
  const sid = fixture();
  const promote = () => at(sid, "promote", dir, { input: { related: [] } });
  H.assertHalt(promote(), "blocked");
  at(sid, "start", dir);
  assertBadInput(P, (f) => P.drive("update-docs", ["--at", "promote", "--session", sid, "--input", f], { cwd: dir }), [[], {}, { related: [1] }, { related: [{ term: "a" }] }]);
  W.breakControl(sid);
  H.assertHalt(promote(), "blocked");
});
caseEnd();
