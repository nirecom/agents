#!/usr/bin/env node
"use strict";
// Tests: bin/check-upstream-copy, skills/make-detail-plan/SKILL.md, skills/make-outline-plan/SKILL.md, skills/_shared/no-upstream-copy.md
// Tags: TL2, bin, plan-copy, no-upstream-copy, table-driven, feature-3077, scope:issue-specific
// #3077 S11: bin/check-upstream-copy --plan <file> --upstream <file>... detects a draft line that
// copies upstream text (conditions a / b / c after normalization, code-point lengths), prints the
// section and the line on stderr and exits 1; exits 0 otherwise. The two plan skills call it before
// the review round, and the accept-unfixed exit is the upstream-copy.accept-unfixed dialog.
// TL3 gap: a live make-outline-plan / make-detail-plan run that re-delegates on a detection.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3077cuc-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const ROOT = path.join(__dirname, "..", "..");
const CLI = path.join(ROOT, "bin", "check-upstream-copy");
const MOP = path.join(ROOT, "skills", "make-outline-plan", "SKILL.md");
const MDP = path.join(ROOT, "skills", "make-detail-plan", "SKILL.md");
const NUC = path.join(ROOT, "skills", "_shared", "no-upstream-copy.md");
let seq = 0;

// An intent-like file with one `## Goal` section.
function upstreamFile(body) {
  const f = path.join(TMP, `up-${++seq}.md`);
  fs.writeFileSync(f, `# Intent\n\n## Goal\n\n${body}\n`);
  return f;
}
// An outline-like draft with one H2 <section>.
function draftFile(section, body) {
  const f = path.join(TMP, `draft-${++seq}.md`);
  fs.writeFileSync(f, `# Outline\n\n## ${section}\n\n${body}\n`);
  return f;
}
function runCli(...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: TMP, encoding: "utf8", timeout: 60000, windowsHide: true });
  return { rc: r.status, out: r.stdout || "", err: r.stderr || "" };
}
const cliPresent = () => fs.existsSync(CLI);
function wantDetect(r, section, frag) {
  assert.ok(r.rc === 1 && r.err.includes(section) && r.err.includes(frag),
    `want exit 1 with '${section}' and '${frag}' on stderr; rc=${r.rc} err=${r.err.slice(0, 300)}`);
}
const wantClean = (r) => assert.equal(r.rc, 0, `want exit 0; rc=${r.rc} err=${r.err.slice(0, 300)}`);
// The CLI exists and refused the call: not 0 (clean), not 1 (detection), not 127 (not found).
function wantError(r) {
  assert.ok(cliPresent() && r.rc !== null && r.rc !== 0 && r.rc !== 1 && r.rc !== 127,
    `want the CLI present and an exit other than 0, 1 and 127; present=${cliPresent()} rc=${r.rc}`);
}
// The lines under one H2 up to the next H2.
function sectionBody(file, heading) {
  const out = [];
  let on = false;
  for (const l of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (l === heading) { on = true; continue; }
    if (/^## /.test(l)) on = false;
    if (on) out.push(l);
  }
  return out;
}
// The first 1-based line number containing <needle> (or matching a RegExp), or 0.
function lineNo(file, needle) {
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  const i = lines.findIndex((l) => (needle instanceof RegExp ? needle.test(l) : l.includes(needle)));
  return i + 1;
}

// Japanese fixture text is functional data, built from code points so the source stays English:
// 15 / 14 / 5 hiragana, the plan-language lead and tail words, the sentence mark, the reference word.
const cp = (...xs) => String.fromCodePoint(...xs);
const KANA15 = cp(0x3042, 0x3044, 0x3046, 0x3048, 0x304a, 0x304b, 0x304d, 0x304f, 0x3051, 0x3053, 0x3055, 0x3057, 0x3059, 0x305b, 0x305d);
const KANA14 = cp(0x3042, 0x3044, 0x3046, 0x3048, 0x304a, 0x304b, 0x304d, 0x304f, 0x3051, 0x3053, 0x3055, 0x3057, 0x3059, 0x305b);
const KANA5 = cp(0x3042, 0x3044, 0x3046, 0x3048, 0x304a);
const LEAD = cp(0x65b9, 0x91dd);
const TAIL = cp(0x3092, 0x63a1, 0x308b);
const MARU = cp(0x3002);
const PRIOR = cp(0x524d, 0x6587, 0x306f, 0x3053, 0x3053, 0x3067, 0x7d42, 0x308f, 0x308b);
const OTHER = cp(0x5225, 0x306e, 0x6587, 0x8108, 0x3067);
const REF = cp(0x53c2, 0x7167);
const [LQ, RQ] = [cp(0xab), cp(0xbb)];

// Columns: name, upstream body, draft section, draft body, want (1 detect, 0 clean), stderr fragment.
// 15 code points is the boundary: a(15)=detect, a(14)=clean.
const TABLE = [
  // condition (a): an upstream line of 15+ code points inside a draft line
  ["a-ascii-15cp-inside-line", "- abcdefghijklmno", "Adopted approach", "We plan: abcdefghijklmno here.", 1, "abcdefghijklmno"],
  ["a-ascii-14cp-inside-line-clean", "- abcdefghijklmn", "Adopted approach", "We plan: abcdefghijklmn here.", 0, ""],
  ["a-ja-15cp-inside-line", `- ${KANA15}`, "Adopted approach", `${LEAD}: ${KANA15} ${TAIL}`, 1, KANA5],
  ["a-ja-14cp-inside-line-clean", `- ${KANA14}`, "Adopted approach", `${LEAD}: ${KANA14} ${TAIL}`, 0, ""],
  ["a-ja-sentence-split-on-maru", `${PRIOR}${MARU}${KANA15}${MARU}`, "Adopted approach", `${OTHER} ${KANA15}${MARU}`, 1, KANA5],
  ["a-en-sentence-split-on-period", "Short lead. the reviewer reads every line.", "Delivery plan", "Note that the reviewer reads every line. And more", 1, "reviewer reads"],
  ["a-normalized-bullet-bold-spaces", "-   **keep   the   ledger**   append only", "Adopted approach", "1.  Then keep  the ledger append only today", 1, "ledger"],
  ["a-star-bullet-draft", "- the ledger stays append only", "Adopted approach", "* the ledger stays append only", 1, "ledger stays"],
  // condition (b): two or more consecutive short upstream bullets on consecutive draft lines, same order
  ["b-two-short-bullets-in-order", "- alpha one\n- beta two\n- gamma three", "Adopted approach", "- alpha one\n- beta two", 1, "alpha one"],
  ["b-two-short-bullets-inside-longer-lines", "- alpha one\n- beta two", "Adopted approach", "- alpha one later\n- beta two later", 1, "alpha one"],
  ["b-reverse-order-clean", "- alpha one\n- beta two", "Adopted approach", "- beta two later\n- alpha one later", 0, ""],
  ["b-not-consecutive-clean", "- alpha one\n- beta two", "Adopted approach", "- alpha one later\nunrelated filler sentence\n- beta two later", 0, ""],
  // condition (c): one short upstream item equals a whole draft line
  ["c-short-item-whole-line", "- alpha one\n- beta two", "Adopted approach", "Intro line about the plan\n- alpha one\nClosing line about the plan", 1, "alpha one"],
  ["c-ja-14cp-whole-line", `- ${KANA14}`, "Adopted approach", KANA14, 1, KANA5],
  ["c-short-item-inside-longer-line-clean", "- alpha one", "Adopted approach", "we keep alpha one as is", 0, ""],
  ["c-section-reference-line-excluded", `- ${REF} \`## Goal\``, "Adopted approach", `${REF} \`## Goal\``, 0, ""],
  // exclusions
  ["excl-issues-section", "- abcdefghijklmnopqrst", "Issues", "- abcdefghijklmnopqrst", 0, ""],
  ["excl-upstream-objections-section", "- abcdefghijklmnopqrst", "Upstream objections", `O1. source: intent ; section: ## Goal ; quote: ${LQ}abcdefghijklmnopqrst${RQ} ; defect: d ; reason: r`, 0, ""],
  ["excl-heading-line", "- abcdefghijklmnopqrst", "Adopted approach", "### abcdefghijklmnopqrst\n\nOwn text.", 0, ""],
  ["excl-table-separator-row", "|---|---|---|---|", "Adopted approach", "| a | b | c | d |\n|---|---|---|---|", 0, ""],
  ["excl-path-only-line", "- skills/_shared/no-upstream-copy.md", "Adopted approach", "- skills/_shared/no-upstream-copy.md", 0, ""],
  ["excl-identifier-only-line", "- `hooks/lib/plan-schema.js`", "Adopted approach", "`hooks/lib/plan-schema.js`", 0, ""],
  // nothing copied
  ["clean-unrelated-text", "- the user wants faster reviews overall", "Adopted approach", "Split the checker into two passes.", 0, ""],
];

caseBegin("detection-conditions-table", "bin/check-upstream-copy");
test("fixture premise: the code-point kana hold 15, 14 and 5 code points", () => {
  assert.deepEqual([KANA15, KANA14, KANA5].map((s) => [...s].length), [15, 14, 5]);
  assert.ok(KANA15.startsWith(KANA14) && KANA14.startsWith(KANA5));
});
for (const [name, up, sec, draft, want, frag] of TABLE) {
  test(name, () => {
    const r = runCli("--plan", draftFile(sec, draft), "--upstream", upstreamFile(up));
    if (want === 1) wantDetect(r, sec, frag); else wantClean(r);
  });
}
caseEnd();

caseBegin("multiple-upstream-files", "bin/check-upstream-copy");
test("multiple-upstream-files", async (t) => {
  const u1 = upstreamFile("- the intent sentence that must not be copied");
  const u2 = path.join(TMP, "up-outline.md");
  fs.writeFileSync(u2, "# Outline\n\n## Adopted approach\n\n- the outline sentence that must not be copied\n");
  await t.test("a copy of the second upstream file is detected", () => {
    wantDetect(runCli("--plan", draftFile("Steps", "- the outline sentence that must not be copied"), "--upstream", u1, u2), "Steps", "outline sentence");
  });
  await t.test("a copy of the first upstream file is detected", () => {
    wantDetect(runCli("--plan", draftFile("Steps", "- the intent sentence that must not be copied"), "--upstream", u1, u2), "Steps", "intent sentence");
  });
  await t.test("no copy from either upstream file: exit 0", () => {
    wantClean(runCli("--plan", draftFile("Steps", "- a step neither upstream file holds"), "--upstream", u1, u2));
  });
});
caseEnd();

caseBegin("usage-errors", "bin/check-upstream-copy");
test("usage-errors", async (t) => {
  const u = upstreamFile("- some upstream line of enough length");
  const d = draftFile("Adopted approach", "Own text only.");
  await t.test("no arguments: non-zero", () => wantError(runCli()));
  await t.test("--plan without --upstream: non-zero", () => wantError(runCli("--plan", d)));
  await t.test("--upstream without --plan: non-zero", () => wantError(runCli("--upstream", u)));
  await t.test("missing plan file: non-zero", () => wantError(runCli("--plan", path.join(TMP, "no-such-draft.md"), "--upstream", u)));
  await t.test("missing upstream file: non-zero", () => wantError(runCli("--plan", d, "--upstream", path.join(TMP, "no-such-upstream.md"))));
});
caseEnd();

caseBegin("accepted-lines-are-dropped", "bin/check-upstream-copy");
test("accepted-lines-are-dropped", async (t) => {
  const u = upstreamFile("- first copied upstream sentence here\n- second copied upstream sentence here");
  const d = draftFile("Adopted approach", "- first copied upstream sentence here\nOwn text in between.\n- second copied upstream sentence here");
  const acc = (name, lines) => { const f = path.join(TMP, name); fs.writeFileSync(f, lines.map((l) => `${l}\n`).join("")); return f; };
  const one = acc("accept-one.txt", ["- first copied upstream sentence here"]);
  const both = acc("accept-both.txt", ["- first copied upstream sentence here", "- second copied upstream sentence here"]);
  const other = acc("accept-other.txt", ["- an unrelated accepted line"]);
  await t.test("control: both copied lines are detected without --accept", () => {
    wantDetect(runCli("--plan", d, "--upstream", u), "Adopted approach", "second copied");
  });
  await t.test("every copied line accepted: exit 0", () => wantClean(runCli("--plan", d, "--upstream", u, "--accept", both)));
  await t.test("one line accepted: only the other line is reported", () => {
    const r = runCli("--plan", d, "--upstream", u, "--accept", one);
    assert.ok(r.rc === 1 && r.err.includes("second copied") && !r.err.includes("first copied"), `rc=${r.rc} err=${r.err.slice(0, 300)}`);
  });
  await t.test("an accept file naming another line changes nothing", () => {
    wantDetect(runCli("--plan", d, "--upstream", u, "--accept", other), "Adopted approach", "first copied");
  });
});
caseEnd();

caseBegin("read-only-and-idempotent", "bin/check-upstream-copy");
test("read-only-and-idempotent", async (t) => {
  const u = upstreamFile("- the sentence that is copied twice over");
  const d = draftFile("Adopted approach", "- the sentence that is copied twice over");
  const beforeD = fs.readFileSync(d, "utf8");
  const beforeU = fs.readFileSync(u, "utf8");
  const r1 = runCli("--plan", d, "--upstream", u);
  const r2 = runCli("--plan", d, "--upstream", u);
  await t.test("two runs: same exit 1 and same report", () => {
    assert.ok(r1.rc === 1 && r2.rc === 1 && r1.err === r2.err, `rc1=${r1.rc} rc2=${r2.rc}`);
  });
  await t.test("plan and upstream files are left unchanged", () => {
    assert.ok(cliPresent(), "present=n");
    assert.equal(fs.readFileSync(d, "utf8"), beforeD);
    assert.equal(fs.readFileSync(u, "utf8"), beforeU);
  });
});
caseEnd();

caseBegin("outline-skill-calls-check-after-mop3-assemble", "skills/make-outline-plan/SKILL.md");
test("check-upstream-copy runs after the MOP-3 assemble and before the MOP-5 review loop", () => {
  const check = lineNo(MOP, "check-upstream-copy");
  const assemble = lineNo(MOP, "assemble-mandatory.sh");
  const mop5 = lineNo(MOP, /^MOP-5\./);
  assert.ok(check > 0 && check > assemble && check < mop5, `check=${check} assemble=${assemble} mop5=${mop5 || "none"}`);
});
caseEnd();

caseBegin("detail-skill-calls-check-before-mdp5-review", "skills/make-detail-plan/SKILL.md");
test("check-upstream-copy runs after the MDP-4 draft and before the MDP-5 review wrapper", () => {
  const check = lineNo(MDP, "check-upstream-copy");
  const mdp4 = lineNo(MDP, "### MDP-4 ");
  const review = lineNo(MDP, "run-codex-review-loop.sh");
  assert.ok(check > 0 && check > mdp4 && check < review, `check=${check} mdp4=${mdp4} review=${review}`);
});
caseEnd();

const namesDialog = (lines) => lines.some((l) => l.includes("mid-round") && l.includes("upstream-copy.accept-unfixed"));

caseBegin("outline-rules-mid-round-exception-names-dialog", "skills/make-outline-plan/SKILL.md");
test("make-outline-plan Rules: the mid-round exception names upstream-copy.accept-unfixed", () => {
  assert.ok(namesDialog(sectionBody(MOP, "## Rules")));
});
caseEnd();

caseBegin("detail-rules-mid-round-exception-names-dialog", "skills/make-detail-plan/SKILL.md");
test("make-detail-plan Rules: the mid-round exception names upstream-copy.accept-unfixed", () => {
  assert.ok(namesDialog(sectionBody(MDP, "## Rules")));
});
caseEnd();

caseBegin("no-upstream-copy-exit-names-dialog", "skills/_shared/no-upstream-copy.md");
test("no-upstream-copy.md ## Exit names upstream-copy.accept-unfixed", () => {
  assert.ok(sectionBody(NUC, "## Exit").some((l) => l.includes("upstream-copy.accept-unfixed")));
});
caseEnd();
