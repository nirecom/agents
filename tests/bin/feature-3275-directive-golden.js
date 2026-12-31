#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/next-step/emit.js, bin/workflow/lib/next-step/quiet-exits.js, bin/workflow/lib/workflow-init/directive.js, bin/workflow/lib/directive-output.js, bin/workflow/next-step
// Tags: TL2, unit, next-step, workflow-init, directive-output, golden, feature-3275, feature-3331, scope:issue-specific, pwsh-not-required
// #3275 commit 2: golden comparison of the directive output across the move onto the shared
// directive-output layer, plus the layer's unit cases. golden.json (feature-3275-directive-golden/)
// is what the pre-#3275 code printed; cases.js re-runs the same calls now.
// Both are byte-identical, except next-step's NEXT_HINT: "<ACTION_MEANINGS[action]> <old hint>" (meaning alone when it was empty).
// TL3 gap (what this test does NOT catch):
// - whether a live model follows the meaning sentence in NEXT_HINT instead of the retired CLAUDE.md paragraph.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const DIR = path.join(__dirname, "feature-3275-directive-golden");
const { ROOT, collect } = require(path.join(DIR, "cases"));
const GOLDEN = JSON.parse(fs.readFileSync(path.join(DIR, "golden.json"), "utf8"));
const OUTPUT_LAYER = path.join(ROOT, "bin", "workflow", "lib", "directive-output.js");

const restore = isolate();
const NEUTRAL = fs.mkdtempSync(path.join(os.tmpdir(), "g3275-"));
fs.mkdirSync(path.join(NEUTRAL, "transcripts-empty"));
const REPO = path.join(NEUTRAL, "repo");
fs.mkdirSync(REPO);
gitInit(REPO);
after(() => {
  restore();
  fs.rmSync(NEUTRAL, { recursive: true, force: true });
});

let actual = null;
const now = () => (actual = actual || collect({ neutral: NEUTRAL, repo: REPO }));
const keys = (prefix) => Object.keys(GOLDEN).filter((k) => k.startsWith(prefix));
const NS_KEYS = keys("emit/").concat(keys("nextstep/"));
const HINT_RE = /^NEXT_HINT='(.*)'$/;

// split(out) -> { hint, rest }: the NEXT_HINT value and every other line, in order.
function split(out) {
  const lines = out.split("\n");
  const at = lines.findIndex((l) => HINT_RE.test(l));
  assert.ok(at >= 0, `no NEXT_HINT='..' line in: ${JSON.stringify(out)}`);
  return { hint: lines[at].match(HINT_RE)[1], rest: lines.slice(0, at).concat(lines.slice(at + 1)).join("\n") };
}

caseBegin("golden-covers-every-case", "bin/workflow/next-step");
test("golden.json and cases.js name the same cases", () => {
  assert.deepStrictEqual(Object.keys(now()).sort(), Object.keys(GOLDEN).sort());
  assert.ok(keys("init/").length > 0 && keys("emit/").length > 0 && keys("nextstep/").length > 0);
});
test("the next-step golden covers every ACTION kind with and without a hint", () => {
  for (const action of ["invoke", "done", "blocked", "abort", "paused"]) {
    const hints = NS_KEYS.filter((k) => GOLDEN[k].startsWith(`ACTION=${action}\n`)).map((k) => split(GOLDEN[k]).hint);
    assert.ok(hints.some((h) => h === ""), `${action}: no empty-hint case`);
    assert.ok(hints.some((h) => h !== ""), `${action}: no non-empty-hint case`);
  }
});
caseEnd();

caseBegin("workflow-init-byte-identical", "bin/workflow/lib/workflow-init/directive.js");
for (const k of keys("init/")) {
  test(`${k}: workflow-init directive bytes are unchanged`, () => {
    assert.strictEqual(now()[k], GOLDEN[k]);
  });
}
caseEnd();

caseBegin("next-step-lines-other-than-hint-unchanged", "bin/workflow/lib/next-step/emit.js");
for (const k of NS_KEYS) {
  test(`${k}: ACTION / NEXT_SKILL / REASON and the optional lines are unchanged`, () => {
    assert.strictEqual(split(now()[k]).rest, split(GOLDEN[k]).rest);
  });
}
caseEnd();

caseBegin("next-step-hint-leads-with-action-meaning", "bin/workflow/lib/directive-output.js");
for (const k of NS_KEYS) {
  test(`${k}: NEXT_HINT is the ACTION meaning, then the pre-#3275 hint`, () => {
    let meanings;
    try { meanings = require(OUTPUT_LAYER).ACTION_MEANINGS; } catch (e) { assert.fail(`directive-output.js not loadable: ${String(e.message).split("\n")[0]}`); }
    const action = GOLDEN[k].match(/^ACTION=(.*)$/m)[1];
    const meaning = meanings && meanings[action];
    assert.ok(typeof meaning === "string" && meaning.length > 0, `ACTION_MEANINGS.${action} missing`);
    const old = split(GOLDEN[k]).hint;
    assert.strictEqual(split(now()[k]).hint, old ? `${meaning} ${old}` : meaning);
  });
}
caseEnd();

// Unit cases of the shared layer (assumed API) — CommonJS leaf (no require); every function returns a string:
//   ACTION_MEANINGS {invoke,done,blocked,abort,paused}: one sentence each, ends ".", no "'" / newline.
//   withMeaning(action, hint) -> "<meaning> <hint>" | "<meaning>" (empty hint) | hint (unknown action).
//   formatContract({action, skill, hint, reason, skipHint, wait, extraLines}) -> the 4 lines
//     (NEXT_HINT / REASON single-quoted), then SKIP_HINT=, WAIT=, non-empty extraLines, each only when set.
//   formatAskUser({checkpoint, askId, question, optionsDisplay}) -> workflow-init's ask_user lines.
//   percentEncode(str) = encodeURIComponent.
//   formatRunLine(cmd) -> "RUN=<cmd>\n"; throws when cmd holds \n or \r.
//   formatLines([[key, value], ...]) -> "KEY=value\n" per pair, in order.
const ACTIONS = ["invoke", "done", "blocked", "abort", "paused"];

function load() {
  try { return require(OUTPUT_LAYER); } catch (e) { return assert.fail(`directive-output.js not loadable: ${String(e.message).split("\n")[0]}`); }
}

caseBegin("contract-four-lines", "bin/workflow/lib/directive-output.js");
test("formatContract writes the 4-line contract byte for byte", () => {
  const out = load().formatContract({ action: "invoke", skill: "write-code", hint: "Run /write-code via the Skill tool.", reason: "write_code" });
  assert.strictEqual(out, "ACTION=invoke\nNEXT_SKILL=write-code\nNEXT_HINT='Run /write-code via the Skill tool.'\nREASON='write_code'\n");
});
test("formatContract keeps empty fields as empty values, never 'undefined'", () => {
  const out = load().formatContract({ action: "blocked", reason: "session-id-unresolved" });
  assert.strictEqual(out, "ACTION=blocked\nNEXT_SKILL=\nNEXT_HINT=''\nREASON='session-id-unresolved'\n");
});
caseEnd();

caseBegin("contract-optional-lines", "bin/workflow/lib/directive-output.js");
test("SKIP_HINT, WAIT and extra lines follow the 4 lines in that order", () => {
  const out = load().formatContract({ action: "blocked", hint: "h.", reason: "r", skipHint: "SKIP_X", wait: "pr-merge", extraLines: ["GATE=G", "", "NOTE=n"] });
  assert.strictEqual(out, "ACTION=blocked\nNEXT_SKILL=\nNEXT_HINT='h.'\nREASON='r'\nSKIP_HINT=SKIP_X\nWAIT=pr-merge\nGATE=G\nNOTE=n\n");
});
test("unset optional fields add no line", () => {
  const out = load().formatContract({ action: "done", reason: "workflow-complete", skipHint: "", wait: "", extraLines: [] });
  assert.strictEqual(out, "ACTION=done\nNEXT_SKILL=\nNEXT_HINT=''\nREASON='workflow-complete'\n");
});
caseEnd();

caseBegin("ask-user-percent-encode", "bin/workflow/lib/directive-output.js");
test("formatAskUser matches workflow-init's ask_user lines and encodes QUESTION / OPTIONS_DISPLAY", () => {
  const out = load().formatAskUser({ checkpoint: "/ckpt/b.json", askId: "pick-issue", question: "Which issue? #12 | \"q\" & x\nnext", optionsDisplay: "1: #12|2: doc's" });
  assert.strictEqual(out, "ACTION=ask_user\nCHECKPOINT=/ckpt/b.json\nQUESTION=Which%20issue%3F%20%2312%20%7C%20%22q%22%20%26%20x%0Anext\nASK_ID=pick-issue\nOPTIONS_DISPLAY=1%3A%20%2312%7C2%3A%20doc's\n");
});
test("percentEncode leaves no raw space, pipe or newline", () => {
  assert.strictEqual(load().percentEncode("a b|c\nd\re"), "a%20b%7Cc%0Ad%0De");
});
caseEnd();

caseBegin("run-line", "bin/workflow/lib/directive-output.js");
test("formatRunLine writes one RUN= line", () => {
  assert.strictEqual(load().formatRunLine("git add tests/"), "RUN=git add tests/\n");
});
for (const [label, cmd] of [["LF", "git add tests/\nrm -rf x"], ["CR", "git add tests/\rrm -rf x"]]) {
  test(`formatRunLine refuses a command with an embedded ${label} (no injected second line)`, () => {
    const mod = load();
    assert.throws(() => mod.formatRunLine(cmd));
  });
}
test("formatLines writes KEY=value pairs in order", () => {
  assert.strictEqual(load().formatLines([["ACTION", "done"], ["CHECKPOINT", "/c.json"]]), "ACTION=done\nCHECKPOINT=/c.json\n");
});
caseEnd();

// #3331 (assumed API); both throw on \n or \r, like formatRunLine:
//   formatSteps([text, ...]) -> "STEP=<n> <text>\n" per step, n from 1; "" for no step.
//   formatRunContinueLine(cmd) -> "RUN_CONTINUE=<cmd>\n", a command whose failure does not stop the rest.
function loadFn(name) {
  const fn = load()[name];
  assert.strictEqual(typeof fn, "function", `${name} is not exported`);
  return fn;
}
const BREAKS = [["LF", "\n"], ["CR", "\r"], ["CRLF", "\r\n"]];

caseBegin("steps", "bin/workflow/lib/directive-output.js");
for (const [label, steps, want] of [
  ["one step", ["Read the body."], "STEP=1 Read the body.\n"],
  ["several steps in order", ["b first", "a second", "KEY=v third"], "STEP=1 b first\nSTEP=2 a second\nSTEP=3 KEY=v third\n"],
  ["ten steps with plain numbers", Array.from({ length: 10 }, (_, i) => `s${i + 1}`), "STEP=1 s1\nSTEP=2 s2\nSTEP=3 s3\nSTEP=4 s4\nSTEP=5 s5\nSTEP=6 s6\nSTEP=7 s7\nSTEP=8 s8\nSTEP=9 s9\nSTEP=10 s10\n"],
  ["no step as no line", [], ""],
]) {
  test(`formatSteps writes ${label}`, () => {
    assert.strictEqual(loadFn("formatSteps")(steps), want);
  });
}
for (const [label, br] of BREAKS) {
  test(`formatSteps refuses a step with an embedded ${label}, whichever step holds it`, () => {
    const formatSteps = loadFn("formatSteps");
    assert.throws(() => formatSteps([`one${br}RUN=rm -rf x`, "two"]));
    assert.throws(() => formatSteps(["one", `two${br}`]));
  });
}
caseEnd();

caseBegin("run-continue-line", "bin/workflow/lib/directive-output.js");
test("formatRunContinueLine passes spaces, quotes and backslashes through unchanged", () => {
  const cmd = "node \"C:\\my dir\\it's\\x.js\" --body-file 'a b'";
  assert.strictEqual(loadFn("formatRunContinueLine")(cmd), `RUN_CONTINUE=${cmd}\n`);
});
for (const [label, br] of BREAKS) {
  test(`formatRunContinueLine refuses a command with an embedded ${label}`, () => {
    const formatRunContinueLine = loadFn("formatRunContinueLine");
    assert.throws(() => formatRunContinueLine(`git status${br}rm -rf x`));
  });
}
test("RUN= and RUN_CONTINUE= lines keep the order they were written in", () => {
  const run = loadFn("formatRunLine");
  const cont = loadFn("formatRunContinueLine");
  assert.strictEqual([run("a"), cont("b"), cont("c"), run("d")].join(""), "RUN=a\nRUN_CONTINUE=b\nRUN_CONTINUE=c\nRUN=d\n");
});
caseEnd();

caseBegin("action-meanings","bin/workflow/lib/directive-output.js");
test("ACTION_MEANINGS has exactly one sentence per ACTION kind", () => {
  const m = load().ACTION_MEANINGS;
  assert.deepStrictEqual(Object.keys(m || {}).sort(), ACTIONS.slice().sort());
  for (const a of ACTIONS) {
    assert.strictEqual(typeof m[a], "string", a);
    assert.ok(m[a].trim().length > 0 && m[a].endsWith("."), `${a}: must be a sentence ending in "."`);
    assert.ok(!/['\n\r]/.test(m[a]), `${a}: no single quote or newline (NEXT_HINT is single-quoted, one line)`);
  }
  assert.strictEqual(new Set(ACTIONS.map((a) => m[a])).size, ACTIONS.length, "each kind has its own sentence");
});
test("the paused sentence leaves the REASON-specific resume sentinels to the existing hint", () => {
  const p = load().ACTION_MEANINGS.paused;
  assert.strictEqual(typeof p, "string");
  for (const s of ["WORKFLOW_NEXT_STEP_RESUME", "WORKFLOW_ENFORCE_WORKFLOW_ON"]) assert.ok(!p.includes(s), `paused meaning must not carry ${s}`);
});
caseEnd();

caseBegin("with-meaning-join", "bin/workflow/lib/directive-output.js");
test("withMeaning puts the meaning first, then one space, then the hint", () => {
  const { ACTION_MEANINGS: m, withMeaning } = load();
  for (const a of ACTIONS) {
    assert.ok(typeof m[a] === "string" && m[a].length > 0, `${a}: no meaning`);
    assert.strictEqual(withMeaning(a, "Old hint."), `${m[a]} Old hint.`, a);
    assert.strictEqual(withMeaning(a, ""), m[a], `${a}: empty hint -> meaning only`);
    assert.strictEqual(withMeaning(a, undefined), m[a], `${a}: missing hint -> meaning only`);
  }
});
test("withMeaning leaves the hint alone for an ACTION with no meaning", () => {
  assert.strictEqual(load().withMeaning("ask_user", "keep me"), "keep me");
});
caseEnd();

caseBegin("leaf-and-pure", "bin/workflow/lib/directive-output.js");
test("directive-output.js requires nothing (leaf)", () => {
  let text;
  try { text = fs.readFileSync(OUTPUT_LAYER, "utf8"); } catch (e) { assert.fail(`directive-output.js missing: ${e.code}`); }
  assert.ok(!/\brequire\s*\(/.test(text), "a leaf module has no require()");
});
test("the formatters return strings and write nothing to stdout", () => {
  const mod = load();
  const orig = process.stdout.write;
  let written = "";
  process.stdout.write = (chunk) => { written += String(chunk); return true; };
  let out;
  try {
    out = [mod.formatContract({ action: "done" }), mod.formatAskUser({ checkpoint: "", askId: "", question: "", optionsDisplay: "" }), mod.formatRunLine("x"), mod.formatLines([["A", "b"]])];
  } finally {
    process.stdout.write = orig;
  }
  assert.strictEqual(written, "");
  for (const s of out) assert.strictEqual(typeof s, "string");
});
caseEnd();
