"use strict";
// tests/hooks/feature-3056-pm-level-guard.js
// Tests: hooks/deny-llm-pm-command.js, hooks/pm-session/names.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, hook-guard
// #3056 condition 10 (MUST): names.js PM_STATE_SKILLS is the one list of state-changing PM skills; each has
// disable-model-invocation: true in its SKILL.md and is denied by the PreToolUse Skill guard (a leading "/"
// stripped, WORKFLOW_OFF no bypass, broken input denied, the deny text asking the user to type the command);
// other skills pass; settings.json registers the guard. Every skills/pm-* directory is in that list or in
// USER_ONLY_SPAWN_SKILLS (#3380: typed by the user only, but no change of PM state), never in both.
// TL3 gap: whether Claude Code honors disable-model-invocation and still runs a typed /pm-* (plan step 12,
// the VSCode extension) is a manual check before merge.

const { isolate, caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-guard-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const ROOT = path.resolve(__dirname, "..", "..");
const GUARD = path.join(ROOT, "hooks", "deny-llm-pm-command.js");
const EXPECTED = ["pm-init", "pm-add", "pm-remove", "pm-rename", "pm-promote", "pm-demote"];
const SID = "30560000-0000-4000-8000-00000000a001";
const names = () => require(path.join(ROOT, "hooks", "pm-session", "names.js"));
const stateSkills = () => names().PM_STATE_SKILLS;
// Its content is checked in feature-3380-pm-spawn-hook.js; with no such export, a skills/pm-spawn fails G2 as unlisted.
const spawnSkills = () => names().USER_ONLY_SPAWN_SKILLS || [];

// guard(stdin) -> {code, out, json}: the hook run as a child with the pinned state dir and no session id.
function guard(stdin) {
  assert.ok(fs.existsSync(GUARD), "hooks/deny-llm-pm-command.js does not exist");
  const env = Object.assign({}, process.env);
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = cp.spawnSync(process.execPath, [GUARD], { cwd: neutral, env, input: stdin, encoding: "utf8", timeout: 20000 });
  let json = null;
  try { json = JSON.parse((r.stdout || "").trim() || "null"); } catch (_) { json = null; }
  return { code: r.status, out: r.stdout || "", err: r.stderr || "", json };
}
const skillInput = (skill, extra) => JSON.stringify(Object.assign({ session_id: SID, hook_event_name: "PreToolUse", tool_name: "Skill", tool_input: { skill } }, extra || {}));
function assertDeny(r, name) {
  const j = r.json || {};
  const h = j.hookSpecificOutput || {};
  assert.strictEqual(j.decision, "block", `${name}: ${r.out} ${r.err}`);
  assert.strictEqual(h.hookEventName, "PreToolUse");
  assert.strictEqual(h.permissionDecision, "deny");
  assert.ok(typeof j.reason === "string" && j.reason.length > 0);
  assert.strictEqual(typeof h.permissionDecisionReason, "string");
  if (name) assert.ok(j.reason.includes(`/${name}`), `the deny text lacks the typed exit /${name}: ${j.reason}`);
}
const assertPass = (r, what) => {
  assert.strictEqual(r.code, 0, `${what}: ${r.err}`);
  const h = (r.json && r.json.hookSpecificOutput) || {};
  assert.ok(!(r.json && r.json.decision === "block") && h.permissionDecision !== "deny", `${what} denied: ${r.out}`);
};
function frontmatter(file) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(file, "utf8"));
  return m ? m[1].split(/\r?\n/) : [];
}

caseBegin("pm-level-guard-state-skills-list", "hooks/pm-session/names.js");
test("G1 PM_STATE_SKILLS is exactly the six state-changing PM skills", () => {
  assert.deepStrictEqual([...stateSkills()].sort(), [...EXPECTED].sort());
});
caseEnd();

caseBegin("pm-level-guard-state-skills-cover-pm-dirs", "hooks/pm-session/names.js");
test("G2 every skills/pm-* directory is in exactly one of the two lists, and each listed skill has disable-model-invocation: true", () => {
  const listed = [...stateSkills(), ...spawnSkills()];
  const dirs = fs.readdirSync(path.join(ROOT, "skills")).filter((d) => d.startsWith("pm-") && fs.existsSync(path.join(ROOT, "skills", d, "SKILL.md")));
  for (const d of dirs) assert.ok(listed.includes(d), `skills/${d} is in neither PM_STATE_SKILLS nor USER_ONLY_SPAWN_SKILLS`);
  assert.strictEqual(new Set(listed).size, listed.length, `a skill is listed twice: ${listed}`);
  for (const name of listed) {
    const f = path.join(ROOT, "skills", name, "SKILL.md");
    assert.ok(fs.existsSync(f), `skills/${name}/SKILL.md missing`);
    assert.ok(frontmatter(f).some((l) => /^disable-model-invocation:\s*true\s*$/.test(l)), `${name}: no disable-model-invocation: true`);
  }
});
caseEnd();

caseBegin("pm-level-guard-denies-listed", "hooks/deny-llm-pm-command.js");
test("G3 the guard denies every listed skill, with or without a leading slash, and names the typed exit", () => {
  for (const name of stateSkills()) {
    assertDeny(guard(skillInput(name)), name);
    assertDeny(guard(skillInput(`/${name}`)), name);
  }
});
caseEnd();

caseBegin("pm-level-guard-passes-others", "hooks/deny-llm-pm-command.js");
test("G4 other skills pass: resume-session, wf-init, run-tests and a non-PM pm-like name", () => {
  for (const name of ["resume-session", "wf-init", "run-tests", "pm"]) assertPass(guard(skillInput(name)), name);
});
caseEnd();

caseBegin("pm-level-guard-fail-closed", "hooks/deny-llm-pm-command.js");
test("G5 broken input is denied (fail-closed)", () => {
  for (const bad of ["", "{not json", JSON.stringify({ tool_name: "Skill" }), JSON.stringify({ tool_name: "Skill", tool_input: { skill: 7 } })]) {
    assertDeny(guard(bad), null);
  }
});
caseEnd();

caseBegin("pm-level-guard-no-workflow-off-bypass", "hooks/deny-llm-pm-command.js");
test("G6 WORKFLOW_OFF does not bypass the guard", () => {
  const marker = path.join(process.env.WORKFLOW_STATE_DIR, `${SID}.workflow-off`);
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, "test reason\n");
  try {
    assert.ok(require(path.join(ROOT, "hooks", "lib", "session-markers.js")).isWorkflowOff(SID), "the marker is not seen as WORKFLOW_OFF");
    assertDeny(guard(skillInput("pm-promote")), "pm-promote");
  } finally {
    fs.rmSync(marker, { force: true });
  }
});
caseEnd();

caseBegin("pm-level-guard-settings-registration", "hooks/deny-llm-pm-command.js");
test("G7 settings.json registers the guard under the PreToolUse Skill matcher with timeout 15", () => {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
  const hooks = ((s.hooks || {}).PreToolUse || []).filter((e) => e.matcher === "Skill").flatMap((e) => e.hooks || []);
  const mine = hooks.filter((h) => String(h.command).includes("hooks/deny-llm-pm-command.js"));
  assert.strictEqual(mine.length, 1, JSON.stringify(hooks));
  assert.strictEqual(mine[0].timeout, 15);
});
caseEnd();

// A pasted /pm-* records the state in the UserPromptSubmit writer, but the model's Skill call is refused; the guard
// text then sends the model to SKILL.md, only when the writer's `[pm-session] op=<op>` note is in the conversation.
caseBegin("pm-level-guard-denies-prefixed", "hooks/deny-llm-pm-command.js");
test("G8 a prefixed PM skill name is denied, matched on the part after the last ':', and the text names the bare /pm-xxx", () => {
  const cases = [["userSettings:pm-promote", "pm-promote"], ["plugin:pm-add", "pm-add"], ["/userSettings:pm-init", "pm-init"],
    ["a:b:pm-demote", "pm-demote"], ["UserSettings:PM-Rename", "pm-rename"]];
  for (const [skill, name] of cases) {
    const r = guard(skillInput(skill));
    assertDeny(r, name);
    assert.ok(!r.json.reason.includes(`/${skill}`), `${skill}: the deny text names the prefixed form: ${r.json.reason}`);
  }
});
caseEnd();

caseBegin("pm-level-guard-passes-prefixed-others", "hooks/deny-llm-pm-command.js");
test("G9 a prefixed non-PM name passes: the part after the last ':' decides", () => {
  for (const name of ["userSettings:run-tests", "pm-add:run-tests", "plugin:pm"]) assertPass(guard(skillInput(name)), name);
});
caseEnd();

caseBegin("pm-level-guard-conditional-guidance", "hooks/deny-llm-pm-command.js");
test("G10 the deny text of every listed skill is conditional guidance: run SKILL.md only when the writer's op note is present", () => {
  for (const name of stateSkills()) {
    const r = guard(skillInput(name));
    assertDeny(r, name);
    const why = r.json.reason;
    const op = name.replace(/^pm-/, "");
    assert.ok(why.includes(`[pm-session] op=${op}`), `${name}: no [pm-session] op=${op}: ${why}`);
    const m = new RegExp(`([^\\s\`'"()]*skills/${name}/SKILL\\.md)`).exec(why);
    assert.ok(m, `${name}: no forward-slash path ending skills/${name}/SKILL.md: ${why}`);
    assert.ok(!m[1].includes("\\"), `${name}: the SKILL.md path carries a backslash: ${m[1]}`);
    assert.match(why, /only when/i, `${name}: ${why}`);
    assert.match(why, /do nothing/i, `${name}: ${why}`);
    assert.match(why, /type/i, `${name}: the user-typed exit is gone: ${why}`);
    assert.strictEqual(r.json.hookSpecificOutput.permissionDecisionReason, why);
  }
});
caseEnd();
