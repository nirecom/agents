"use strict";
// tests/hooks/feature-3056-pm-level-output-budget.js
// Tests: hooks/lib/hook-output-budget.js, hooks/session-start.js, hooks/post-compact.js, hooks/lib/pm-instructions/inject.js, hooks/lib/pm-instructions/render.js, hooks/lib/qcd-kpi/inject.js, hooks/lib/user-instructions.js
// Tags: TL2, scope:issue-specific, pm-instructions, pm-level, hook-output-budget, issue-3056, qcd-kpi, issue-3228
// #3056 T2-T5: in a PM session the whole session-start / post-compact hook output stays within 8192 bytes. The budget
// goes anchor + head + non-PM blocks first, then the PM block's minimal form, then user-instructions (min(4096, rest)),
// then the rest of the PM block (QCD-KPI rest -> PML2 delta -> body lines, the cut tail replaced by one pointer line);
// still over 8192, an over-budget marker goes in as line 3, right after the fixed anchor lines.
// TL3 gap: a real Claude Code host delivering additionalContext after /compact (and its 10,000-character spill to a
// file with a 2,000-character preview) is not exercised here; mitigated by the plan's Step 8 E2E.
// The #3228 p3-10 PML2 floor / margin cases live in feature-3056-pm-level/pml2-p3-cases.js.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-budget-"));
const savedCwd = process.cwd();
process.chdir(TMP);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-top");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); restore(); });

const B = require(path.join(__dirname, "feature-3056-pm-level", "budget-world.js"));
const { W8, LIMIT, POINTER, OVER_RE, H, bytes, sectionLines, bigLedgerSpec, ledgerRows, pmBlock, brief } = B;
const X = B.make(TMP);
after(() => X.cleanup());
const lib = (rel) => {
  const f = path.join(W8.ROOT, rel);
  if (!fs.existsSync(f)) throw new Error(`cannot load ${rel}: the module does not exist`);
  return require(f);
};
const PM_BODY = sectionLines("PM session", "Session start");
const DELTA = sectionLines("PML2 delta", "Session start");
const HARD_IDS = bigLedgerSpec().filter((r) => r[1] === "HARD").map((r) => r[0]);
const HOOKS = [["session-start.js", "SessionStart"], ["post-compact.js", "PostCompact"]];

// The outline's test fixture: 8 issues, a PML2 all=yes mark with exclusions, a QCD-KPI block at its 2048 cap,
// user-instructions over its 4096 cap and a representative PM inbox (3 notices). #3228: 10 live workflow sessions plus
// the PM itself in the sessions dir, plus 10 unclaimed fixer reservations, give the widest census header (two-digit
// workflow and reserved counts, max=7 so the floor 0).
const big = X.scenario({ level: "pml2", issues: 8, ledger: bigLedgerSpec(), ui: 5000, inbox: 3, sessions: 10, reservations: 10 });
const BIG_HEADER = "[qcd-kpi qcd_max_fixer_sessions=0 max=7 workflow=10 pm=1 reserved=10]";
// The representative PML1 fixture: 4 issues, no ledger (one no-ledger line), no user-instructions.
const rep = X.scenario({ level: "pml1", issues: 4, ledger: null, ui: 0, inbox: 0 });
// An unbounded head block: 45 inbox notices push the head past 2,000 characters and the whole past 8192.
const flood = X.scenario({ level: "pml2", issues: 8, ledger: bigLedgerSpec(), ui: 5000, inbox: 45 });

caseBegin("pm-level-budget-module", "hooks/lib/hook-output-budget.js");
test("U1 hook-output-budget.js owns the 8192 limit and render.js reads it from there", () => {
  const m = lib("hooks/lib/hook-output-budget.js");
  assert.strictEqual(m.HOOK_OUTPUT_MAX_BYTES, LIMIT);
  assert.strictEqual(typeof m.assembleWithinBudget, "function");
  assert.strictEqual(lib("hooks/lib/pm-instructions/render.js").MAX_BYTES, m.HOOK_OUTPUT_MAX_BYTES);
});
caseEnd();

caseBegin("pm-level-budget-hook-total", "hooks/session-start.js");
for (const [file, event] of HOOKS) {
  test(`T2 ${file}: the outline fixture's whole hook output is at most 8192 bytes`, () => {
    const r = X.hook(big, file, event);
    assert.strictEqual(r.code, 0, brief(r));
    assert.ok(r.ctx.includes(H("pml2")), `no PML2 PM block: ${brief(r)}`);
    assert.ok(bytes(r.ctx) <= LIMIT, `${bytes(r.ctx)} bytes > ${LIMIT}`);
  });
}
caseEnd();

// The outline fixture after /compact while planning with PLAN_LANG=japanese: the PLAN_LANG line counts toward the budget.
const planning = X.scenario({ level: "pml2", issues: 8, ledger: bigLedgerSpec(), ui: 5000, inbox: 3, planLang: "japanese" });
caseBegin("pm-level-budget-plan-lang", "hooks/post-compact.js");
test("T2 post-compact.js while planning with PLAN_LANG=japanese: the whole output, PLAN_LANG line included, is at most 8192 bytes", () => {
  const PLAN_LINE = require(path.join(X.COPY, "hooks", "lib", "lang-directive.js")).renderDirective("PLAN_LANG", "japanese");
  assert.ok(typeof PLAN_LINE === "string" && PLAN_LINE.length > 0, `no PLAN_LANG directive text: ${PLAN_LINE}`);
  const r = X.hook(planning, "post-compact.js", "PostCompact");
  assert.strictEqual(r.code, 0, brief(r));
  assert.strictEqual(r.ctx.split(PLAN_LINE).length - 1, 1, `the PLAN_LANG line is not there exactly once: ${brief(r)}`);
  assert.ok(bytes(r.ctx) <= LIMIT, `${bytes(r.ctx)} bytes > ${LIMIT}`);
  const b = pmBlock(r.ctx).split("\n");
  assert.strictEqual(b[0], H("pml2"), brief(r));
  assert.ok(b.some((l) => l.startsWith("Source: ")) && b.includes(POINTER), `PM block not in its minimal form: ${b.join("\n").slice(0, 600)}`);
});
caseEnd();

// The outline fixture with a multibyte user-instructions.md: 2,000 copies of a 3-byte character (6,000 bytes).
const multibyte = X.scenario({ level: "pml2", issues: 8, ledger: bigLedgerSpec(), ui: 6000, uiKind: "ja", inbox: 3 });
caseBegin("pm-level-budget-multibyte", "hooks/lib/user-instructions.js");
for (const [file, event] of HOOKS) {
  test(`T5 ${file}: a multibyte user-instructions.md is cut on a character boundary within the 8192-byte whole`, () => {
    const r = X.hook(multibyte, file, event);
    assert.strictEqual(r.code, 0, brief(r));
    assert.ok(r.ctx.includes(String.fromCodePoint(0x3042)), `the multibyte text never reached the output: ${brief(r)}`);
    assert.ok(!r.ctx.includes("�"), "a character was split (U+FFFD in the output)");
    const u = r.lines.indexOf("[user-instructions]");
    assert.ok(u >= 0, "user-instructions silently dropped");
    assert.ok(r.lines.slice(u + 1).some((l) => /^\[user-instructions truncated at \d+ bytes\]$/.test(l)), `no cut mark: ${JSON.stringify(r.lines.slice(u, u + 3)).slice(0, 300)}`);
    assert.ok(bytes(r.ctx) <= LIMIT, `${bytes(r.ctx)} bytes > ${LIMIT}`);
  });
}
caseEnd();

caseBegin("pm-level-budget-minimal-form", "hooks/post-compact.js");
for (const [file, event] of HOOKS) {
  test(`T3 ${file}: a cut PM block keeps its minimal form, the HARD QCD-KPI lines and the exact pointer line`, () => {
    const r = X.hook(big, file, event);
    const b = pmBlock(r.ctx);
    const lines = b.split("\n");
    assert.strictEqual(lines[0], H("pml2"), brief(r));
    assert.ok(lines.some((l) => l.startsWith(`PM ${big.name} (id ${big.id}); assigned issues: `)), `no facts line: ${b.slice(0, 400)}`);
    assert.ok(lines.includes("PML2 record: repos=- all=yes excluded=o/q,o/x; check one repo with `bin/pm-state pml2 --repo <repo>`"), "no scope fact");
    assert.ok(lines.some((l) => l.startsWith("Source: ")), "no Source line");
    assert.ok(lines.some((l) => l.startsWith("[qcd-kpi qcd_max_fixer_sessions=")), `the QCD-KPI block (census header) was dropped: ${b.slice(-600)}`);
    assert.ok(lines.includes(BIG_HEADER), `not the widest census header ${BIG_HEADER}: ${lines.filter((l) => l.startsWith("[qcd-kpi")).join(" | ")}`);
    assert.ok(bytes(r.ctx) <= LIMIT, `${bytes(r.ctx)} bytes > ${LIMIT} with the census header`);
    assert.ok(!b.includes("QCD_MAX_SESSIONS"), b.slice(-600));
    for (const id of HARD_IDS) assert.ok(lines.some((l) => l.startsWith(`${id} HARD `)), `HARD line ${id} missing`);
    assert.ok(lines.includes(POINTER), `no pointer line: ${b.slice(-600)}`);
    assert.ok(r.lines.includes("[user-instructions]"), "user-instructions silently dropped");
  });
  test(`T4 ${file}: the PML2 delta survives the cut (every delta line is in the PM block)`, () => {
    const b = pmBlock(X.hook(big, file, event).ctx);
    for (const l of DELTA) assert.ok(b.includes(l), `PML2 delta line cut: ${l.slice(0, 120)}`);
  });
  test(`T4 ${file}: the representative PML1 fixture is not cut (no pointer, no marker, the last body line kept)`, () => {
    const r = X.hook(rep, file, event);
    assert.strictEqual(r.code, 0, brief(r));
    const b = pmBlock(r.ctx);
    assert.ok(b.startsWith(H("pml1")), brief(r));
    assert.ok(!r.lines.includes(POINTER), "pointer line in an uncut output");
    assert.ok(!r.lines.some((l) => OVER_RE.test(l)), "over-budget marker in an uncut output");
    assert.ok(b.includes(PM_BODY[PM_BODY.length - 1]), "the last PM session body line is missing");
    assert.ok(b.includes("no QCD-KPI ledger ("), "the no-ledger line is missing");
  });
}
caseEnd();

caseBegin("pm-level-budget-overflow", "hooks/session-start.js");
test("T5 session-start with an oversized inbox: the marker is line 3 within the first 2,000 characters, PM block minimal, non-PM blocks whole, user-instructions header + cut mark only", () => {
  const r = X.hook(flood, "session-start.js", "SessionStart");
  assert.strictEqual(r.code, 0, brief(r));
  const m = OVER_RE.exec(r.lines[2] || "");
  assert.ok(m, `line 3 is not the over-budget marker: ${JSON.stringify(r.lines.slice(0, 4)).slice(0, 400)}`);
  assert.ok(Number(m[1]) > LIMIT, `marker counts ${m[1]} bytes`);
  assert.ok(r.ctx.slice(0, 2000).includes(r.lines[2]), "the marker is outside the 2,000-character preview");
  for (const n of B.notices(45)) assert.ok(r.ctx.includes(`became the PML2 of ${n.repos[0]} at=${n.at}`), `inbox line cut: ${n.id}`);
  const b = pmBlock(r.ctx).split("\n");
  assert.strictEqual(b[0], H("pml2"));
  assert.ok(b.some((l) => l.startsWith("Source: ")) && b.includes(POINTER), `PM block not in its minimal form: ${b.join("\n").slice(0, 600)}`);
  assert.ok(!b.includes(PM_BODY[0]), "the PM block kept body lines past its minimal form");
  const u = r.lines.indexOf("[user-instructions]");
  assert.ok(u >= 0, "user-instructions silently dropped");
  assert.ok(/^\[user-instructions truncated at \d+ bytes\]$/.test(r.lines[u + 1] || ""), `not header + cut mark: ${JSON.stringify(r.lines.slice(u, u + 3))}`);
});
caseEnd();

caseBegin("pm-level-budget-qcd-kpi", "hooks/lib/qcd-kpi/inject.js");
test("T3 renderQcdKpiBlock(now, {maxBytes}): SOFT lines drop before HARD ones and the drop count stays", () => {
  const dir = path.join(TMP, "qcd-unit");
  fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
  const spec = [];
  for (let i = 0; i < 10; i++) spec.push([`kpi-soft-u${i}`, "SOFT", i]);
  for (let i = 0; i < 5; i++) spec.push([`kpi-hard-u${i}`, "HARD", 10 + i]);
  fs.writeFileSync(path.join(dir, "logs", "qcd-kpi-ledger.jsonl"), ledgerRows(spec).map((x) => JSON.stringify(x)).join("\n") + "\n");
  const saved = process.env.AGENTS_STATE_DIR;
  process.env.AGENTS_STATE_DIR = dir;
  try {
    const q = lib("hooks/lib/qcd-kpi/inject.js");
    const full = q.renderQcdKpiBlock(new Date());
    assert.ok(full && full.split("\n").length === 16, `the uncut block has every row: ${String(full).slice(0, 200)}`);
    const cut = q.renderQcdKpiBlock(new Date(), { maxBytes: 800 });
    const lines = String(cut).split("\n");
    assert.ok(bytes(cut) <= 800, `${bytes(cut)} bytes > 800`);
    for (let i = 0; i < 5; i++) assert.ok(lines.some((l) => l.startsWith(`kpi-hard-u${i} HARD `)), `HARD kpi-hard-u${i} dropped`);
    assert.match(lines[lines.length - 1], /^\(\d+ more broken lines dropped\)$/);
  } finally {
    if (saved === undefined) delete process.env.AGENTS_STATE_DIR; else process.env.AGENTS_STATE_DIR = saved;
  }
});
caseEnd();

caseBegin("pm-level-budget-user-instructions", "hooks/lib/user-instructions.js");
test("T5 getUserInstructionsInjection({maxBytes}) cuts at the given budget; no argument keeps the 4096 cap", () => {
  X.setUi(5000);
  const f = path.join(X.COPY, "hooks", "lib", "user-instructions.js");
  delete require.cache[require.resolve(f)];
  const u = require(f);
  const plain = u.getUserInstructionsInjection().split("\n");
  assert.strictEqual(plain[plain.length - 1], "[user-instructions truncated at 4096 bytes]");
  const cut = u.getUserInstructionsInjection({ maxBytes: 1000 }).split("\n");
  assert.strictEqual(cut[cut.length - 1], "[user-instructions truncated at 1000 bytes]");
  assert.ok(bytes(cut.slice(1, -1).join("\n")) <= 1000, "body over the budget");
});
caseEnd();

caseBegin("pm-level-budget-render", "hooks/lib/pm-instructions/render.js");
test("T3 render(role, timing, sections, budget): body lines kept as a prefix, the cut tail replaced by the pointer line", () => {
  const { render } = lib("hooks/lib/pm-instructions/render.js");
  const role = { role: "pm", level: "pml1", name: "PM-unit", id: "pm-unitaaaaaa", issues: [] };
  const body = Array.from({ length: 30 }, (_, i) => `- BODY-LINE-${String(i).padStart(2, "0")} ${"x".repeat(60)}`);
  const sections = [{ entry: { h2: "PM session", h3: "Session start" }, body: body.join("\n") }];
  const plain = render(role, "session-start", sections);
  assert.ok(body.every((l) => plain.includes(l)) && !plain.includes(POINTER), "the budget-less render changed");
  const cut = render(role, "session-start", sections, 1200);
  assert.ok(bytes(cut) <= 1200, `${bytes(cut)} bytes > 1200`);
  const lines = cut.split("\n");
  assert.strictEqual(lines[lines.length - 1], POINTER);
  const kept = body.map((l) => lines.includes(l));
  assert.ok(kept[0] && !kept[29], `kept: ${kept.join(",")}`);
  assert.ok(kept.every((k, i) => k || !kept.slice(i).some(Boolean)), `the kept lines are not a prefix: ${kept.join(",")}`);
});
test("T3 render with a budget too small for the pointer line falls back to capWithHeader: header first, its cut mark last", () => {
  const { render } = lib("hooks/lib/pm-instructions/render.js");
  const role = { role: "pm", level: "pml1", name: "PM-unit", id: "pm-unitaaaaaa", issues: [] };
  const body = Array.from({ length: 30 }, (_, i) => `- BODY-LINE-${String(i).padStart(2, "0")} ${"x".repeat(60)}`);
  const sections = [{ entry: { h2: "PM session", h3: "Session start" }, body: body.join("\n") }];
  let out;
  assert.doesNotThrow(() => { out = render(role, "session-start", sections, 100); });
  const lines = String(out).split("\n");
  assert.strictEqual(lines[0], H("pml1"));
  assert.match(lines[lines.length - 1], /^\[pm-instructions role=pm level=pml1 timing=session-start truncated at \d+ bytes\]$/);
});
caseEnd();

caseBegin("pm-level-budget-prepare", "hooks/lib/pm-instructions/inject.js");
test("T3 preparePmInjection: a PM gets {role, minimalBytes, renderWithin}; the minimal render carries the pointer", () => {
  const saved = { md: process.env[W8.MD_ENV], st: process.env.AGENTS_STATE_DIR, root: process.env.AGENTS_MAIN_ROOT };
  process.env[W8.MD_ENV] = W8.SSOT_MD;
  process.env.AGENTS_STATE_DIR = big.stateDir;
  process.env.AGENTS_MAIN_ROOT = X.S.cfg;
  try {
    big.seedState();
    const inj = lib("hooks/lib/pm-instructions/inject.js");
    assert.strictEqual(typeof inj.preparePmInjection, "function", "preparePmInjection is not exported");
    const p = big.w.within(() => inj.preparePmInjection(big.sid, { timing: "session-start", cwd: X.S.repo }));
    assert.strictEqual(p.role, "pm");
    assert.ok(Number.isInteger(p.minimalBytes) && p.minimalBytes > 0, `minimalBytes=${p.minimalBytes}`);
    const min = p.renderWithin(p.minimalBytes);
    assert.ok(bytes(min) <= p.minimalBytes && min.split("\n").includes(POINTER), `minimal render: ${min.slice(0, 400)}`);
    const whole = p.renderWithin(1000000);
    assert.ok(!whole.split("\n").includes(POINTER) && whole.includes(PM_BODY[PM_BODY.length - 1]), "the unbounded render was cut");
  } finally {
    for (const [k, v] of [[W8.MD_ENV, saved.md], ["AGENTS_STATE_DIR", saved.st], ["AGENTS_MAIN_ROOT", saved.root]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
caseEnd();

const P3 = require(path.join(__dirname, "feature-3056-pm-level", "pml2-p3-cases.js"))({ X, B });
caseBegin("pml2-budget-floor", "hooks/session-start.js");
P3.floor();
caseEnd();
caseBegin("pml2-budget-margin", "hooks/post-compact.js");
P3.margin();
caseEnd();
