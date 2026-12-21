"use strict";
// Fragment of tests/hooks/feature-3228-session-wait.js: hooks/block-session-wait-write.js spawned as the PreToolUse
// hook (detail S5). No case markers: the dispatcher wraps each call. ctx: the dispatcher's fixtures.
// Output shape assumed as hooks/block-main-audit-verdict.js: {decision:"block", reason} or {decision:"approve"}, exit 0.
// The allow path: a PML2 of o/r (a seeded PM state with an o/r pml2 record) sets a wait on a workflow session whose
// issue o/r#7701 has no assigned PM on the fake forge board (pmCandidatesOf -> decided, no-owner; S3 row 6).

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

module.exports = function guardCases(ctx) {
  const { P, W, nextSid, workflowWithIssue, waitOf } = ctx;
  const HOOK = path.join(P.ROOT, "hooks", "block-session-wait-write.js");
  const CLI = 'node "$AGENTS_MAIN_ROOT/bin/pm-state"';

  // run(o) -> {rc, json, out}: the hook over one PreToolUse input; o: {sid, cmd, tool, agentId, raw}.
  function run(o) {
    const env = Object.assign({}, process.env);
    delete env.CLAUDE_CODE_SESSION_ID;
    const tool = o.tool || "Bash";
    const body = { session_id: o.sid, hook_event_name: "PreToolUse", tool_name: tool, tool_input: { command: o.cmd } };
    if (o.sid === undefined) delete body.session_id;
    if (o.agentId !== undefined) body.agent_id = o.agentId;
    const r = spawnSync(process.execPath, [HOOK], { input: o.raw !== undefined ? o.raw : JSON.stringify(body), env, encoding: "utf8", timeout: 60000, cwd: W.home });
    let json = null;
    try { json = JSON.parse(String(r.stdout || "").trim()); } catch (_) { json = null; }
    return { rc: r.status, json, out: `${r.stdout || ""}${String(r.stderr || "").slice(0, 300)}` };
  }
  const blocked = (r, re) => {
    assert.ok(r.rc === 0 && r.json && r.json.decision === "block" && typeof r.json.reason === "string" && r.json.reason, JSON.stringify(r));
    if (re) assert.match(r.json.reason, re);
  };
  const approved = (r) => assert.ok(r.rc === 0 && r.json && r.json.decision === "approve", JSON.stringify(r));
  const TYPED = /\/session-wait/;

  // pml2() -> the sid of a live PML2 PM of o/r in the pinned state dir (PM id migration recorded done).
  let pml2Sid = null;
  function pml2() {
    if (pml2Sid) return pml2Sid;
    W.migrationDone(true);
    pml2Sid = nextSid();
    P.seedPm(pml2Sid, Object.assign(P.pm({ id: "pm-waitpml2aa", name: "PM-wait-pml2", issues: [] }), { pml2: { repos: [{ repo: "o/r", at: "2026-11-01T00:00:00.000Z" }], all: null } }), { wfInit: "complete" });
    return pml2Sid;
  }

  return {
    allow() {
      test("a single bin/pm-state wait call by the PML2 of the repo (no assigned PM) is approved and writes nothing itself", () => {
        const t = workflowWithIssue();
        W.G.setMap({ "o/r#7701": { parent: null, labels: [] } });
        const r = run({ sid: pml2(), cmd: `${CLI} wait --session ${t} --on #7600` });
        approved(r);
        assert.strictEqual(waitOf(t), undefined, "the hook itself must not set the wait");
      });
      test("bin/pm-state waits passes, from the main conversation and from a subagent", () => {
        approved(run({ sid: nextSid(), cmd: `${CLI} waits` }));
        approved(run({ sid: nextSid(), cmd: `${CLI} waits --all`, agentId: "agent-3228" }));
      });
      const UNRELATED = [
        "git add hooks/lib/session-wait/write.js",
        "grep session_wait_set hooks/workflow-state/state-io/events.js",
        `${CLI} show`,
        `${CLI} owner --issue 7701`,
        "node bin/other-cli wait --session x",
      ];
      for (const cmd of UNRELATED) {
        test(`no over-blocking: ${cmd} is approved`, () => {
          approved(run({ sid: nextSid(), cmd, agentId: "agent-3228" }));
        });
      }
    },

    refuse() {
      test("a subagent calling bin/pm-state wait is blocked (Bash and PowerShell); the reason names the typed command", () => {
        const t = workflowWithIssue();
        blocked(run({ sid: pml2(), cmd: `${CLI} wait --session ${t} --on #7600`, agentId: "agent-3228" }), TYPED);
        blocked(run({ sid: pml2(), tool: "PowerShell", cmd: `${CLI} wait --session ${t} --clear`, agentId: "agent-3228" }), TYPED);
      });
      test("the target session setting or clearing its own wait is blocked", () => {
        const t = workflowWithIssue();
        blocked(run({ sid: t, cmd: `${CLI} wait --session ${t} --on #7600` }), TYPED);
        blocked(run({ sid: t, cmd: `bin/pm-state wait --session ${t} --clear` }), TYPED);
      });
      const t0 = P.uuid(0x3228b0ff);
      const UNPARSABLE = [
        ["a compound command", `${CLI} wait --session ${t0} --on #7600 && echo done`],
        ["an env prefix", `CLAUDE_CODE_SESSION_ID=${t0} ${CLI} wait --session ${t0} --on #7600`],
        ["a variable expansion", `${CLI} wait --session $SID --on #7600`],
        ["a pipe", `${CLI} wait --session ${t0} --clear | cat`],
        ["a command substitution", `${CLI} wait --session $(cat sid.txt) --clear`],
        ["no --session", `${CLI} wait --on #7600`],
      ];
      for (const [name, cmd] of UNPARSABLE) {
        test(`an unparsable wait call (${name}) is blocked; the reason asks for a single bin/pm-state wait call and names the typed command`, () => {
          const r = run({ sid: pml2(), cmd });
          blocked(r, /bin\/pm-state wait/);
          assert.match(r.json.reason, TYPED);
        });
      }
      test("fail-closed: a wait call in an input without session_id is blocked", () => {
        blocked(run({ sid: undefined, cmd: `${CLI} wait --session ${t0} --on #7600` }));
      });
      test("WORKFLOW_OFF of the caller does not open the guard", () => {
        const t = workflowWithIssue();
        const caller = pml2();
        const dir = P.load("hooks/workflow-state").getSessionStateDir(caller);
        const marker = path.join(dir, `${caller}.workflow-off`);
        fs.writeFileSync(marker, "fixture\n");
        try {
          blocked(run({ sid: caller, cmd: `${CLI} wait --session ${t} --on #7600`, agentId: "agent-3228" }));
        } finally {
          fs.rmSync(marker, { force: true });
        }
      });
    },
  };
};
