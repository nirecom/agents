"use strict";
// tests/hooks/feature-3056-pm-level-output-budget.js
// Tests: hooks/lib/hook-output-budget.js, hooks/session-start.js, hooks/session-start-followup.js, hooks/post-compact.js, hooks/lib/pm-instructions/inject.js, hooks/lib/pm-instructions/render.js, hooks/lib/qcd-kpi/inject.js, hooks/lib/user-instructions.js
// Tags: TL2, scope:issue-specific, pm-instructions, pm-level, hook-output-budget, issue-3056, qcd-kpi, issue-3228, pm-duties-delivery, utf8
// #3056 T2-T5: in a PM session the whole session-start / post-compact hook output stays within 8192 bytes. The budget
// goes anchor + head + non-PM blocks first, then the PM block's minimal form, then user-instructions (min(4096, rest)),
// then the rest of the PM block (QCD-KPI rest -> body lines; a queued cut tail ends with the teaser, POINTER on a failed arm);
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
const { W8, LIMIT, POINTER, TEASER, PARTS_NOTICE_RE, OVER_RE, H, bytes, sectionLines, bigLedgerSpec, ledgerRows, pmBlock, brief } = B;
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
const lastPmLine = (r) => pmBlock(r.ctx).split("\n").filter((l) => l.trim()).pop();
// #3056 p3 S1 (detail S1-2/S1-3): session-start.js always prints part 0 (the minimal form) ending in the parts notice
// and leaves the body lines to slots 1..n of the same event; post-compact.js keeps the budget cut and the teaser.
const SPLIT = (file) => file === "session-start.js";
const isAnnounce = (file, line) => (SPLIT(file) ? PARTS_NOTICE_RE.test(String(line)) : line === TEASER);
// eventText(sc, file, event, r) -> r.ctx, plus for session-start.js the slot parts its parts notice announces.
function eventText(sc, file, event, r) {
  const m = SPLIT(file) ? r.ctx.match(PARTS_NOTICE_RE) : null;
  return m ? [r.ctx].concat(X.slots(sc, event, undefined, Number(m[1])) || []).join("\n") : r.ctx;
}

// cutEnds(sc, file, event, r) -> both ends of a cut PM block (#3056 p3). r ran with the queue free: the cut rest was
// queued (the last PM body line is in it) and the block ends with the announce line (TEASER, or the parts notice on
// session-start.js). Rerun with the lock held, the arm fails: the block ends with POINTER, no announce line, the queue
// left as it was, the whole still within 8192 (over: line 3 the marker).
function cutEnds(sc, file, event, r, over) {
  assert.ok(isAnnounce(file, lastPmLine(r)), `queued cut: not ended by the announce line: ${pmBlock(r.ctx).slice(-300)}`);
  assert.ok(!r.lines.includes(POINTER), "queued cut: POINTER in the output");
  const q = X.queueOf(sc);
  const queued = q && Array.isArray(q.chunks) ? q.chunks.join("\n") : "";
  assert.ok(queued.includes(PM_BODY[PM_BODY.length - 1]), `queued cut: the last PM body line is not queued: ${JSON.stringify(q).slice(0, 300)}`);
  const k = X.hookLocked(sc, file, event);
  assert.strictEqual(k.code, 0, brief(k));
  assert.strictEqual(lastPmLine(k), POINTER, `failed arm: not ended by POINTER: ${pmBlock(k.ctx).slice(-300)}`);
  assert.ok(!k.lines.some((l) => isAnnounce(file, l)), "failed arm: the announce line promises a continuation that will not come");
  assert.deepStrictEqual(k.after, k.before, "failed arm: the held lock let the queue change");
  if (over) assert.ok(OVER_RE.test(k.lines[2] || ""), `failed arm: line 3 is not the marker: ${JSON.stringify(k.lines.slice(0, 4)).slice(0, 300)}`);
  else assert.ok(bytes(k.ctx) <= LIMIT, `failed arm: ${bytes(k.ctx)} bytes > ${LIMIT}`);
}

// The outline's test fixture: 8 issues, a PML2 all=yes mark with exclusions, a QCD-KPI block at its 2048 cap,
// user-instructions over its 4096 cap and a representative PM inbox (3 notices). #3228: 10 live workflow sessions plus
// the PM itself in the sessions dir, plus 10 unclaimed fixer reservations, give the widest census header (two-digit
// workflow and reserved counts, max=7 so the floor 0).
const big = X.scenario({ level: "pml2", issues: 8, ledger: bigLedgerSpec(), ui: 5000, inbox: 3, sessions: 10, reservations: 10 });
const BIG_HEADER = "[qcd-kpi qcd_max_fixer_sessions=0 max=7 workflow=10 pm=1 reserved=10]";
// The representative PML1 fixture: 4 issues, no ledger (one no-ledger line), no user-instructions.
const rep = X.scenario({ level: "pml1", issues: 4, ledger: null, ui: 0, inbox: 0 });
// An unbounded fact line: 900 assigned issues push the PM block's minimal form, and with it the whole, past 8192.
const flood = X.scenario({ level: "pml2", issues: 900, ledger: bigLedgerSpec(), ui: 5000, inbox: 0 });
// #3380: the inbox is the second SessionStart hook's; 45 notices alone are over 8192 bytes.
const crowded = X.scenario({ level: "pml2", issues: 8, ledger: bigLedgerSpec(), ui: 5000, inbox: 45 });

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
  assert.ok(b.some((l) => l.startsWith("Source: ")), `PM block not in its minimal form: ${b.join("\n").slice(0, 600)}`);
  cutEnds(planning, "post-compact.js", "PostCompact", r);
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
  test(`T3 ${file}: a cut PM block keeps its minimal form and the HARD QCD-KPI lines; it ends with the teaser, or POINTER when the arm fails`, () => {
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
    assert.ok(r.lines.includes("[user-instructions]"), "user-instructions silently dropped");
    cutEnds(big, file, event, r);
  });
  test(`T4 ${file}: the PML2 delta survives the cut (every delta line is in the PM block)`, () => {
    const b = pmBlock(X.hook(big, file, event).ctx);
    for (const l of DELTA) assert.ok(b.includes(l), `PML2 delta line cut: ${l.slice(0, 120)}`);
  });
  // On session-start.js the body lines come in the slot parts of the same event (S1), so "kept" counts part 0 + slots.
  test(`T4 ${file}: the representative PML1 fixture is not cut (no pointer, no marker, the last body line kept in the event)`, () => {
    const r = X.hook(rep, file, event);
    assert.strictEqual(r.code, 0, brief(r));
    const b = pmBlock(r.ctx);
    assert.ok(b.startsWith(H("pml1")), brief(r));
    assert.ok(!r.lines.includes(POINTER), "pointer line in an uncut output");
    assert.ok(!r.lines.some((l) => OVER_RE.test(l)), "over-budget marker in an uncut output");
    const all = eventText(rep, file, event, r);
    assert.ok(all.includes(PM_BODY[PM_BODY.length - 1]), "the last PM session body line is missing");
    assert.ok(all.includes("no QCD-KPI ledger ("), "the no-ledger line is missing");
  });
}
caseEnd();

caseBegin("pm-level-budget-overflow", "hooks/session-start.js");
test("T5 session-start with an oversized issue list: the marker is line 3 within the first 2,000 characters, PM block minimal, non-PM blocks whole, user-instructions header + cut mark only", () => {
  const r = X.hook(flood, "session-start.js", "SessionStart");
  assert.strictEqual(r.code, 0, brief(r));
  const m = OVER_RE.exec(r.lines[2] || "");
  assert.ok(m, `line 3 is not the over-budget marker: ${JSON.stringify(r.lines.slice(0, 4)).slice(0, 400)}`);
  assert.ok(Number(m[1]) > LIMIT, `marker counts ${m[1]} bytes`);
  assert.ok(r.ctx.slice(0, 2000).includes(r.lines[2]), "the marker is outside the 2,000-character preview");
  for (const step of lib("hooks/workflow-state").VALID_STEPS) assert.ok(r.lines.some((l) => l.startsWith(`- ${step}: `)), `workflow status line cut: ${step}`);
  const b = pmBlock(r.ctx).split("\n");
  assert.strictEqual(b[0], H("pml2"));
  assert.ok(b.some((l) => l.startsWith("Source: ")), `PM block not in its minimal form: ${b.join("\n").slice(0, 600)}`);
  assert.ok(!b.includes(PM_BODY[0]), "the PM block kept body lines past its minimal form");
  const u = r.lines.indexOf("[user-instructions]");
  assert.ok(u >= 0, "user-instructions silently dropped");
  assert.ok(/^\[user-instructions truncated at \d+ bytes\]$/.test(r.lines[u + 1] || ""), `not header + cut mark: ${JSON.stringify(r.lines.slice(u, u + 3))}`);
  cutEnds(flood, "session-start.js", "SessionStart", r, true);
});
caseEnd();

caseBegin("pm-level-inbox-overflow", "hooks/session-start-followup.js");
test("T5 session-start-followup with an oversized inbox: every inbox line is kept, and session-start prints none of them", () => {
  const first = X.hook(crowded, "session-start.js", "SessionStart");
  const second = X.hook(crowded, "session-start-followup.js", "SessionStart");
  const lineOf = (n) => `became the PML2 of ${n.repos[0]} at=${n.at}`;
  assert.strictEqual(second.code, 0, brief(second));
  for (const n of B.notices(45)) {
    assert.ok(second.ctx.includes(lineOf(n)), `inbox line cut: ${n.id}`);
    assert.ok(!first.ctx.includes(lineOf(n)), `inbox line in the first hook: ${n.id}`);
  }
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
  // A fresh spike result with no spikes, so no #3328 S11 `spike(stale)` line joins the 16 counted lines.
  fs.writeFileSync(path.join(dir, "logs", "qcd-kpi-spike.json"), JSON.stringify({ computed_at: new Date().toISOString(), day: null, spikes: [], data_short: 0 }));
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

// #3056 p3 Step 1: face.renderParts(budget) -> {text, rest}; rest is the cut lines (string or array), on line bounds.
// faceOf(sc, md) -> the PM face of the scenario under that md (default: the SSOT md).
function faceOf(sc, md) {
  const saved = { md: process.env[W8.MD_ENV], st: process.env.AGENTS_STATE_DIR };
  process.env[W8.MD_ENV] = md || W8.SSOT_MD;
  process.env.AGENTS_STATE_DIR = sc.stateDir;
  try {
    sc.seedState();
    const p = sc.w.within(() => lib("hooks/lib/pm-instructions/inject.js").preparePmInjection(sc.sid, { timing: "session-start", cwd: X.S.repo }));
    assert.strictEqual(typeof (p && p.renderParts), "function", "the PM face has no renderParts (not implemented yet)");
    return p;
  } finally {
    for (const [k, v] of [[W8.MD_ENV, saved.md], ["AGENTS_STATE_DIR", saved.st]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}
const restLines = (rest) => (Array.isArray(rest) ? rest.join("\n") : String(rest || "")).split("\n").filter((l) => l !== "");
// partsCover(p, b, label) -> text within b, text body + rest = the whole render's lines in order, no line split.
function partsCover(p, b, label) {
  const whole = p.renderWithin(1000000).split("\n").filter((l) => l !== "");
  const { text, rest } = p.renderParts(b);
  assert.ok(bytes(text) <= b, `${label}: text ${bytes(text)} bytes > ${b}`);
  const r = restLines(rest);
  const t = text.split("\n").filter((l) => l !== "");
  const body = r.length ? t.slice(0, -1) : t;
  for (const l of r) assert.ok(whole.includes(l), `${label}: a rest line is not a whole line of the render: ${l.slice(0, 80)}`);
  assert.deepStrictEqual(body.filter((l) => whole.includes(l)).concat(r), whole.filter((l) => body.includes(l) || r.includes(l)), `${label}: text + rest keep the render's order`);
  for (const l of whole) assert.ok(body.includes(l) || r.includes(l), `${label}: a line is in neither text nor rest: ${l.slice(0, 80)}`);
  return { text, t, r };
}

caseBegin("pm-level-render-parts", "hooks/lib/pm-instructions/render.js");
test("p3 renderParts: an ample budget gives the whole render and an empty rest", () => {
  const p = faceOf(big);
  const { r, text } = partsCover(p, 1000000, "ample");
  assert.strictEqual(r.length, 0, "rest is empty");
  assert.ok(!text.split("\n").includes(POINTER), "no pointer when nothing is cut");
});
test("p3 renderParts(minimalBytes): the minimal form stays in text, the cut lines go to rest, the last text line announces the rest", () => {
  const p = faceOf(big);
  const { text, t, r } = partsCover(p, p.minimalBytes, "minimal");
  assert.ok(r.length > 0, "the big fixture leaves a rest at the minimal budget");
  assert.strictEqual(t[0], H("pml2"), "the header leads the text");
  for (const l of DELTA) assert.ok(text.includes(l), `the minimal form keeps the whole PML2 delta: ${l.slice(0, 80)}`);
  for (const id of HARD_IDS) assert.ok(text.includes(id), `the minimal form keeps HARD row ${id}`);
  const last = t[t.length - 1];
  assert.notStrictEqual(last, POINTER, "the announce line is not the pointer (the pointer is for a failed enqueue)");
  assert.ok(bytes(last) <= bytes(POINTER), `the announce line is not longer than the pointer: ${last}`);
  assert.ok(!PM_BODY.includes(last), `the last text line is an announce line, not a body line: ${last}`);
});
test("p3 renderParts over a budget sweep: every budget keeps line bounds and order", () => {
  const p = faceOf(big);
  const top = bytes(p.renderWithin(1000000));
  for (let b = p.minimalBytes; b <= top + 64; b += 97) partsCover(p, b, `budget ${b}`);
});
test("p3 renderParts with 3-byte body lines: no line is split and text stays valid UTF-8", () => {
  const ssot = W8.contractText().split(/\r?\n/);
  const at = ssot.indexOf("### Session start") + 1;
  const ja = Array.from({ length: 12 }, (_, i) => `- JA-${i} ${String.fromCodePoint(0x3042).repeat(150)}`);
  const md = X.S.md("render-parts-ja", ssot.slice(0, at).concat(ja, ssot.slice(at)).join("\n"));
  const p = faceOf(big, md);
  const top = bytes(p.renderWithin(1000000));
  for (let b = p.minimalBytes; b <= top + 64; b += 131) {
    const { t, r } = partsCover(p, b, `ja budget ${b}`);
    for (const l of ja) assert.ok(t.includes(l) || r.includes(l), `ja budget ${b}: ${l.slice(0, 12)} split or lost`);
  }
});
caseEnd();
