"use strict";
// Tests: bin/session-handover, bin/resume-session-detect, install/settings-allow-commands.txt, settings.json, hooks/bash-guard/allow.js, hooks/gate-session-handover.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: a handover runs under `--permission-mode manual` with nobody at the dialog, so the commands it makes the model
// run must be approved by the PreToolUse hooks: every hook registered for Bash, as settings.json runs it.
// TL3 gap: whether the host shows no dialog for the hooks' combined answer inside a live session.
// Closest-to-action mitigation: the registered hook processes on the PreToolUse payload of each command.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const F = require("../lib/session-handover-fixture");

const { P } = F;
after(F.cleanup);

const HOOK_RE = /^node "\$AGENTS_MAIN_ROOT\/(hooks\/[^"]+\.js)"(.*)$/;

function bashHooks() {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(P.ROOT, "settings.json"), "utf8"));
  const groups = (hooks.PreToolUse || []).filter((g) => !g.matcher || g.matcher === "*" || g.matcher.split("|").includes("Bash"));
  return groups.flatMap((g) => g.hooks).map((h) => {
    const m = HOOK_RE.exec(h.command);
    assert.ok(m, `a PreToolUse hook this test cannot run: ${h.command}`);
    return { rel: m[1], args: m[2].trim().split(/\s+/).filter(Boolean) };
  });
}

// run(hook, input) -> {rel, code, decision}; decision is what the hook says about the permission, or null.
function run({ rel, args }, input) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.CLAUDE_CODE_SESSION_ID;
    const child = spawn(process.execPath, [path.join(P.ROOT, rel), ...args], { cwd: F.REPO, env, timeout: 60000 });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.resume();
    child.on("error", reject);
    child.on("close", (code) => {
      let json = {};
      try { json = JSON.parse(out); } catch { /* no decision */ }
      resolve({ rel, code, decision: (json.hookSpecificOutput || {}).permissionDecision || json.decision || null });
    });
    child.stdin.end(JSON.stringify(input));
  });
}

async function approved(sid, command) {
  const input = { session_id: sid, cwd: F.REPO, hook_event_name: "PreToolUse", permission_mode: "manual", tool_name: "Bash", tool_use_id: "t1", tool_input: { command } };
  const answers = await Promise.all(bashHooks().map((h) => run(h, input)));
  const against = answers.filter((a) => a.code !== 0 || ["deny", "block", "ask"].includes(a.decision));
  assert.deepStrictEqual(against, [], command);
  assert.ok(answers.some((a) => a.decision === "approve" || a.decision === "allow"), `nothing approves: ${command}`);
}

const handover = (verb, sid) => `node "$AGENTS_MAIN_ROOT/bin/session-handover" ${verb} --session ${sid}`;

caseBegin("handover-approval-upstream", "bin/session-handover");
test("the offered session runs ready and none without a prompt", async () => {
  const sid = F.background(F.workflowAt("run_tests", { skipped: ["review_tests"] }));
  F.putControl(sid, { compactions: F.DUE, armed_step: "write_code", offered_at: F.iso(F.T0) });
  for (const verb of ["ready", "none"]) await approved(sid, handover(verb, sid));
});
test("session-handover is on the allow list, so the self-script allow answers for it", () => {
  const { parse } = require(path.join(P.ROOT, "hooks/lib/command-ir"));
  const { matchSelfScript } = require(path.join(P.ROOT, "hooks/bash-guard/allow.js"));
  const { ALLOW_CODES } = require(path.join(P.ROOT, "hooks/bash-guard/reasons"));
  assert.strictEqual(matchSelfScript(parse(handover("ready", F.nextSid())), { cwd: F.REPO }), ALLOW_CODES.SELF_SCRIPT);
});
caseEnd();

caseBegin("handover-approval-downstream", "bin/resume-session-detect");
test("the session taking over runs the --ticket command without a prompt", async () => {
  const sid = F.workflowAt("run_tests");
  const from = F.nextSid();
  const { attachId } = F.launched(sid);
  const t = F.putTicket({ upstream: { sid: from }, downstream: { sid, attach_id: attachId } });
  F.putControl(sid, { as_downstream: t.ticket_id });
  await approved(sid, `node "$AGENTS_MAIN_ROOT/bin/resume-session-detect" --from ${from} --ticket ${t.ticket_id}`);
});
caseEnd();
