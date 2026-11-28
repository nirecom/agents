"use strict";
// lang-check: ignore — a Japanese particle is test data for the token boundary.
// kebab/camel token exclusion part of tests/bin/feature-2763-glossary-drift-contexts.js (#3169).
// Holds no case markers; the entrypoint wraps each run* in one.
// A whole whitespace token that, edge punctuation trimmed, is 2+ `[a-z0-9]` segments joined by
// single hyphens, or a camelCase token, is left out of the prose scan. Everything else is as before.
// Rows: [name, format, text, [[term, variant]], terms].

const { runTable } = require("./identifier");

const CG = ["confirm gate"];
const ROOT_ID = "AGENTS_MAIN_ROOT";
const code = (comment) => `"use strict";\n${comment}\nmodule.exports = 1;\n`;

const EXCLUDED = [
  ["bare kebab token", "markdown", "the confirm-gate here", [], CG],
  ["kebab token in brackets", "markdown", "the (confirm-gate) here", [], CG],
  ["kebab token in square brackets", "markdown", "the [confirm-gate] here", [], CG],
  ["kebab token before a comma", "markdown", "the confirm-gate, here", [], CG],
  ["kebab token before a period", "markdown", "the confirm-gate. Next", [], CG],
  ["kebab token in double quotes", "markdown", "the \"confirm-gate\" here", [], CG],
  ["kebab token before closing punctuation run", "markdown", "the confirm-gate)? here", [], CG],
  ["kebab token of three segments", "markdown", "the allow-deny-hook here", [], ["allow-deny hook"]],
  ["kebab token with a digit segment", "markdown", "the phase2-gate here", [], ["phase2 gate"]],
  ["kebab token that is a plural", "markdown", "the confirm-gates here", [], CG],
  ["kebab token in a code comment", "code", code("// a mid-line allow-deny-hook here"), [], ["allow-deny hook"]],
  ["camelCase token", "markdown", "the confirmGate here", [], CG],
  ["camelCase plural token", "markdown", "the confirmGates here", [], CG],
  ["camelCase token of a multi-word term", "markdown", "the workflowStep here", [], ["workflow step"]],
  // Markdown emphasis markers are edge punctuation too: the token inside them is still an identifier.
  ["kebab token in bold", "markdown", "the **confirm-gate** here", [], CG],
  ["camelCase token in bold", "markdown", "the **confirmGate** here", [], CG],
  ["kebab token in star italics", "markdown", "the *confirm-gate* here", [], CG],
  ["kebab token in underscore italics", "markdown", "the _confirm-gate_ here", [], CG],
  ["camelCase token in underscore bold", "markdown", "the __confirmGate__ here", [], CG],
  ["kebab token in strikethrough", "markdown", "the ~~confirm-gate~~ here", [], CG],
  ["kebab token in bold italics", "markdown", "the ***confirm-gate*** here", [], CG],
  ["bold kebab token in brackets", "markdown", "the (**confirm-gate**) here", [], CG],
  ["bracketed kebab token in bold", "markdown", "the **(confirm-gate)** here", [], CG],
  ["bold kebab token before a period", "markdown", "the **confirm-gate**. Next", [], CG],
  ["bold kebab token with a colon inside", "markdown", "the **confirm-gate:** here", [], CG],
  ["kebab token closing a bold run", "markdown", "**the confirm-gate** here", [], CG],
  ["kebab token opening a bold run", "markdown", "the **confirm-gate value** here", [], CG],
  ["kebab token after an unclosed star", "markdown", "the *confirm-gate here", [], CG],
  ["bold kebab token in a code comment", "code", code("// a mid-line **confirm-gate** here"), [], CG],
];

const STILL_DRIFT = [
  ["capitalised hyphenated token", "markdown", "the Confirm-Gate here", [["confirm gate", "Confirm-Gate"]], CG],
  ["Self-Review shape", "markdown", "the Self-Review here", [["self review", "Self-Review"]], ["self review"]],
  ["one capital segment", "markdown", "the confirm-Gate here", [["confirm gate", "confirm-Gate"]], CG],
  ["kebab glued to a Japanese particle", "markdown", "confirm-gateを確認する", [["confirm gate", "confirm-gate"]], CG],
  ["kebab glued to a possessive", "markdown", "the confirm-gate's value", [["confirm gate", "confirm-gate"]], CG],
  ["merged prose variant", "markdown", "the confirmgate here", [["confirm gate", "confirmgate"]], CG],
  ["mid-sentence case prose variant", "markdown", "the Confirm gate here", [["confirm gate", "Confirm gate"]], CG],
  ["kebab next to a prose variant on one line", "markdown", "the confirm-gate and the Confirm gate here",
    [["confirm gate", "Confirm gate"]], CG],
  ["capitalised hyphenated token in bold", "markdown", "the **Confirm-Gate** here", [["confirm gate", "Confirm-Gate"]], CG],
  ["one capital segment in bold", "markdown", "the **confirm-Gate** here", [["confirm gate", "confirm-Gate"]], CG],
  ["PascalCase token in bold", "markdown", "the **WorkFlow** here", [["workflow", "WorkFlow"]], ["workflow", "work flow"]],
  ["merged prose variant in bold", "markdown", "the **confirmgate** here", [["confirm gate", "confirmgate"]], CG],
  ["mid-sentence case prose variant in bold", "markdown", "the **Confirm gate** here", [["confirm gate", "Confirm gate"]], CG],
];

// Shapes outside the kebab boundary: they keep today's result (none of them is a finding today).
const UNCHANGED = [
  ["double hyphen", "markdown", "the confirm--gate here", [], CG],
  ["leading hyphen", "markdown", "the -confirm-gate here", [], CG],
  ["trailing hyphen", "markdown", "the confirm-gate- here", [], CG],
  ["code-span identifier drift", "markdown", "set `AGENT_MAIN_ROOT` here", [[ROOT_ID, "AGENT_MAIN_ROOT"]], [ROOT_ID]],
  ["snake_case of a plain term", "markdown", "the confirm_gate here", [], CG],
  ["snake_case word-form drift of an identifier", "markdown", "set AGENT_MAIN_ROOT here", [[ROOT_ID, "AGENT_MAIN_ROOT"]], [ROOT_ID]],
  ["path-shaped token", "markdown", "see hooks/confirm-gate.js here", [], CG],
  ["kebab in a code span", "markdown", "the `confirm-gate` here", [], CG],
  // `_` is a word character to the matcher, so an underscore-wrapped token is no finding today.
  ["capitalised hyphenated token in underscore italics", "markdown", "the _Confirm-Gate_ here", [], CG],
  ["snake_case of a plain term in bold", "markdown", "the **confirm_gate** here", [], CG],
  ["snake_case word-form drift of an identifier in bold", "markdown", "set **AGENT_MAIN_ROOT** here", [[ROOT_ID, "AGENT_MAIN_ROOT"]], [ROOT_ID]],
  ["path-shaped token in bold", "markdown", "see **hooks/confirm-gate.js** here", [], CG],
  ["kebab code span in bold", "markdown", "the **`confirm-gate`** here", [], CG],
  ["emphasis inside a kebab token", "markdown", "the confirm-**gate** here", [], CG],
  ["emphasis markers alone", "markdown", "the ** here", [], CG],
];

function run(F) {
  runTable(F, "kebab/camel excluded", EXCLUDED);
  runTable(F, "kebab/camel still drift", STILL_DRIFT);
  runTable(F, "kebab/camel unchanged", UNCHANGED);
}

// A long hyphen run stays linear: the token test must not backtrack over it. N is the segment
// count of a 40,000-character token: today's scan takes ~0.5 s on it, so a quadratic token test
// (1.6e9 steps) is what crosses LIMIT_MS, not the existing prose scan.
const LIMIT_MS = 2000;
const N = 20000;
// MARK_N: today's scan takes ~20 ms on it, while a backtracking `[*_~]+$` strip takes 5-10 s.
const MARK_N = 150000;
function runPerf(F) {
  const drift = F.mod("bin/lib/glossary-drift.js");
  if (!drift) return;
  const inputs = [
    ["a long kebab token", `the ${"a-".repeat(N)}a here`],
    ["a long run of hyphens", `the ${"-".repeat(N)} here`],
    ["a long kebab token ending in a capital", `the ${"a-".repeat(N)}A here`],
  ];
  for (const ch of ["*", "_", "~"]) {
    inputs.push([`a long run of ${ch} before a letter`, `the ${ch.repeat(MARK_N)}a here`]);
    inputs.push([`a long run of ${ch} between letters`, `the a${ch.repeat(MARK_N)}b here`]);
  }
  for (const [name, text] of inputs) {
    const start = Date.now();
    let got;
    try {
      got = drift.findDrift(text, "markdown", CG);
    } catch (e) {
      got = `threw ${e && e.message}`;
    }
    const took = Date.now() - start;
    F.check(`kebab/camel perf ${name}: no finding within ${LIMIT_MS} ms`,
      Array.isArray(got) && got.length === 0 && took < LIMIT_MS, `took=${took}ms got=${JSON.stringify(got).slice(0, 200)}`);
  }
}

// CLI acceptance: an excluded kebab token and a remaining prose variant -> only the latter is reported.
function runAcceptance(F) {
  const repo = F.mkRepo("kc-cli");
  const sid = F.newSid("kc-cli");
  const text = "# Plan\n\n## Approach\n\nMid-line the glossary-drift token here.\nMid-line the **glossary-drift** bold token here.\nMid-line the Glossary Drift prose here.\n";
  F.writePlan(sid, "outline", text);
  F.seedAt(sid, "outline", repo);
  const r = F.drift(sid, "outline", repo, false);
  const found = F.driftLines(r.all);
  const line = text.split("\n").findIndex((l) => l.includes("Glossary Drift prose")) + 1;
  F.check("kebab/camel acceptance: exit 1 with exactly one DRIFT, the prose variant",
    F.reached(r) && r.code === 1 && found.length === 1 && found[0].variant === "Glossary Drift" &&
    found[0].term === F.TERM && found[0].line === line, `code=${r.code} ${r.all}`);
}

module.exports = { run, runPerf, runAcceptance };
