"use strict";
// tests/lib/approval-scene-fixture.js
// Tests: tests/lib/approval-scene-fixture.js
// Tags: test-infrastructure, shared-lib, confirm-gate, stop-hook, pr-link, plan-sync, fixture, scope:common
// #2935: one session waiting for the user's approval of a plan (intent / outline / detail) or of a PR.
// Scenes are built from real git repos (bare origins behind the ssh stub), a scripted gh, and the real
// state writers; the hooks run as the processes settings.json registers and are judged by stdout only.
// Requires the caller's isolate() first. The judges live in approval-scene-judge.js.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const PS = require("./plan-sync-turn-fixture");
const F = require("./pr-forge-fixture");
const { confirmEnvRoot } = require("./confirm-env-fixture");
const audit = require("./pre-confirm-audit-settle");
const { approveLive } = require("./plan-approval-fixture");

const ROOT = PS.ROOT;
const io = () => require(path.join(ROOT, "hooks/workflow-state/state-io"));
const wf = () => require(path.join(ROOT, "hooks/workflow-state"));
const hook = (p) => require(path.join(ROOT, "hooks", p));
const PLANS = ["intent", "outline", "detail"];
const MEMBERS = {
  intent: { step: "clarify_intent", sentinel: "WORKFLOW_CONFIRM_INTENT", label: "intent" },
  outline: { step: "outline", sentinel: "WORKFLOW_CONFIRM_OUTLINE", label: "outline" },
  detail: { step: "detail", sentinel: "WORKFLOW_CONFIRM_DETAIL", label: "detail" },
  pr: { step: "user_verification", sentinel: "WORKFLOW_USER_VERIFIED", label: "pr" },
};
const ALL = Object.keys(MEMBERS);
const STEPS = ["workflow_init", "clarify_intent", "research", "outline", "detail", "branching_complete", "write_tests",
  "review_tests", "write_code", "run_tests", "review_security", "docs", "review_docs", "push_branch"];
const PR_ORIGIN = "ssh://git@github.com/example/demo.git";
const body = (member, sid, tag) => `# ${member}\n\n## Goal\n\nfixture plan of session ${sid} (${tag}).\n`;

// --- explicit configuration: every key a hook branches on, never this machine's .env ---
const BASE_CONF = { CONFIRM_INTENT: "on", CONFIRM_OUTLINE: "on", CONFIRM_DETAIL: "on", PLAN_LANG: "english",
  CONV_LANG: "english", AUTO_MERGE_PR: "on", ENFORCE_WORKTREE: "on", JEV_AUTO_CONTINUE: "off" };
const confDirs = {};
function confDir(conf) {
  const key = JSON.stringify(conf);
  if (!confDirs[key]) confDirs[key] = confirmEnvRoot(PS.DIRS.work, conf).replace(/\\/g, "/");
  return confDirs[key];
}
// envOf(s) -> the env every hook of scene s runs under.
function envOf(s, over) {
  const conf = Object.assign({}, BASE_CONF, { PLAN_SYNC_REMOTE_URL: s.syncUrl }, s.conf);
  const env = Object.assign({}, process.env, conf, { AGENTS_MAIN_ROOT: confDir(conf), WORKFLOW_PLANS_DIR: s.plansDir,
    CLAUDE_PROJECT_DIR: s.cwd, WORKFLOW_SESSION_ID: s.sid });
  for (const k of ["CLAUDE_CODE_SESSION_ID", "CONFIRM_INTENT", "CONFIRM_OUTLINE", "CONFIRM_DETAIL"]) delete env[k];
  const sceneEnv = s.kind === "pr"
    ? Object.assign({ GIT_SSH_STUB_BARE: s.bare, GIT_SSH_STUB_REPO: "/example/demo.git" }, s.forge.envOver(s.preloads))
    : { GIT_SSH_STUB_BARE: s.bare };
  return F.withEnv(env, Object.assign(sceneEnv, s.env, over));
}
// inScene(s, fn) -> fn() with the pins the in-process state writers read pointed at scene s.
function inScene(s, fn) {
  const saved = {};
  const over = { WORKFLOW_PLANS_DIR: s.plansDir, WORKFLOW_SESSION_ID: s.sid };
  for (const k of Object.keys(over)) { saved[k] = process.env[k]; process.env[k] = over[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(saved)) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
}

// --- state ---
// seedSteps(s, upTo): a wf-code session with every step before upTo complete and its plans approved.
function seedSteps(s, upTo) {
  inScene(s, () => {
    io().writeState(s.sid, io().createInitialState(s.sid, { cwd: s.cwd, git_branch: "feature/demo" }));
    const before = STEPS.slice(0, STEPS.indexOf(upTo));
    for (const m of PLANS.filter((p) => before.includes(MEMBERS[p].step))) {
      const file = path.join(s.plansDir, `${s.sid}-${m}.md`);
      if (!fs.existsSync(file)) fs.writeFileSync(file, body(m, s.sid, "approved earlier"));
      approveLive(s.sid, MEMBERS[m].step);
    }
    // One batch of inherited completions: the glossary check of these steps is not the subject here.
    io().appendEvents(s.sid, before.map((step) => ({ kind: "step_status", step, status: "complete",
      provenance: "observed", origin: "session-inherit" })), { origin: "session-inherit" });
    // The scene is not a bug fix, so its approval owes no reproduction run (#3229).
    if (before.includes("branching_complete")) annotate(s, "branching_complete", "bugfix_signal", "not-bugfix");
  });
}
const stateOf = (s) => io().readState(s.sid);
const stepOf = (s, step) => ((stateOf(s) || {}).steps || {})[step] || {};
// approvalsOf(s) -> how many approvals of the scene's member the state records.
function approvalsOf(s) {
  const st = stateOf(s);
  if (s.kind === "pr") return stepOf(s, "user_verification").status === "complete" ? 1 : 0;
  return (st.events || []).filter((e) => e.kind === "plan_approval" && e.step === MEMBERS[s.member].step).length;
}
const annotate = (s, step, key, value) => io().appendEvents(s.sid, [{ kind: "step_annotation", step, key, value,
  provenance: "observed", origin: "fixture" }], { origin: "fixture" });
const pause = (s) => inScene(s, () => hook("lib/next-step-pause-marker.js").writePauseMarker(s.sid, { reason: "fixture: long work" }));

// --- turns and the transcript ---
function tx(s, type, content) {
  const at = new Date().toISOString();
  const message = { role: type, content };
  if (type === "assistant") Object.assign(message, { id: `msg_${crypto.randomUUID()}`, model: "fixture", stop_reason: "end_turn" });
  fs.mkdirSync(path.dirname(s.transcript), { recursive: true });
  fs.appendFileSync(s.transcript, JSON.stringify({ type, uuid: crypto.randomUUID(), sessionId: s.sid, timestamp: at, message }) + "\n");
}
// newTurn(s, text): a new user prompt (or a background notice, which is also a turn).
function newTurn(s, text) {
  s.turn = PS.startTurn(s.sid).turn;
  s.active = false;
  tx(s, "user", text || "continue");
}
// say(s, text): an assistant message whose Stop hook never finished (cut off), so nothing was recorded.
const say = (s, text) => tx(s, "assistant", [{ type: "text", text }]);
// work(s): the turn runs a command, so it is work and not a dialog turn (the other Stop hooks pass a dialog turn).
function work(s) {
  tx(s, "assistant", [{ type: "tool_use", id: "toolu_work", name: "Bash", input: { command: "ls" } }]);
  tx(s, "user", [{ type: "tool_result", tool_use_id: "toolu_work", content: "ok" }]);
}
// refuse(s, how): the user answered the open dialog with a refusal, or interrupted the turn.
function refuse(s, how) {
  if (how === "interrupted") tx(s, "user", [{ type: "text", text: "[Request interrupted by user for tool use]" }]);
  else tx(s, "user", [{ type: "tool_result", tool_use_id: s.toolUse, is_error: true, content: "The user doesn't want to proceed with this tool use." }]);
}

// --- plan scenes: one plans repo serves them all ---
let plansRepo = null;
const repoOfPlans = () => plansRepo || (plansRepo = PS.makeRepo("approval"));
function baseScene(kind, member, o) {
  const sid = crypto.randomUUID();
  return Object.assign({ kind, member, sid, env: {}, conf: {}, preloads: [], syncUrl: PS.ORIGIN_GH,
    transcript: `${PS.DIRS.tx}/project/${sid}.jsonl` }, o);
}
// planScene(member, {unprovisioned, unpublished, noAudit, noFile, conf}): the plan written, published
// to the bare origin and settled by its pre-confirm audit, its step still waiting for approval.
// s.published tells whether a version of the plan was ever published (publish() sets it).
function planScene(member, o) {
  const opt = o || {};
  const repo = repoOfPlans();
  let dir = repo.dir;
  if (opt.unprovisioned) { dir = `${PS.DIRS.work}/${PS.uniq("local-plans")}`; fs.mkdirSync(dir); }
  const s = baseScene("plan", member, { plansDir: dir, bare: repo.bare, cwd: PS.project(repo.host), conf: opt.conf || {} });
  s.rel = `${s.sid}-${member}.md`;
  s.file = path.join(dir, s.rel);
  s.published = false;
  seedSteps(s, MEMBERS[member].step);
  if (!opt.noFile) {
    fs.writeFileSync(s.file, opt.body || body(member, s.sid, "v1"));
    if (opt.unpublished) PS.record(repo, s.rel);
    else if (!opt.unprovisioned) publish(s);
    if (!opt.noAudit) settlePlanAudit(s);
  }
  newTurn(s, "start");
  return s;
}
// publish(s): what a finished plan-sync leaves behind, made with plain git because ten real syncs cost a minute.
function publish(s) {
  PS.record(repoOfPlans(), s.rel);
  PS.git(s.plansDir, ["add", "--", s.rel]);
  PS.git(s.plansDir, ["commit", "-q", "-m", `plan-sync: ${s.rel}`, "--", s.rel]);
  PS.git(s.plansDir, ["push", "-q", s.bare, "HEAD:refs/heads/main"]);
  PS.git(s.plansDir, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  if (PS.gitTry(s.plansDir, ["rev-parse", `refs/remotes/origin/main:${s.rel}`]) !== blobOf(s)) throw new Error("fixture publish failed");
  s.published = true;
}
const settlePlanAudit = (s) => inScene(s, () => audit.settle(s.sid, MEMBERS[s.member].step, "CONTINUE"));
const armPlanAudit = (s) => inScene(s, () => audit.arm(s.sid, MEMBERS[s.member].step));
const blobOf = (s) => PS.git(s.plansDir, ["hash-object", "--no-filters", s.file]);

// --- PR scenes: copies of one template (bare origin, main, a pushed feature branch) ---
let template = null;
function prTemplate() {
  if (template) return template;
  const dir = `${PS.DIRS.work}/pr-template`;
  F.makeRepo(`${dir}/repo`, PR_ORIGIN);
  F.git(`${dir}/repo`, ["init", "-q", "--bare", "-b", "main", `${dir}/origin.git`]);
  F.git(`${dir}/repo`, ["branch", "main"]);
  F.git(`${dir}/repo`, ["checkout", "-q", F.BRANCH]);
  F.commit(`${dir}/repo`, "feature");
  F.git(`${dir}/repo`, ["push", "-q", `${dir}/origin.git`, "main", F.BRANCH]);
  for (const b of ["main", F.BRANCH]) F.git(`${dir}/repo`, ["update-ref", `refs/remotes/origin/${b}`, b]);
  F.git(`${dir}/repo`, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
  template = dir;
  return dir;
}
// prScene({noAudit, profile, push, issues}): an open PR whose TR5 audit is settled and whose line was never shown.
function prScene(o) {
  const opt = o || {};
  const dir = `${PS.DIRS.work}/${PS.uniq("pr")}`;
  fs.cpSync(prTemplate(), dir, { recursive: true });
  fs.mkdirSync(`${dir}/plans`);
  const s = baseScene("pr", "pr", { plansDir: `${dir}/plans`, bare: `${dir}/origin.git`, cwd: `${dir}/repo`, repo: `${dir}/repo`,
    syncUrl: "off", forge: F.forge(`${dir}/gh`), conf: opt.conf || {}, preloads: opt.preloads || [], env: opt.env || {} });
  if (opt.issues) fs.writeFileSync(`${s.plansDir}/${s.sid}-intent.md`, `# intent\n\n## Issues\n\n${opt.issues}\n\n## Goal\n\nfixture\n`);
  seedSteps(s, "push_branch");
  wf().recordSessionWorktree(s.sid, s.repo);
  wf().setDeliverableType(s.sid, "wf-code");
  wf().setDeliveryProfile(s.sid, Object.assign({ deliveryPath: "pull_request", autoMergePr: "on", origin: "fixture", source: "fixture" }, opt.profile));
  wf().markStep(s.sid, "push_branch", "complete", opt.push || {});
  answerPr(s);
  if (!opt.noAudit) settlePrAudit(s);
  newTurn(s, "start");
  return s;
}
const headOf = (s) => F.head(s.repo);
// answerPr(s, {head, state, merge}): the forge answers for an open, mergeable PR at that head (default: the local head).
function answerPr(s, o) {
  const a = Object.assign({ head: headOf(s), state: "OPEN", merge: "CLEAN" }, o);
  s.forge.gh.setSpec({ rules: [{ match: "^pr view.*(-q|--jq) \\.state", stdout: a.state },
    { match: "^pr view", stdout: F.prView(a.head, { state: a.state, mergeStateStatus: a.merge }) }], fallback: { exit: 1, stderr: "unexpected gh call" } });
}
// noPr(s): the forge has no PR for the branch.
const noPr = (s) => s.forge.gh.setSpec({ rules: [{ match: "^pr view", exit: 1, stderr: "no pull requests found for branch" }],
  fallback: { exit: 1, stderr: "unexpected gh call" } });
function gitPr(s, args) {
  const r = spawnSync("git", ["-C", s.repo].concat(args), { encoding: "utf8", timeout: 30000, env: envOf(s) });
  if (r.status !== 0) throw new Error(`fixture git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
// pushLocal(s): the local head goes to the PR, and the forge shows it.
function pushLocal(s) { gitPr(s, ["push", "-q", "origin", `+HEAD:refs/heads/${F.BRANCH}`]); answerPr(s); }
// pushFromElsewhere(s) -> sha: another clone pushes a commit to the PR branch; this clone does not know it yet.
function pushFromElsewhere(s) {
  const dir = `${PS.DIRS.work}/${PS.uniq("other")}`;
  F.git(s.repo, ["clone", "-q", "-b", F.BRANCH, s.bare, dir]);
  const sha = F.commit(dir, "pushed from another clone");
  F.git(dir, ["push", "-q", "origin", F.BRANCH]);
  answerPr(s, { head: sha });
  return sha;
}
const AU = () => require(path.join(ROOT, "hooks/lib/supervisor-state-writer"));
function armPrAudit(s) {
  const { stepCompleteCause } = require(path.join(ROOT, "hooks/lib/audit-triggers"));
  const r = inScene(s, () => AU().armAuditRun(s.sid, { tr_ids: ["TR5"], cause: stepCompleteCause("user_verification"), cwd: s.repo,
    plans_dir: s.plansDir, plan_session_id: s.sid, launch_shown: true, supersede_unsettled: true }));
  if (!r || !r.ok || !r.audit_run_id) throw new Error(`fixture TR5 arm failed: ${JSON.stringify(r)}`);
  return r.audit_run_id;
}
function settlePrAudit(s, verdict) {
  const id = armPrAudit(s);
  const v = verdict || "CONTINUE";
  const r = inScene(s, () => AU().finalizeAuditRun(s.sid, { audit_run_id: id, verdict: v, verdict_summary: `fixture ${v}` }));
  if (!r || r.accepted !== true) throw new Error(`fixture TR5 finalize failed: ${JSON.stringify(r)}`);
  return id;
}

// --- one scene per member, and a content change for either kind ---
const scene = (member, o) => (member === "pr" ? prScene(o) : planScene(member, o));
// change(s, tag): the approval's subject moves on and is settled again (plan: published + audited; PR: pushed + audited).
function change(s, tag) {
  if (s.kind === "pr") {
    F.commit(s.repo, tag || "change");
    pushLocal(s);
    settlePrAudit(s);
    return;
  }
  fs.writeFileSync(s.file, body(s.member, s.sid, tag || "v2"));
  publish(s);
  settlePlanAudit(s);
}
const commitOfPlans = (s) => PS.git(s.plansDir, ["rev-parse", "refs/remotes/origin/main"]);
// line(s, {commit, head, file}): the plan / PR line a presentation message carries.
function line(s, o) {
  const a = o || {};
  if (s.kind === "pr") return F.prLine(a.head || headOf(s));
  const file = a.file || s.file;
  if (a.reason) return `${s.member}: \`${file}\` (no URL: ${a.reason})`;
  return `${s.member}: ${PS.GH_WEB}/blob/${a.commit || commitOfPlans(s)}/${s.rel} (\`${file}\`)`;
}
// unshown(s, text) -> a reply that leaves the waiting approval without its present line. For a PR it carries
// the line of an older head, so an old line never counts as the present one.
const unshown = (s, text) => (s.kind === "pr" ? `${text}\n\n${line(s, { head: F.git(s.repo, ["rev-parse", "HEAD~1"]) })}` : text);
// cliLine(s) -> the line the real bin/plan-link or bin/pr-link prints, as a turn would copy it.
function cliLine(s) {
  const args = s.kind === "pr" ? ["bin/pr-link"] : ["bin/plan-link", "--step", MEMBERS[s.member].step];
  const r = spawnSync(process.execPath, [path.join(ROOT, args[0])].concat(args.slice(1), ["--session", s.sid]),
    { env: envOf(s), cwd: s.cwd, encoding: "utf8", timeout: 30000, windowsHide: true });
  const hit = String(r.stdout).split(/\r?\n/).find((l) => l.startsWith(`${s.member}: `));
  if (!hit) throw new Error(`fixture ${args[0]} printed no line: ${r.stdout} ${r.stderr}`);
  return hit;
}

// --- hooks ---
// spawnHook(rel, input, env, cwd) -> Promise {code, out, err, json, ms}: json is the last stdout line that parses.
function spawnHook(rel, input, env, cwd) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const c = spawn(process.execPath, [path.join(ROOT, rel)], { env, cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const killer = setTimeout(() => c.kill(), 30000);
    let out = "";
    let err = "";
    c.stdout.on("data", (d) => { out += d; });
    c.stderr.on("data", (d) => { err += d; });
    c.on("close", (code) => {
      clearTimeout(killer);
      let json = null;
      try { json = JSON.parse(out); } catch (_) {
        for (const l of out.split("\n").reverse()) { try { json = JSON.parse(l); break; } catch (_e) { /* not JSON */ } }
      }
      resolve({ code, out, err, json, ms: Date.now() - t0 });
    });
    c.stdin.on("error", () => {});
    c.stdin.end(typeof input === "string" ? input : JSON.stringify(input));
  });
}
const common = (s, o) => ({ session_id: s.sid, transcript_path: s.transcript, cwd: (o && o.cwd) || s.cwd });
const stopInput = (s, text, o) => Object.assign(common(s, o), { hook_event_name: "Stop", stop_hook_active: s.active, last_assistant_message: text });
// stop(s, text, {cwd, env}): the turn's last message is `text` and the assistant stops.
async function stop(s, text, o) {
  tx(s, "assistant", [{ type: "text", text }]);
  const r = await spawnHook("hooks/stop-confirm-plan-guard.js", stopInput(s, text, o), envOf(s, o && o.env), (o && o.processCwd) || s.cwd);
  if (r.json && r.json.decision === "block") s.active = true;
  return r;
}
const command = (s, note) => `echo "<<${MEMBERS[s.member].sentinel}: ${note || "approve the fixture"}>>"`;
const bashInput = (s, event, o) => Object.assign(common(s, o), { hook_event_name: event, tool_name: "Bash",
  tool_input: { command: command(s, o && o.note), description: "approval" } });
// echo(s, {cwd, env}) -> {gate, checkpoint}: the two PreToolUse hooks that decide the sentinel echo
// (a plan sentinel is decided by confirm-checkpoint.js alone, so the gate is spawned only for a PR).
async function echo(s, o) {
  const opt = o || {};
  const input = bashInput(s, "PreToolUse", opt);
  s.toolUse = `toolu_${crypto.randomUUID()}`;
  tx(s, "assistant", [{ type: "tool_use", id: s.toolUse, name: "Bash", input: input.tool_input }]);
  const env = envOf(s, opt.env);
  const [gate, checkpoint] = await Promise.all([
    s.kind === "pr" ? spawnHook("hooks/workflow-gate.js", input, env, s.cwd) : null,
    spawnHook("hooks/confirm-checkpoint.js", input, env, opt.processCwd || s.cwd)]);
  return { gate, checkpoint };
}
// mark(s): the user allowed the dialog; the echo ran and PostToolUse records the approval.
function mark(s, o) {
  const input = Object.assign(bashInput(s, "PostToolUse", o), { tool_response: { stdout: `<<${MEMBERS[s.member].sentinel}: approve the fixture>>\n`, stderr: "", interrupted: false, exit_code: 0 } });
  return spawnHook("hooks/workflow-mark.js", input, envOf(s, o && o.env), s.cwd);
}

// --- the other Stop hooks, on the same Stop as the confirm guard ---
// armAlert(s): a supervisor alert that blocks the next Stop.
function armAlert(s) {
  const p = hook("lib/supervisor-state-writer/shared.js");
  const st = AU().readState(s.sid) || hook("lib/supervisor-state-schema.js").createEmptyState(s.sid);
  Object.assign(st.alert, { cumulative_severity: "error", alert_armed_at: new Date().toISOString(), alert_phase: "pending" });
  p.writeAtomic(p.getStatePath(s.sid, { forWrite: true }), st);
}
// stopAll(s, text, env) -> {confirm, supervisor, c4}: the Stop hooks that can block, on one input at once.
async function stopAll(s, text, env) {
  work(s);
  say(s, text);
  const input = stopInput(s, text);
  const run = (rel) => spawnHook(rel, input, envOf(s, env), s.cwd);
  const [confirm, supervisor, c4] = await Promise.all(["hooks/stop-confirm-plan-guard.js", "hooks/supervisor-guard.js", "hooks/stop-premature-stop-guard.js"].map(run));
  return { confirm, supervisor, c4 };
}
// rivals(JV, mock) -> {OTHERS, nextStep, sceneFor, trustedTurn}: scenes where C4 or Jev also has something to block on;
// JV is tests/hooks/feature-2461-jev/fixture.js and mock its started mock.
function rivals(JV, mock) {
  const claude = `${PS.TMP}/claude-config`;
  // The next step as the workflow would name it, so that C4 has something to block on; "blocked" leaves the stop to Jev.
  const nextStep = (s, action) => ({ NODE_OPTIONS: `${JV.fakeNextStepEnv("x").NODE_OPTIONS} ${envOf(s).NODE_OPTIONS || ""}`,
    FAKE_NEXT_STEP: `stdout:ACTION=${action}\\nNEXT_SKILL=research\\n` });
  const jevEnv = (s) => {
    mock.conv(0.02, { "work-remaining": 0.97, "plain-text-question": 0.97 });
    return Object.assign(nextStep(s, "blocked"), { JEV: "on", TYPESAFE_API_KEY: JV.SENTINEL_KEY, JEV_BASE_URL: mock.url,
      CLAUDE_CONFIG_DIR: claude });
  };
  // trustedTurn(s): a new turn whose prompt-turn file names the transcript, as Jev needs.
  function trustedTurn(s) {
    newTurn(s);
    PS.writePromptTurnFile(s.sid, { turn_id: s.turn.turnId, created_at: PS.iso(Date.now()), transcript_path: s.transcript });
  }
  // sceneFor(m, name, o): the scene in a started workflow, its transcript where Jev trusts it.
  function sceneFor(m, name, o) {
    const s = scene(m, Object.assign({ conf: { JEV_AUTO_CONTINUE: name === "Jev" ? "on" : "off" } }, o));
    wf().markStep(s.sid, "workflow_init", "complete");
    s.transcript = `${claude}/projects/fixture/${s.sid}.jsonl`;
    trustedTurn(s);
    return s;
  }
  return { OTHERS: { C4: (s) => nextStep(s, "invoke"), Jev: jevEnv }, nextStep, sceneFor, trustedTurn };
}

module.exports = {
  ROOT, PS, F, ALL, PLANS, MEMBERS, io, wf, hook, annotate, pause, armAlert, stopAll, rivals,
  body, envOf, inScene, stateOf, stepOf, approvalsOf, newTurn, say, work, refuse, scene, planScene, prScene,
  publish, settlePlanAudit, armPlanAudit, blobOf, headOf, answerPr, noPr, pushLocal, pushFromElsewhere, gitPr,
  armPrAudit, settlePrAudit, change, commitOfPlans, line, unshown, cliLine, spawnHook, stopInput, stop, command, echo, mark, finish: PS.finish,
};
