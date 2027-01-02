"use strict";
// Tests: hooks/pre-commit.d/full-report/mask.js, hooks/pre-commit.d/checks/outbound-scan/staged.js
// Tags: feature-3085, pre-commit, full-report, early-run, outbound, privacy, security, real-git, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap (what this test does NOT catch):
// - the real approval dialog and real hook firing in a Claude Code session are not covered;
// - the developer's real private-info lists are replaced by synthetic ones.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.
//
// Every detectable value is put together at run time, from names reserved for documentation or
// from the synthetic list of the fixture checkout.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeWorld, rowsOf, textOf, cjk, email, HARD_TERM, WARN_TERM } = require("./feature-3085-full-report/world");
const { makeGateWorld, CONTROL, REPORT } = require("./feature-3085-full-report/gate-world");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3085-mask-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const W = makeWorld(TMP, gitInit);
const G = makeGateWorld(W);
const [A, B] = [email("user-a"), email("user-b")];
const VALUES = [A, B, HARD_TERM, WARN_TERM];
const GATE = "agents-repo-gate-check-md-contracts";

// The same values stand in an outbound-scan violation, a code-lang violation and a gate's own line.
const FILES = { "src/lang.js": `${cjk(1)} ${A}\n${cjk(2)} ${HARD_TERM}\n`, "notes.txt": `ok\n${A} ${B}\n${WARN_TERM}\n` };
const gatesWith = (...lines) => ({ "check-md-contracts": { rc: 1, lines } });
const GATES = gatesWith(`docs/x.md:7: found ${A} and ${B}`, "docs/y.md:8: harmless wordzq");

function hidden(label, text) {
  for (const v of VALUES) assert.ok(!text.includes(v), `${label} holds a detected value (${VALUES.indexOf(v)})`);
}
function tree(files = FILES) {
  const dir = W.tree("mask");
  for (const [rel, body] of Object.entries(files)) W.write(dir, rel, body);
  return dir;
}
function report(gates = GATES, files = FILES) {
  const dir = tree(files);
  W.git(dir, ["add", "-A"]);
  return W.fullReport(dir, { gates });
}

caseBegin("the-result-file-names-places-and-kinds-only", "hooks/pre-commit.d/checks/outbound-scan/staged.js");
test("an outbound-scan violation is a path, a line number and a kind in the result file", () => {
  const r = report();
  hidden("the result file", r.text);
  const text = textOf(rowsOf(r.json, "outbound-scan"));
  for (const [place, kind] of [["src/lang.js:1", "email"], ["src/lang.js:2", "blocklist"], ["notes.txt:2", "email"], ["notes.txt:3", "blocklist-warn"]]) {
    assert.ok(text.split("\n").some((l) => l.includes(place) && l.includes(kind)), `${place} ${kind} is not listed: ${text}`);
  }
});
caseEnd();

caseBegin("a-line-with-a-value-is-replaced-whole", "hooks/pre-commit.d/full-report/mask.js");
test("another check's line with two values keeps its place only, and a harmless line stays as it is", () => {
  const r = report();
  hidden("the result file", `${r.text}${r.stdout}${r.stderr}`);
  const text = textOf(rowsOf(r.json, GATE));
  assert.ok(text.includes("docs/x.md:7"), text);
  assert.ok(!text.includes("found"), "the rest of a hidden line must not stay");
  assert.ok(text.includes("docs/y.md:8: harmless wordzq"), text);
});
caseEnd();

caseBegin("a-value-in-the-path-hides-the-path", "hooks/pre-commit.d/full-report/mask.js");
test("a value inside the path leaves the check name only", () => {
  const r = report(gatesWith(`docs/${HARD_TERM}.md:7: bad wordzq`));
  hidden("the result file", r.text);
  const rows = rowsOf(r.json, GATE);
  assert.ok(rows.length === 1 && rows[0].verdict !== "pass", "the violation itself stays");
  assert.ok(!textOf(rows).includes("wordzq") && !textOf(rows).includes(".md:7"), textOf(rows));
});
caseEnd();

caseBegin("an-unconfirmed-reason-is-hidden-too", "hooks/pre-commit.d/full-report/mask.js");
test("the reason of a check that fell over is hidden the same way", () => {
  const r = report({ "check-md-contracts": { throw: `cannot read ${A}` } });
  hidden("the result file", r.text);
  assert.ok(rowsOf(r.json, GATE)[0].unconfirmed.length > 0);
});
caseEnd();

caseBegin("without-the-lists-every-text-is-hidden", "hooks/pre-commit.d/full-report/mask.js");
test("when the scanner's lists cannot be read only check names and counts are left", () => {
  const list = path.join(W.H, ".private-info-blocklist");
  fs.renameSync(list, `${list}.away`);
  try {
    const r = report(gatesWith("docs/x.md:7: harmless wordzq", "docs/y.md:8: harmless wordzq"));
    hidden("the result file", r.text);
    assert.ok(!r.text.includes("wordzq") && !r.text.includes("docs/x.md"), "a text is left");
    const rows = rowsOf(r.json, GATE);
    assert.ok(rows.length === 1 && rows[0].verdict !== "pass");
    assert.match(textOf(rows), /\b2\b/, "the count of the hidden lines");
  } finally {
    fs.renameSync(`${list}.away`, list);
  }
});
caseEnd();

caseBegin("a-value-in-a-note-is-hidden", "hooks/pre-commit.d/full-report/mask.js");
test("a note with a value keeps its place only, and a harmless note stays", () => {
  const r = report(gatesWith("docs/y.md:8: harmless wordzq", `EXCEPTED docs/x.md: asked by ${A}`, { err: `docs/x.md:7: cannot read ${HARD_TERM}` }, { err: "harmless note" }));
  hidden("the result file", `${r.text}${r.stdout}${r.stderr}`);
  const notes = rowsOf(r.json, GATE)[0].messages.filter((m) => m.startsWith("Note: "));
  assert.strictEqual(notes.length, 3, notes.join("\n"));
  assert.ok(notes[0].startsWith(`Note: ${GATE}: [hidden: `) && notes[1].startsWith("Note: docs/x.md:7: [hidden: "), notes.join("\n"));
  assert.strictEqual(notes[2], "Note: harmless note");
});
caseEnd();

// The advice is recognised by the ref it names, as in feature-3085-stale-base.js.
caseBegin("without-the-lists-the-notes-are-hidden-and-the-advice-stays", "hooks/pre-commit.d/full-report/mask.js");
test("when the lists cannot be read the notes are a count and the old-base advice is still given", () => {
  const list = path.join(W.H, ".private-info-blocklist");
  const ref = "refs/remotes/origin/main";
  const base = W.git(W.H, ["rev-parse", "main"]);
  W.git(W.H, ["update-ref", ref, W.git(W.H, ["commit-tree", "-p", base, "-m", "upstream", `${base}^{tree}`])]);
  fs.renameSync(list, `${list}.away`);
  try {
    const r = report(gatesWith("docs/x.md:7: harmless wordzq", { err: "one wordzq" }, { err: "two wordzq" }, { err: "three wordzq" }));
    hidden("the result file", r.text);
    assert.ok(!r.text.includes("wordzq"), "a text is left");
    const { messages } = rowsOf(r.json, GATE)[0];
    const notes = messages.filter((m) => m.startsWith("Note: ") && !m.includes("origin/main"));
    assert.ok(notes.length === 1 && /\b3\b/.test(notes[0]), messages.join("\n"));
    assert.strictEqual(messages.filter((m) => m.includes("origin/main")).length, 1, messages.join("\n"));
  } finally {
    fs.renameSync(`${list}.away`, list);
    W.git(W.H, ["update-ref", "-d", ref]);
  }
});
caseEnd();

caseBegin("the-early-run-returns-no-value","hooks/pre-commit.d/full-report/mask.js");
test("the early run returns places and no value", () => {
  const { env, calls, ...result } = W.early(tree(), { gates: GATES });
  const text = JSON.stringify(result);
  hidden("the return value", text);
  for (const place of ["src/lang.js:1", "notes.txt:2", "docs/x.md:7"]) assert.ok(text.includes(place), `${place} is not returned`);
});
caseEnd();

caseBegin("notice-report-and-control-file-hold-no-value", "hooks/pre-commit.d/full-report/mask.js");
test("the notice, the long report and the control file hold places and no value", async () => {
  const s = G.session("write_code", { files: FILES });
  const long = Array.from({ length: 120 }, (_, i) => `src/f${i}.js:${i + 1}: ${A} ${"w".repeat(90)}`);
  const pad = Array.from({ length: 120 }, (_, i) => `src/g${i}.js:${i + 1}: ${"w".repeat(90)}`);
  for (const [gates, needs] of [[GATES, ["src/lang.js:1", "notes.txt:2", "docs/x.md:7", "email"]], [gatesWith(...long, ...pad), []]]) {
    const r = await G.pre(s, "write_code", { gates });
    assert.strictEqual(r.kind, "deny");
    hidden("the hook output", `${r.stdout}${r.stderr}`);
    for (const n of needs) assert.ok(r.text.includes(n), `${n} is not in the notice`);
    hidden("the control file", fs.readFileSync(G.control(s.sid, CONTROL), "utf8"));
  }
  const whole = fs.readFileSync(G.control(s.sid, REPORT), "utf8");
  hidden("the long report", whole);
  assert.ok(whole.includes("src/f5.js:6") && whole.includes("src/g5.js:6"));
});
caseEnd();

// An outbound-scan line keeps its number and kind beside the hidden path; any other check's line is
// reduced to the check name, so only its row can be looked for.
caseBegin("a-value-in-a-scanned-path-never-shows", "hooks/pre-commit.d/full-report/mask.js");
test("a file whose path holds a value is reported by line number and kind, nowhere by path", async () => {
  const files = { [`docs/${HARD_TERM}.md`]: `ok\n${HARD_TERM}\n${cjk(1)}\n` };
  const kept = (label, text) => {
    hidden(label, text);
    assert.ok(text.split("\n").some((l) => /:2\b/.test(l) && l.includes("blocklist")), `${label}: line 2 and its kind are lost`);
    assert.ok(text.includes("code-lang"), `${label}: code-lang is lost`);
  };
  const full = report({}, files);
  hidden("the result file", `${full.text}${full.stdout}${full.stderr}`);
  kept("the result rows", full.json.checks.filter((c) => c.verdict !== "pass").flatMap((c) => [c.name, ...c.messages]).join("\n"));
  const { env, calls, ...result } = W.early(tree(files));
  hidden("the return value", JSON.stringify(result));
  kept("the returned violations", result.violations.flatMap((v) => [v.name, ...v.messages]).join("\n"));
  const s = G.session("write_code", { files });
  const pad = Array.from({ length: 120 }, (_, i) => `src/g${i}.js:${i + 1}: ${"w".repeat(90)}`);
  for (const gates of [{}, gatesWith(...pad)]) {
    const r = await G.pre(s, "write_code", { gates });
    assert.strictEqual(r.kind, "deny");
    hidden("the hook output", `${r.stdout}${r.stderr}`);
    if (!gates["check-md-contracts"]) kept("the notice", r.text);
    hidden("the control file", fs.readFileSync(G.control(s.sid, CONTROL), "utf8"));
  }
  kept("the long report", fs.readFileSync(G.control(s.sid, REPORT), "utf8"));
});
caseEnd();

caseBegin("the-file-of-an-interrupted-run-holds-no-value", "hooks/pre-commit.d/full-report/mask.js");
test("the files of a run that is cut off hold no value while they exist", async () => {
  const seen = new Map();
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else try { seen.set(p, `${seen.get(p) || ""}${fs.readFileSync(p, "latin1")}`); } catch { /* being replaced */ }
    }
  };
  const gates = { "check-plans-artifacts": { hang: true } };
  const r = await W.earlyAsync(tree(), { gates, timeoutMs: 8000 }, (env) => W.leftovers(env).forEach((n) => walk(path.join(env.TEMP, n))));
  assert.strictEqual(r.status, "violations");
  const files = [...seen.values()];
  assert.ok(files.some((t) => t.includes("code-lang") && t.includes("src/lang.js:1")), "no result file with the first violations was seen");
  for (const text of files) hidden("a temp file", text);
});
caseEnd();
