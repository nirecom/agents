"use strict";
// #3056 T1 (PM-infra run-0003 condition (c)): the hook output budget applies to the PM role only, so a
// non-PM session's session-start / post-compact output stays byte-for-byte what it was before #3056.
// The golden (golden-3056.json) was captured from the pre-change hooks with the fixture md; the
// user-instructions block is compared against the same run's provider value instead, because
// user-instructions.md sits at the checkout root and no env var can replace it. No case markers.
// Paths are normalized longest-first to <STATE_ROOT> / <PLANS_ROOT> / <HOME> / <CHECKOUT> / <TMP>.
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");
const W8 = require("../feature-3019-pm-instructions/world");

const GOLDEN = path.join(__dirname, "golden-3056.json");
const OVER_RE = /\[hook-output over budget/;
const ROWS = [["plain", "session-start.js", "SessionStart"], ["plain", "post-compact.js", "PostCompact"], ["workflow", "session-start.js", "SessionStart"], ["workflow", "post-compact.js", "PostCompact"]];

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
  for (const [kind, hook, event] of ROWS) {
    const r = w.hook(hook, sid[kind], event, env, event === "SessionStart" ? { source: "startup" } : undefined);
    if (r.code !== 0) throw new Error(`${hook} (${kind}) exit=${r.code}: ${String(r.err).slice(0, 300)}`);
    const key = `${kind} ${hook}`;
    raw[key] = r.ctx;
    const at = r.ctx.indexOf("[user-instructions]");
    rows[key] = norm(at < 0 ? r.ctx : r.ctx.slice(0, at).replace(/\n$/, ""));
  }
  return { rows, ui, raw };
}

function golden(F) {
  test("3056-non-pm-hook-output-unchanged", F.verdict(() => {
    const { check, eq } = F;
    let got = null;
    check("T1: golden-3056.json is present and names the four rows", () => {
      const g = JSON.parse(fs.readFileSync(GOLDEN, "utf8"));
      eq(Object.keys(g.rows).sort(), ROWS.map(([k, h]) => `${k} ${h}`).sort(), "golden rows");
    });
    check("T1: capture ran (both hooks, both non-PM sessions)", () => { got = capture(path.join(F.TMP, "t1-3056")); });
    if (!got) return;
    const want = JSON.parse(fs.readFileSync(GOLDEN, "utf8")).rows;
    for (const [kind, hook] of ROWS) {
      const key = `${kind} ${hook}`;
      check(`T1: ${key} output == golden + the same run's user-instructions block`, () => {
        const at = got.raw[key].indexOf("[user-instructions]");
        eq([got.rows[key], at < 0 ? null : got.raw[key].slice(at)], [want[key], got.ui], "[golden part, user-instructions part]");
      });
      check(`T1: ${key} carries no hook-output over-budget marker`, () => eq(OVER_RE.test(got.raw[key]), false, "marker present"));
    }
  }));
}

module.exports = { GOLDEN, ROWS, capture, golden };
