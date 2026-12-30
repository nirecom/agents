"use strict";
// Shared #3382 fixture: sessions standing at the close, their transcripts, and real child-process runs of the
// renderers, the Stop hooks and the closing CLI. Not a test on its own.
// The caller runs harness isolate() first, so WORKFLOW_STATE_DIR / WORKFLOW_PLANS_DIR are pinned.

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const F = require("../hooks/feature-2852-reset-allowance/fixture");

const DEFAULT_ENV = Object.fromEntries(["CC_RESTART", "VSCODE_RELOAD", "INSTALLER_RERUN", "OS_REBOOT"]
  .flatMap((k) => [[`${k}_REQUIRED`, "not_required"], [`${k}_REASON`, ""]]));

const REPORT = "final-report";
const FINDINGS = "session-close-findings";
const GATE = "pre_final_report_gate";
const FINAL = "final_report";
const RENDERERS = { [REPORT]: "bin/render-final-report.js", [FINDINGS]: "bin/session-close-render-sc7.js" };
const DISPLAY = "hooks/stop-verbatim-display-guard.js";
const RANKED = "hooks/stop-ranked-blockers.js";
const PREMATURE = "hooks/stop-premature-stop-guard.js";
const COMPLETE = "bin/session-close-complete.js";
const ALERT_PHASE = "skills/session-close/scripts/close-alert-phase.sh";

const base = () => {
  const root = path.dirname(process.env.WORKFLOW_STATE_DIR);
  const d = { cwd: path.join(root, "v-project"), transcripts: path.join(root, "v-transcripts"), home: path.join(root, "v-home") };
  for (const p of [d.cwd, path.join(d.transcripts, "p"), d.home, process.env.WORKFLOW_STATE_DIR, process.env.WORKFLOW_PLANS_DIR]) fs.mkdirSync(p, { recursive: true });
  return d;
};

function childEnv(extra) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(CLAUDECODE$|CLAUDE_CODE_SESSION_ID$|CONFIRM_|ENFORCE_|AUTO_MERGE_)/.test(k)) delete env[k];
  const d = base();
  return Object.assign(env, {
    CONV_LANG: "english", ENFORCE_WORKFLOW: "on", ENFORCE_WORKTREE: "on", HOME: d.home, USERPROFILE: d.home,
    CLAUDE_PROJECT_DIR: d.cwd, CLAUDE_TRANSCRIPT_BASE_DIR: d.transcripts,
  }, extra || {});
}

function spawn(program, rel, args, { env, input, cwd } = {}) {
  assert.ok(fs.existsSync(path.join(F.ROOT, rel)), `NOT YET IMPLEMENTED: ${rel}`);
  const r = spawnSync(program, [F.fwd(path.join(F.ROOT, rel)), ...args], {
    cwd: cwd || base().cwd, env: childEnv(env), encoding: "utf8", timeout: 90000, input: input === undefined ? "" : input,
  });
  assert.ok(!r.error && r.status !== null, `${rel} ran to its end: ${r.error || r.signal}`);
  return { rc: r.status, out: r.stdout, err: r.stderr };
}
const run = (rel, args, opts) => spawn(process.execPath, rel, args || [], opts);
const runBash = (rel, args, opts) => spawn("bash", rel, args || [], opts);

const controlFile = (sid, name) => {
  const dir = path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
};
const writeControl = (sid, name, value) => fs.writeFileSync(controlFile(sid, name), JSON.stringify(value));
const writeEnvFile = (sid, over) => writeControl(sid, "final-report-env.json", { ...DEFAULT_ENV, ...over });

// newSession(tag, opts) -> sid (a UUID, so no plan artifact name is read as part of it). Every step before `from` (default the closing gate) is complete by this session,
// except those in `without`; the supervisor reviews of those steps are over.
function newSession(tag, { from = GATE, without = [], deliveryPath, deliverable, state = {}, extra = [] } = {}) {
  base();
  assert.match(tag, /^[\w-]+$/, "fixture: a session tag");
  const sid = crypto.randomUUID();
  const steps = F.completeRange("workflow_init", from).filter((e) => !without.includes(e.step)).concat(extra)
    .map((e) => (e.kind === "step_status" ? { ...e, origin: "mark-step" } : e));
  const s = F.seed(sid, steps, { cwd: base().cwd, deliveryPath });
  F.setTop(sid, { ...(deliverable ? { deliverable_type: deliverable } : {}), ...state });
  F.writeIntent(sid);
  writeEnvFile(sid);
  const settled = s.events.filter((e) => e.kind === "step_status").map((e) => `${e.step}#${e.seq}`);
  assert.ok(F.mod("hooks/lib/supervisor-state-writer/audit-run.js").consumeTransitions(sid, settled), "fixture: reviews settled");
  user(sid, "Close the session.");
  return sid;
}

// --- transcript ---------------------------------------------------------------------------------
const transcriptPath = (sid) => path.join(base().transcripts, "p", `${sid}.jsonl`);
let last = 0;
const now = () => { last = Math.max(last + 1, Date.now() + 2); return new Date(last).toISOString(); };
const texts = new Map();

function push(sid, entry) {
  const e = { uuid: crypto.randomUUID(), sessionId: sid, timestamp: now(), ...entry };
  fs.appendFileSync(transcriptPath(sid), `${JSON.stringify(e)}\n`);
  return e;
}
const user = (sid, text, extra) => push(sid, { type: "user", message: { role: "user", content: text }, ...extra });
const assistant = (sid, content, { id = crypto.randomUUID(), ...extra } = {}) =>
  push(sid, { type: "assistant", message: { id, role: "assistant", content }, ...extra });
function say(sid, text, extra) {
  texts.set(sid, text);
  return assistant(sid, [{ type: "text", text }], extra);
}

// call(sid, command, opts) — one shell tool call. opts.result: "ok" | "exit1" | "hook" | "permission" | "none".
const RESULTS = {
  ok: { content: "ok" },
  exit1: { is_error: true, content: "Exit code 1\nrefused" },
  exit3: { is_error: true, content: "Exit code 3\nrefused" },
  hook: { is_error: true, content: "PreToolUse:Bash hook error: [node guard.js]: blocked" },
  permission: { is_error: true, content: "The user doesn't want to proceed with this tool use. The tool use was rejected." },
};
function call(sid, command, { result = "ok", tool = "Bash", extra } = {}) {
  const id = `toolu_${crypto.randomUUID()}`;
  assistant(sid, [{ type: "tool_use", id, name: tool, input: { command } }], extra);
  if (result !== "none") answer(sid, id, result, extra);
  return id;
}
const answer = (sid, id, result, extra) => push(sid, { type: "user", ...extra,
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, ...RESULTS[result] }] } });

// feedback(sid, reason, form) — what a Stop block leaves in the transcript, in either of its two forms.
function feedback(sid, reason, form = "attachment") {
  if (form === "meta") return user(sid, `Stop hook feedback:\n${reason}`, { isMeta: true });
  return push(sid, { type: "attachment", attachment: { type: "hook_blocking_error", hookEvent: "Stop", hookName: "Stop",
    blockingError: { blockingError: reason, command: "node hook.js" } } });
}

const PRINTED = { alert: "supervisor", audit: "supervisor-audit" };
// launch(sid, subagentType, toolUseId) — a background Agent launch that has not finished.
function launch(sid, subagentType) {
  const id = `toolu_${crypto.randomUUID()}`;
  const agentId = `a${crypto.randomUUID().slice(0, 8)}`;
  assistant(sid, [{ type: "tool_use", id, name: "Agent", input: { subagent_type: subagentType, description: "review", prompt: "review", run_in_background: true } }]);
  push(sid, { type: "user", toolUseResult: { isAsync: true, status: "async_launched", agentId },
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "Async agent launched successfully." }] } });
  return id;
}

// --- registry -----------------------------------------------------------------------------------
const registryPath = (sid, kind) => controlFile(sid, `verbatim-display-${kind}.json`);
const readRegistry = (sid, kind) => {
  assert.ok(fs.existsSync(registryPath(sid, kind)), `${kind} is registered`);
  return JSON.parse(fs.readFileSync(registryPath(sid, kind), "utf8"));
};
const writeRegistry = (sid, kind, value) => fs.writeFileSync(registryPath(sid, kind), typeof value === "string" ? value : JSON.stringify(value));

// placeEntry(sid, kind, body, opts) — a registration written without the renderer; `shown` sets shown_at.
function placeEntry(sid, kind, body, { registeredAt = now(), shown = false } = {}) {
  const id = crypto.createHash("sha256").update(`${kind}\n${body}\n${registeredAt}`).digest("hex").slice(0, 16);
  const file = registryPath(sid, kind);
  const reg = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { draft: null, entries: [] };
  reg.entries.push({ id, body, registered_at: registeredAt, shown_at: shown ? now() : null });
  writeRegistry(sid, kind, reg);
  return id;
}
const placeShown = (sid, kind, body) => placeEntry(sid, kind, body, { shown: true });

const loose = require("./verbatim-display-fixture/loose-transcript")({ registryPath, placeEntry });
const scenes = require("./verbatim-display-fixture/scenes")({ F, base, childEnv, newSession });

// --- runs ---------------------------------------------------------------------------------------
// render(sid, kind, {translations, env}) -> {rc, result, draft, status, content}: the CLI's header and what follows `---`.
function render(sid, kind = REPORT, { translations, env, cwd } = {}) {
  const r = run(RENDERERS[kind], ["--session", sid, ...(translations ? ["--translations", translations] : [])], { env, cwd });
  const cut = r.out.indexOf("\n---\n");
  const head = (cut < 0 ? r.out : r.out.slice(0, cut)).split("\n");
  const field = (name) => ((head.find((l) => l.startsWith(`${name}=`)) || "").slice(name.length + 1).trim() || null);
  return { ...r, result: /^RESULT=/.test(head[0]) ? field("RESULT") : null, draft: field("DRAFT"), status: field("STATUS"), content: cut < 0 ? "" : r.out.slice(cut + 5) };
}
// register(sid, kind, opts) -> the body the renderer printed after `---`; any other answer fails the case.
function register(sid, kind = REPORT, opts) {
  const r = render(sid, kind, opts);
  assert.strictEqual(r.result, "BODY", `${kind} rendered as RESULT=BODY: rc ${r.rc} ${r.out.slice(0, 80)} ${r.err.slice(0, 200)}`);
  return r.content.replace(/\n+$/, "");
}
function display(sid, kind = REPORT, opts) {
  const body = register(sid, kind, opts);
  say(sid, body);
  return body;
}
function status(sid, kind = REPORT, opts) {
  const r = run("bin/verbatim-display", ["status", "--session", sid, "--kind", kind], opts);
  const m = /^STATUS=(\S+)/.exec(r.out);
  const cut = r.out.indexOf("\n---\n");
  return { ...r, status: m && m[1], body: cut < 0 ? null : r.out.slice(cut + 5).replace(/\n+$/, "") };
}

// --- translations -------------------------------------------------------------------------------
// items(r) -> {number: source text} of a TRANSLATE / MISSING answer.
function items(r) {
  const out = {};
  for (const line of r.content.split("\n")) {
    const m = /^\s*["[(#-]*\s*(\d+)["\])]*\s*[.:)\t|]\s*(.*\S)\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  assert.ok(Object.keys(out).length > 0, `numbered items are listed: ${r.out}`);
  return out;
}
const translationsPath = (sid, kind = REPORT) => path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-display-translations-${kind}.draft.json`);
// submit(sid, kind, value, env) — writes the translations file (a string is written as is) and renders with it.
function submit(sid, kind, value, env) {
  const file = translationsPath(sid, kind);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return render(sid, kind, { translations: file, env });
}
const translated = (n) => `zz-translated-${n}-zz`;
const translate = (numbers) => Object.fromEntries(numbers.map((n) => [n, translated(n)]));

const PROSE = {
  title: "Fix the closing report", reason: "The hook table changed.", bug: "The build stops on a missing file.",
  fenced: "The second run waits forever.", finding: "The release notes miss one change.",
  command: "git status", path: "src/app/main.js",
};
// proseSession(tag, opts) -> sid whose report holds prose of every kind, and a code fence with prose, a command and a path.
function proseSession(tag, opts) {
  const sid = newSession(tag, opts);
  const notes = path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-backup.md`);
  fs.writeFileSync(notes, `# Worktree Notes\n\n## BugsFound\n- ${PROSE.bug} <!-- severity: high -->\n  \`\`\`\n  ${PROSE.command}\n  ${PROSE.path}\n  ${PROSE.fenced}\n  \`\`\`\n\n## RelatedTasks\n\n## NextTasks\n`);
  writeEnvFile(sid, { PR_NUMBER: "12", PR_TITLE: PROSE.title, PR_STATE: "MERGED", PR_URL: "https://example.com/pull/12",
    BRANCH: "feature/x", CC_RESTART_REQUIRED: "required", CC_RESTART_REASON: PROSE.reason, NOTES_BACKUP_PATH: F.fwd(notes) });
  return sid;
}

// stop(sid, hook, {active, input, env}) -> {rc, block, reason, notice, context}
function stop(sid, hook, { active = false, input, env } = {}) {
  const r = run(hook, [], { env, input: JSON.stringify({
    session_id: sid, hook_event_name: "Stop", stop_hook_active: active, cwd: base().cwd,
    transcript_path: transcriptPath(sid), last_assistant_message: texts.get(sid) || "", ...input,
  }) });
  let json = null;
  try { json = JSON.parse(r.out.trim().split("\n").pop()); } catch (_) { /* no output */ }
  return { ...r, json, block: !!json && json.decision === "block", reason: String((json && json.reason) || ""),
    notice: String((json && json.systemMessage) || ""),
    context: String((json && json.hookSpecificOutput && json.hookSpecificOutput.additionalContext) || "") };
}

// The three remaining steps the model runs itself, as the skill writes them.
const LEFTOVER = {
  "pm-notify": () => 'node "$AGENTS_MAIN_ROOT"/bin/pm-notify close',
  "pm-instructions": () => 'node "$AGENTS_MAIN_ROOT/bin/pm-instructions" --timing after-final-report',
  "worktree-notes-triage": (sid) => `node "$AGENTS_MAIN_ROOT/bin/worktree-notes-triage.js" resolve --caller session-close --session-id "${sid}"`,
};
const runLeftovers = (sid, omit = []) => {
  for (const [name, cmd] of Object.entries(LEFTOVER)) if (!omit.includes(name)) call(sid, cmd(sid));
};

const completeCommand = (sid) => `node "$AGENTS_MAIN_ROOT/bin/session-close-complete.js" --session ${sid}`;
// complete(sid, {own}) — runs the closing CLI as the main conversation would, its own open tool_use in the
// transcript unless own is false.
function complete(sid, { own = true, env } = {}) {
  const id = own ? call(sid, completeCommand(sid), { result: "none" }) : null;
  const r = run(COMPLETE, ["--session", sid], { env });
  if (id) answer(sid, id, r.rc === 0 ? "ok" : "exit3");
  return r;
}
const closeAlertPhase = (sid, opts) => runBash(ALERT_PHASE, [sid], opts);

// --- state --------------------------------------------------------------------------------------
const marks = (sid) => [GATE, FINAL].map((s) => (F.read(sid).steps[s] || {}).status || "pending");
const rawState = (sid) => fs.readFileSync(F.statePath(sid), "utf8");
const workflowOff = (sid) => fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.workflow-off`), "off");
const abort = (sid) => F.append(sid, [{ kind: "workflow_aborted", reason: "test abort", origin: "abort-sentinel", provenance: "declared" }]);
// nextCycle(sid) — closes the cycle in the stream and starts a new one now, back at the closing gate.
function nextCycle(sid) {
  const at = now();
  F.append(sid, [F.cycleBoundary(1), ...F.completeRange("workflow_init", GATE)]
    .map((e) => (e.kind === "step_status" ? { ...e, origin: "mark-step", at } : { ...e, at })));
}

const supervisorPath = (sid) => controlFile(sid, "supervisor-state.json");
const supervisor = (sid) => JSON.parse(fs.readFileSync(supervisorPath(sid), "utf8"));
function patchSupervisor(sid, { alert, audit }) {
  const s = supervisor(sid);
  Object.assign(s.alert, alert);
  Object.assign(s.audit, audit);
  fs.writeFileSync(supervisorPath(sid), JSON.stringify(s));
}
const breakSupervisor = (sid) => fs.writeFileSync(supervisorPath(sid), "{ not json");
const addFindings = (sid, details = ["The release notes miss one change."]) => patchSupervisor(sid, { alert: {
  findings: details.map((detail) => ({ categories: ["workflow"], severity: "warning", detail })), cumulative_severity: "warning",
} });
const surfacedAt = (sid) => supervisor(sid).alert.findings_surfaced_at;

const marksIn = (reason) => [...reason.matchAll(/\[stop-block:[^\]]+\]/g)].map((m) => m[0]);
const TWO_EXITS = [/WORKFLOW_OFF/, /abort/i];
const assertTwoExits = (text, label) => { for (const re of TWO_EXITS) assert.match(text, re, `${label}: names the exit ${re}`); };

module.exports = {
  F, REPORT, FINDINGS, GATE, FINAL, DISPLAY, RANKED, PREMATURE, COMPLETE, ALERT_PHASE, PRINTED, LEFTOVER,
  base, childEnv, run, runBash, newSession, DEFAULT_ENV, writeEnvFile, writeControl, controlFile, now, push, user, assistant, say, call, answer, feedback, launch,
  transcriptPath, registryPath, readRegistry, writeRegistry, placeEntry, placeShown, ...loose, ...scenes,
  items, submit, translated, translate, PROSE, proseSession, render, register, display, status, stop, runLeftovers, completeCommand, complete, closeAlertPhase,
  marks, rawState, workflowOff, abort, nextCycle, supervisorPath, supervisor, patchSupervisor, breakSupervisor, addFindings, surfacedAt,
  marksIn, assertTwoExits,
};
