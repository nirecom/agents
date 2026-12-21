"use strict";
// Tests: hooks/lib/confirm-gate/plan-gate.js, bin/workflow/lib/next-step/gate-mode.js, hooks/confirm-checkpoint.js, hooks/stop-confirm-plan-guard.js
// Tags: confirm-checkpoint, confirm-gate, TL2, scope:issue-specific
// #2650 G1-G5: the shared gate predicate planGateState (hooks/lib/confirm-gate/plan-gate.js)
// against the gate CLI (next-step --gate) and confirm-checkpoint.
// Usage: node gate-driver.js <G1|G2|G3|G4|G5>. Prints PASS|name / FAIL|name|detail lines.
const path = require("path");
const cp = require("child_process");

// The in-process probes this process takes (config-flag classifyConfigFlag calls on CONFIRM_*),
// and the fault that makes them fail for real (probe-fault-preload.js).
const PC = require("./probe-count-preload");
const PF = require("./probe-fault-preload");

const X = require("./fixture");
const PCAS = require("../../lib/pre-confirm-audit-settle");
const { caseBegin, caseEnd } = require("../../lib/harness");
// seedAsked(sid, stage): the Stop asked for the stage's sentinel, so an echo may reach its dialog.
const { seedAsked } = require("../../lib/presentation-state-seed");
const { show, check } = X;
const KEY = { intent: "CONFIRM_INTENT", outline: "CONFIRM_OUTLINE", detail: "CONFIRM_DETAIL" };
const PG = X.tryRequire("hooks/lib/confirm-gate/plan-gate.js");
// state(artifact, opts): planGateState is keyed by the workflow step (#2820), so the artifact is converted here.
const state = (artifact, opts) => {
  if (PG.__missing) return "missing:" + PG.__missing;
  if (typeof PG.planGateState !== "function") return "planGateState is not exported";
  try { return PG.planGateState(X.STEP[artifact], opts); } catch (e) { return "threw:" + e.message; }
};
// withEnv(over, fn): run fn with the CONFIRM_* flags in a per-call .env (#2726/#2729: file-only;
// a null value leaves the key out of the file), AGENTS_MAIN_ROOT pointed at it, then restore.
const CFG_BASE = path.join(X.F.STATE_DIR, "gate-cfg");
function withEnv(over, fn) {
  const vars = Object.assign({ CONFIRM_INTENT: "on", CONFIRM_OUTLINE: "on", CONFIRM_DETAIL: "on" }, over);
  return X.CE.withConfirmEnv(X.CE.confirmEnvRoot(CFG_BASE, vars), fn);
}
// A session at the stage. detail gets the outline's text, so the scope-change check finds no change.
const session = (stage) => X.sessionAt(stage, stage === "detail" ? { body: X.F.PLAN_BODY.outline } : {});

// childEnv(over, fault) -> the child env (flags via gateEnv's .env); fault (a probe-fault-preload mode) breaks its probe.
function childEnv(over, fault) {
  const env = Object.assign({}, process.env, X.gateEnv(over));
  delete env.CLAUDE_CODE_SESSION_ID;
  return fault ? X.probeFaultEnv(env, fault) : env;
}
// cli(sid, key, over, fault) -> {action, value, cause, out}: next-step --gate for the recorded step;
// cause is the REASON's probe-<cause> suffix, null when the probe succeeded.
function cli(sid, key, over, fault) {
  // #2853: settle the stage's pre-confirm audit on the plan as it is now; this driver tests the flag gate.
  PCAS.trySettle(sid, key.replace(/^CONFIRM_/, "").toLowerCase(), "CONTINUE");
  const r =cp.spawnSync(process.execPath, [path.join(X.ROOT, "bin/workflow/next-step"), "--gate", "--session", sid], {
    env: childEnv(over, fault), encoding: "utf8", timeout: 60000, cwd: X.TDIR,
  });
  const val = (k) => { const m = new RegExp("^" + k + "=(.*)$", "m").exec(r.stdout || ""); return m ? m[1].trim() : null; };
  const cause = /probe-([a-z-]+)/.exec(val("REASON") || "");
  return { action: val("GATE_ACTION"), value: val("GATE_" + key), cause: cause ? cause[1] : null, out: (r.stdout || "") + (r.stderr || "") };
}
// checkpoint(sid, stage, over, fault) -> parsed confirm-checkpoint output for the stage's echo.
function checkpoint(sid, stage, over, fault) {
  const input = { tool_name: "Bash", tool_input: { command: X.echoOf(stage) }, session_id: sid, hook_event_name: "PreToolUse" };
  PCAS.trySettle(sid, stage, "CONTINUE");
  const r =cp.spawnSync(process.execPath, [path.join(X.ROOT, "hooks/confirm-checkpoint.js")], {
    input: JSON.stringify(input), env: childEnv(over, fault), encoding: "utf8", timeout: 60000, cwd: X.TDIR,
  });
  let json = {};
  try { json = r.stdout ? JSON.parse(r.stdout) : {}; } catch (_) { json = { unparsed: r.stdout }; }
  const msg = typeof json.systemMessage === "string" ? json.systemMessage : "";
  const hso = json.hookSpecificOutput || {};
  return { rc: r.status, json, msg, denied: hso.permissionDecision === "deny" };
}
// stopAsks(over, fault) -> {asks, out}: a fresh session waiting for its outline ends a turn that shows
// no plan line; asks is whether the Stop hook blocks with the outline's present line.
function stopAsks(over, fault) {
  const s = session("outline");
  require(path.join(X.ROOT, "hooks/lib/prompt-turn-id")).writePromptTurn(s.sid, null, null);
  const input = { session_id: s.sid, transcript_path: path.join(X.TDIR, `${s.sid}.jsonl`), cwd: X.TDIR, hook_event_name: "Stop",
    stop_hook_active: false, last_assistant_message: "The other work is finished." };
  const r = cp.spawnSync(process.execPath, [path.join(X.ROOT, "hooks/stop-confirm-plan-guard.js")], {
    input: JSON.stringify(input), env: childEnv(over, fault), encoding: "utf8", timeout: 60000, cwd: X.TDIR,
  });
  let json = {};
  try { json = JSON.parse(r.stdout); } catch { /* a quiet Stop prints nothing */ }
  return { asks: json.decision === "block" && String(json.reason).replace(/\\/g, "/").includes(s.line), rc: r.status, out: r.stdout, err: r.stderr };
}
const dialog = (c) => c.rc === 0 && c.msg !== "" && !c.msg.includes("[confirm-skipped") && !c.denied;
const skipped = (c) => c.rc === 0 && c.msg.startsWith("[confirm-skipped:");

const mode = process.argv[2];

if (mode === "G1") {
caseBegin("G1-plan-gate-state-matches-gate-cli", "bin/workflow/lib/next-step/gate-mode.js");
  // 3 stages x (on / off / unset / unrecognized): planGateState and the CLI action agree.
  const VALUES = [["on", "on"], ["off", "off"], ["unset", null], ["unrecognized", "maybe"]];
  for (const stage of X.ARTIFACTS) {
    const s = session(stage);
    for (const [label, v] of VALUES) {
      const want = v === "off" && stage !== "intent" ? "OFF" : "ON";
      const got = withEnv({ [KEY[stage]]: v }, () => state(stage));
      const c = cli(s.sid, KEY[stage], { [KEY[stage]]: v });
      const wantAction = want === "OFF" ? "proceed" : "ask";
      check(`G1 ${stage} ${label}: planGateState is ${want}`, got === want, show(got));
      // The value line stays the raw flag (intent off prints OFF and still asks); the action is the contract.
      check(`G1 ${stage} ${label}: the CLI action is ${wantAction}`, c.action === wantAction, show([c.value, c.action, c.out]));
      check(`G1 ${stage} ${label}: planGateState agrees with the CLI action`,
        (got === "OFF" ? "proceed" : got === "ON" ? "ask" : "?") === c.action, show([got, c.action]));
    }
  }
caseEnd();
} else if (mode === "G2") {
caseBegin("G2-intent-off-stays-on-without-probe", "hooks/lib/confirm-gate/plan-gate.js");
  const before = PC.count();
  const got = withEnv({ CONFIRM_INTENT: "off" }, () => state("intent"));
  check("G2 intent off: planGateState is ON", got === "ON", show(got));
  check("G2 intent off: no probe runs", got === "ON" && PC.count() === before, show({ got, probes: PC.count() - before }));
caseEnd();
} else if (mode === "G3") {
caseBegin("G3-probe-failure-fails-closed", "hooks/confirm-checkpoint.js");
  // The in-process probe fails for real (load-env throws / reports loadFailed for CONFIRM_*),
  // with CONFIRM_OUTLINE=off pinned so a fail-open would read OFF. Every failure has a working twin.
  const OFF = { CONFIRM_OUTLINE: "off" };
  const healthy = withEnv(OFF, () => state("outline"));
  check("G3 control: CONFIRM_OUTLINE=off with a working probe reads OFF", healthy === "OFF", show(healthy));
  const s = session("outline");
  const cc = cli(s.sid, "CONFIRM_OUTLINE", OFF);
  check("G3 control: the CLI proceeds with a working probe", cc.action === "proceed" && cc.value === "OFF" && cc.cause === null, show([cc.value, cc.action, cc.out]));
  const ctl = checkpoint(s.sid, "outline", OFF);
  check("G3 control: CONFIRM_OUTLINE=off with a working probe is skipped", skipped(ctl), show(ctl.json));
  const quiet = stopAsks(OFF);
  check("G3 control: CONFIRM_OUTLINE=off with a working probe keeps the Stop hook quiet", quiet.rc === 0 && quiet.out === "", show(quiet));
  // #2726/#2729: the plan-stage keys are read from the config file only (readDefaultEnvFile), so
  // the faults sit on that read. "exception" (the read throws) is ERROR with its cause named;
  // "unreadable" (the .env cannot be opened) reads as absent -> the default, so it must never be
  // OFF (fail-closed), and the CLI asks.
  for (const fault of PF.MODES) {
    const before = PC.count();
    const disarm = PF.arm(fault);
    let got;
    try { got = withEnv(OFF, () => state("outline")); } finally { disarm(); }
    const c = cli(s.sid, "CONFIRM_OUTLINE", OFF, fault);
    if (fault === "exception") {
      check(`G3 probe failure (${fault}): planGateState is ERROR`, healthy === "OFF" && got === "ERROR", show(got));
      check(`G3 probe failure (${fault}): the CLI asks and names the cause`,
        cc.action === "proceed" && c.action === "ask" && c.value === "ERROR" && c.cause === fault, show([c.value, c.action, c.cause, c.out]));
    } else {
      check(`G3 probe failure (${fault}): planGateState is never OFF`, healthy === "OFF" && (got === "ON" || got === "ERROR"), show(got));
      check(`G3 probe failure (${fault}): the CLI asks and never prints OFF`,
        cc.action === "proceed" && c.action === "ask" && (c.value === "ON" || c.value === "ERROR"), show([c.value, c.action, c.cause, c.out]));
    }
    check(`G3 probe failure (${fault}): the failing probe was taken once`, PC.count() - before === 1, show({ probes: PC.count() - before }));
    // confirm-checkpoint: with the probe broken, CONFIRM_OUTLINE=off waives nothing.
    seedAsked(s.sid, "outline");
    const k = checkpoint(s.sid, "outline", OFF, fault);
    check(`G3 probe failure (${fault}): confirm-checkpoint shows the dialog, not [confirm-skipped]`, skipped(ctl) && dialog(k), show(k.json));
    // The Stop hook: the plan still waits for its approval, so the turn is continued with its line.
    const st = stopAsks(OFF, fault);
    check(`G3 probe failure (${fault}): the Stop hook still asks to continue`, quiet.out === "" && st.asks, show(st));
  }
caseEnd();
} else if (mode === "G4") {
caseBegin("G4-off-with-trailing-blank-is-on-at-checkpoint", "hooks/confirm-checkpoint.js");
  // "off " (trailing blank) is not the off literal: ON everywhere. Quoted, so the .env parser keeps the blank.
  const OFF_BLANK = "\"off \"";
  const got = withEnv({ CONFIRM_OUTLINE: OFF_BLANK }, () => state("outline"));
  check("G4 'off ': planGateState is ON", got === "ON", show(got));
  const s = session("outline");
  const c = cli(s.sid, "CONFIRM_OUTLINE", { CONFIRM_OUTLINE: OFF_BLANK });
  check("G4 'off ': the CLI asks", c.action === "ask" && c.value === "ON", show([c.value, c.action, c.out]));
  seedAsked(s.sid, "outline");
  const k = checkpoint(s.sid, "outline", { CONFIRM_OUTLINE: OFF_BLANK });
  check("G4 'off ': confirm-checkpoint shows the dialog, not [confirm-skipped]", dialog(k), show(k.json));
caseEnd();
} else if (mode === "G5") {
caseBegin("G5-probe-timeout-bounds", "hooks/lib/confirm-gate/plan-gate.js");
  for (const ms of [0, -1]) {
    const before = PC.count();
    const got = withEnv({ CONFIRM_OUTLINE: "off" }, () => state("outline", { timeoutMs: ms }));
    check(`G5 timeoutMs ${ms}: ERROR`, got === "ERROR", show(got));
    check(`G5 timeoutMs ${ms}: no probe runs`, got === "ERROR" && PC.count() === before, show({ got, probes: PC.count() - before }));
  }
  for (const [v, want] of [["off", "OFF"], ["on", "ON"]]) {
    const before = PC.count();
    const got = withEnv({ CONFIRM_OUTLINE: v }, () => state("outline", { timeoutMs: 5000 }));
    check(`G5 control: a positive timeout probes once and reads ${want} (CONFIRM_OUTLINE=${v})`,
      got === want && PC.count() - before === 1, show({ got, probes: PC.count() - before }));
  }
caseEnd();
} else {
  check("gate-driver mode", false, "unknown mode: " + mode);
}
