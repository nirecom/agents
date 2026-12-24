"use strict";
// #2729 Gap 3 driver: CONFIRM_DETAIL=off in $AGENTS_MAIN_ROOT/.env, current step detail, run end
// to end through the real CLI and hooks: next-step --gate, show-plan-link after the detail Write,
// the Stop guard with the link mid-summary, and next-step --advance --step detail --complete.
// Modes: off-none | off-stale (approval record absent / stale hash) | export-only.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { recordGlossaryCheck } = require("../../lib/glossary-check-record");

const R = require("../../lib/plan-gate-driver-fixture");
const { F, check, show } = R;
const WS = require(path.join(R.ROOT, "hooks/workflow-state"));
const PCAS = require("../../lib/pre-confirm-audit-settle");

const ORDER = ["workflow_init", "clarify_intent", "research", "outline", "detail"];
const STAGE_OF = { clarify_intent: "intent", outline: "outline", detail: "detail" };

// session(record) -> sid at detail (pending), earlier gated steps approved; detail's own approval
// absent ("none") or a stale confirm-sentinel hash ("stale").
function session(record) {
  const sid = R.uuidSid();
  const steps = {};
  const approvals = [];
  ORDER.forEach((s) => { steps[s] = s === "detail" ? "pending" : "complete"; });
  for (const s of ORDER) {
    if (!STAGE_OF[s]) continue;
    F.writePlan(sid, STAGE_OF[s]);
    if (s !== "detail") approvals.push({ step: s });
  }
  if (record === "stale") approvals.push({ step: "detail", sha: "stale" });
  F.writeState(sid, steps, approvals, { closes_issues: [1] });
  return sid;
}

function kv(out) {
  const o = {};
  for (const line of String(out).split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) o[m[1]] = m[2].replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1");
  }
  return o;
}

// nextStep(cfgDir, sid, args, exported) -> parsed KEY=VAL + {_rc, _d}. Spawned with childEnvWith
// alone (never merged with this process's env), plus `exported` as real exports.
function nextStep(cfgDir, sid, args, exported) {
  // #2853: --gate waits for the detail stage's pre-confirm audit; this driver tests the OFF path, so settle it.
  if ((args || []).includes("--gate")) PCAS.trySettle(sid, "detail", "CONTINUE");
  const env = Object.assign(R.CE.childEnvWith(cfgDir), exported || {});
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [path.join(R.ROOT, "bin/workflow/next-step")].concat(args || [], ["--session", sid]), {
    input: "", env, encoding: "utf8", timeout: 60000,
  });
  return Object.assign(kv(r.stdout || ""), { _rc: r.status, _d: `exit=${r.status} out=${r.stdout} err=${r.stderr}` });
}

// showPlanLink(cfgDir, sid, abs) -> parsed PostToolUse output of the detail Write.
function showPlanLink(cfgDir, sid, abs) {
  const input = { tool_name: "Write", tool_input: { file_path: abs }, tool_response: { success: true }, session_id: sid, hook_event_name: "PostToolUse" };
  const { rc, json } = R.runHook("hooks/show-plan-link.js", input, cfgDir);
  return { rc, ctx: (json.hookSpecificOutput || {}).additionalContext || "", json };
}

// The detail Write turn's summary: the plan line mid-text, prose at the end.
const summaryOf = (l) => `Detail plan written. Summary of the steps:\n\n- step 1\n- step 2\n\n${l.line}\n\nCONFIRM_DETAIL is off, so I continue to the tests next.`;

function offPath(record) {
  const cfg = R.cfg({ CONFIRM_DETAIL: "off" });
  const sid = session(record);
  const l = R.linesFor(sid, "detail");
  const tag = `.env CONFIRM_DETAIL=off, ${record} record`;

  const g = nextStep(cfg, sid, ["--gate"]);
  check(`${tag}: 1. next-step --gate proceeds`, g.GATE_ACTION === "proceed", g._d);

  const sp = showPlanLink(cfg, sid, l.plan);
  check(`${tag}: 2. show-plan-link names the detail plan`, sp.ctx.includes("detail:"), show(sp.json));
  check(`${tag}: 2. show-plan-link gives the OFF wording (no end-of-turn duty)`,
    !/End this turn's last text block/.test(sp.ctx) && /summary/i.test(sp.ctx), sp.ctx);

  const st = R.stop(sid, summaryOf(l), cfg);
  check(`${tag}: 3. Stop with the link mid-summary does not block`, st.rc === 0 && !st.blocked, show({ rc: st.rc, out: st.out, err: st.err }));
  check(`${tag}: 3. Stop records no presentation`, R.stageOf(sid, "detail") === "none", R.stageOf(sid, "detail"));
  // Control: the same stop with the flag on is a presentation, so the pass above is the flag's doing.
  const on = R.stop(sid, summaryOf(l), R.cfg());
  check(`${tag}: 3. control, CONFIRM_DETAIL on: the same stop asks for the sentinel`,
    on.blocked && R.stageOf(sid, "detail") === "sentinel-asked", show({ rc: on.rc, out: on.out, stage: R.stageOf(sid, "detail") }));

  // #3090: completing detail needs a glossary_check record bound to the repo next-step runs from.
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "p2729-repo-"));
  spawnSync("git", ["init", "-q", repo]);
  spawnSync("git", ["-C", repo, "config", "core.hooksPath", "/dev/null"]);
  const rec = recordGlossaryCheck(sid, "detail", repo);
  check(`${tag}: 4. glossary_check record lands`, rec.code === 0, show(rec));
  const back = process.cwd();
  process.chdir(repo);
  const adv = nextStep(cfg, sid, ["--advance", "--step", "detail", "--complete"]);
  process.chdir(back);
  fs.rmSync(repo, { recursive: true, force: true });
  const state = WS.readState(sid) || {};
  const status = state.steps && state.steps.detail && (state.steps.detail.status || state.steps.detail);
  check(`${tag}: 4. --advance --step detail --complete passes without waiting for approval`,
    adv._rc === 0 && !/awaiting-plan-approval/.test(adv._d) && status === "complete", `status=${show(status)} ${adv._d}`);
}

function exportOnly() {
  const sid = session("none");
  const g = nextStep(R.cfg(), sid, ["--gate"], { CONFIRM_DETAIL: "off" });
  check("export CONFIRM_DETAIL=off with .env on: next-step --gate asks", g.GATE_ACTION === "ask", g._d);
}

const MODES = { "off-none": () => offPath("none"), "off-stale": () => offPath("stale"), "export-only": exportOnly };
const mode = process.argv[2];
if (!MODES[mode]) { console.log(`FAIL|driver|unknown mode ${mode}`); process.exit(0); }
MODES[mode]();
