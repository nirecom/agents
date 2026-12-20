#!/usr/bin/env node
// PreToolUse hook (#3228): bin/pm-state wait sets or clears another session's wait state, and the CLI itself judges
// no permission, so this hook judges every call before it runs (authority.js judgeWaitWrite). Only a strictly parsed
// single call is judged; anything else that names bin/pm-state with a `wait` token blocks, and so does an error.
// Exits (ARP-EXBG): the user's /session-wait typed command, or the user running the CLI in an outside terminal.

"use strict";

const { readHookInput, readFailureReason } = require("./lib/read-stdin");
const { isSubagentCall } = require("./lib/subagent-detect");
const { isCommandTool, isPowerShellTool, commandListOf } = require("./lib/tool-command-text");
const { binRe, strictCall, codeOf } = require("./block-main-audit-verdict");

const HOOK_NAME = "block-session-wait-write";
const PM_STATE_RE = binRe("pm-state");
const WAIT_TOKEN_RE = /(^|[\s"'])wait(?=$|[\s"'])/;
const SID_RE = /^[A-Za-z0-9_-]+$/;
const TYPED = "/session-wait --session <sid> <ref>… (or clear)";
const UNPARSED = `[${HOOK_NAME}] bin/pm-state wait is judged only as one standalone call ` +
  "(bin/pm-state wait --session <sid> --on <ref> [--on <ref>…] | --clear) with no env prefix, variable, pipe or chaining, an own-repo ref written as N (a shell drops #N as a comment); " +
  `rewrite it so, or ask the user to type ${TYPED}.`;

// waitArgs(tokens) -> {sub, session, on, clear} | null: --on repeats, --session and --clear do not.
function waitArgs(tokens) {
  const [sub, ...rest] = tokens;
  const o = { sub, session: null, on: [], clear: false };
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i];
    if (t === "--clear" && !o.clear) { o.clear = true; continue; }
    if ((t === "--session" && o.session === null) || t === "--on") {
      if (i + 1 >= rest.length || rest[i + 1].startsWith("--")) return null;
      if (t === "--on") o.on.push(rest[++i]); else o.session = rest[++i];
      continue;
    }
    return null;
  }
  return o;
}

// judge(command, input, subagent) -> null (approve) | reason.
function judge(command, input, subagent) {
  if (!PM_STATE_RE.test(command) || !WAIT_TOKEN_RE.test(command)) return null;
  const tokens = strictCall(command, "pm-state");
  if (tokens && tokens[0] !== "wait") return null;
  const a = tokens && waitArgs(tokens);
  if (!a || !a.session || !SID_RE.test(a.session) || a.clear === (a.on.length > 0)) return UNPARSED;
  const callerSid = input.session_id;
  if (typeof callerSid !== "string" || !SID_RE.test(callerSid)) return `[${HOOK_NAME}] the calling session is unknown, so the wait write is blocked (fail-closed); ask the user to type ${TYPED}.`;
  const j = require("./lib/session-wait/authority").judgeWaitWrite(callerSid, a.session, { isSubagent: subagent });
  return j.allow ? null : `[${HOOK_NAME}] the session wait state write is refused: ${j.reason}. Way out: ${j.exit}.`;
}

function approve(input) {
  console.log(JSON.stringify(require("./lib/permission-decision-output").approve({ input })));
  process.exit(0);
}

function block(reason) {
  console.log(JSON.stringify({ decision: "block", reason }));
  process.exit(0);
}

module.exports = { waitArgs };

if (require.main === module) {
  const r = readHookInput();
  if (r.kind === "read-error") block(readFailureReason(HOOK_NAME, r.error));
  if (r.kind === "json-invalid") block(`[${HOOK_NAME}] hook input is not valid JSON, so the call is blocked (fail-closed).`);
  const input = r.input || {};
  if (!isCommandTool(input.tool_name) && !isPowerShellTool(input.tool_name)) approve(input);
  for (const raw of commandListOf(input.tool_name, input.tool_input)) {
    let reason;
    try { reason = judge(String(raw), input, isSubagentCall(input)); } catch (e) {
      reason = `[${HOOK_NAME}] the judgment failed (${codeOf(e.message)}), so the call is blocked (fail-closed); ask the user to type ${TYPED}.`;
    }
    if (reason) block(reason);
  }
  approve(input);
}
