"use strict";
// #3056 T1 (PM-infra run-0003 condition (c)): the hook output budget applies to the PM role only, so a
// non-PM session's session-start / post-compact output stays byte-for-byte what it was before #3056.
// The golden (golden-3056.json) was captured from the pre-change hooks with the fixture md; the
// user-instructions block is compared against the same run's provider value instead, because
// user-instructions.md sits at the checkout root and no env var can replace it. No case markers.
// #3380: SessionStart runs two hooks, so its golden rows are checked by whole line, headings included: each hook
// prints exactly the golden lines it owns, once each, and no other line. Blank lines and line order are free.
// Paths are normalized longest-first to <STATE_ROOT> / <PLANS_ROOT> / <HOME> / <CHECKOUT> / <TMP>.
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");
const W8 = require("../feature-3019-pm-instructions/world");

const GOLDEN = path.join(__dirname, "golden-3056.json");
const OVER_RE = /\[hook-output over budget/;
const ROWS = [["plain", "session-start.js", "SessionStart"], ["plain", "post-compact.js", "PostCompact"], ["workflow", "session-start.js", "SessionStart"], ["workflow", "post-compact.js", "PostCompact"]];
const FIRST = "session-start.js";
const FOLLOWUP = "session-start-followup.js";
const FOLLOWUP_LINE = /^(NEXT ACTION: |repo-ignore: |WARNING: ~\/\.claude\/settings\.json drift | {2}reason: )/;

// The one line the golden cannot hold: the first hook shows recorded step values only (the state derived from
// evidence moved to the follow-up hook) and must say so, which the single pre-split hook had no need to.
const RECORDED_NOTE = /^(?!- ).*\brecorded\b/i;

const linesOf = (text) => text.split("\n").filter(Boolean);
// split(row) -> {first, followup}: the non-blank lines of a pre-#3380 SessionStart golden row by owning hook.
function split(row) {
  const at = row.indexOf("[pm-instructions ");
  const pm = at < 0 ? [] : linesOf(row.slice(at));
  const rest = linesOf(at < 0 ? row : row.slice(0, at));
  return { first: rest.filter((l) => !FOLLOWUP_LINE.test(l)), followup: rest.filter((l) => FOLLOWUP_LINE.test(l)).concat(pm) };
}
// diff(text, lines) -> {missing, extra}: text's non-blank lines against the given ones, whole line, as multisets.
function diff(text, lines) {
  const extra = linesOf(text);
  const missing = lines.filter((l) => {
    const i = extra.indexOf(l);
    if (i >= 0) extra.splice(i, 1);
    return i < 0;
  });
  return { missing, extra };
}
const SAME = { missing: [], extra: [] };

// normalizer(pairs) -> fn replacing each [path, token] in both slash forms, longest path first, then every
// backslash by a slash so a golden taken on Windows compares equal on POSIX (the output carries no other backslash).
function normalizer(pairs) {
  const all = [];
  for (const [p, tok] of pairs) for (const v of new Set([p, p.replace(/\\/g, "/"), p.replace(/\//g, "\\")])) all.push([v, tok]);
  all.sort((a, b) => b[0].length - a[0].length);
  return (s) => all.reduce((acc, [v, tok]) => acc.split(v).join(tok), String(s)).replace(/\\/g, "/");
}

// capture(tmp) -> {rows: {"<kind> <hook>": ctx without the user-instructions block}, ui, raw}: one fresh world,
// a plain session (no state) and a workflow session whose issue has an owner PM, fixed CONV_LANG, no PLAN_LANG.
function capture(tmp) {
  fs.mkdirSync(tmp, { recursive: true });
  const S = W8.makeShared(tmp);
  const w = W8.makeWorld(S, "t1-3056");
  const P = W8.P;
  const sid = { plain: P.uuid(0x30561101), workflow: P.uuid(0x30561102) };
  w.pm(P.uuid(0x30561103), P.pm({ id: "pm-t1golden01", name: "PM-golden", issues: [4971] }));
  w.plain(sid.workflow);
  w.intent(sid.workflow, ["#4971"]);
  const env = { CONV_LANG: "japanese", PLAN_LANG: null, AGENTS_STATE_DIR: path.join(tmp, "agents-state"), [W8.MD_ENV]: S.md("t1", W8.fixtureMd()) };
  const norm = normalizer([[w.state, "<STATE_ROOT>"], [w.plans, "<PLANS_ROOT>"], [S.home, "<HOME>"], [W8.ROOT, "<CHECKOUT>"], [tmp, "<TMP>"]]);
  delete require.cache[require.resolve(path.join(W8.ROOT, "hooks", "lib", "user-instructions.js"))];
  const ui = require(path.join(W8.ROOT, "hooks", "lib", "user-instructions.js")).getUserInstructionsInjection();
  const rows = {};
  const raw = {};
  const late = {};
  for (const [kind, hook, event] of ROWS) {
    const r = w.hook(hook, sid[kind], event, env, event === "SessionStart" ? { source: "startup" } : undefined);
    if (r.code !== 0) throw new Error(`${hook} (${kind}) exit=${r.code}: ${String(r.err).slice(0, 300)}`);
    const key = `${kind} ${hook}`;
    raw[key] = r.ctx;
    const at = r.ctx.indexOf("[user-instructions]");
    rows[key] = norm(at < 0 ? r.ctx : r.ctx.slice(0, at).replace(/\n$/, ""));
    if (hook !== FIRST) continue;
    const f = w.hook(FOLLOWUP, sid[kind], event, env, { source: "startup" });
    late[kind] = { code: f.code, err: String(f.err).slice(0, 300), raw: f.ctx, row: norm(f.ctx) };
  }
  return { rows, ui, raw, late };
}
let shared = null;
const captured = (F) => { shared = shared || capture(path.join(F.TMP, "t1-3056")); return shared; };
const goldenRows = () => JSON.parse(fs.readFileSync(GOLDEN, "utf8")).rows;

function golden(F) {
  test("3056-non-pm-hook-output-unchanged", F.verdict(() => {
    const { check, eq } = F;
    let got = null;
    check("T1: golden-3056.json is present and names the four rows", () => {
      eq(Object.keys(goldenRows()).sort(), ROWS.map(([k, h]) => `${k} ${h}`).sort(), "golden rows");
    });
    check("T1: capture ran (both hooks, both non-PM sessions)", () => { got = captured(F); });
    if (!got) return;
    const want = goldenRows();
    for (const [kind, hook] of ROWS) {
      const key = `${kind} ${hook}`;
      check(`T1: ${key} output == golden + the same run's user-instructions block`, () => {
        const at = got.raw[key].indexOf("[user-instructions]");
        const ui = at < 0 ? null : got.raw[key].slice(at);
        if (hook !== FIRST) return eq([got.rows[key], ui], [want[key], got.ui], "[golden part, user-instructions part]");
        const d = diff(got.rows[key], split(want[key]).first);
        d.extra = d.extra.filter((l) => !RECORDED_NOTE.test(l));
        eq([d, ui], [SAME, got.ui], "[golden lines vs output lines, user-instructions part]");
      });
      if (hook === FIRST) check(`T1: ${key} says once that the step values are the recorded ones`, () => {
        eq(linesOf(got.rows[key]).filter((l) => RECORDED_NOTE.test(l)).length, 1, "recorded-value notes");
      });
      check(`T1: ${key} carries no hook-output over-budget marker`, () => eq(OVER_RE.test(got.raw[key]), false, "marker present"));
    }
  }));
}

function goldenFollowup(F) {
  test("3056-non-pm-followup-output-unchanged", F.verdict(() => {
    const { check, eq } = F;
    for (const kind of ["plain", "workflow"]) {
      const late = captured(F).late[kind];
      const { followup } = split(goldenRows()[`${kind} ${FIRST}`]);
      check(`T1: ${kind} ${FOLLOWUP} exits 0`, () => eq(late.code, 0, `exit (stderr ${late.err})`));
      check(`T1: ${kind} ${FOLLOWUP} prints exactly its golden lines, once each`, () => {
        eq([followup.length > 0, diff(late.row, followup)], [true, SAME], "[has lines, golden lines vs output lines]");
      });
      check(`T1: ${kind} ${FOLLOWUP} carries no hook-output over-budget marker`, () => eq(OVER_RE.test(late.raw), false, "marker present"));
    }
  }));
}

module.exports = { GOLDEN, ROWS, capture, golden, goldenFollowup };
