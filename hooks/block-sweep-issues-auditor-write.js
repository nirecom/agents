#!/usr/bin/env node
// PreToolUse hook (#2708): sweep-issues-auditor reads issue text anyone can write, so its read-only
// rule must hold even when that text talks the model into a command.
// Fail-closed: unreadable input and a failed judgment block. User exit: WORKFLOW_OFF (ARP-EXBG).
// A permitted call prints nothing: an approve would skip the permissions.ask prompt.

"use strict";

const fs = require("fs");
const path = require("path");
const { readHookInput, readFailureReason } = require("./lib/read-stdin");

const HOOK_NAME = "block-sweep-issues-auditor-write";
const AUDITOR_AGENT_TYPE = "sweep-issues-auditor";
const AGENTS_ROOT = path.resolve(__dirname, "..");
const EVIDENCE_SCRIPTS = Object.freeze([
  "bin/sweep-issues/run-evidence-test.sh",
  "bin/sweep-issues/verify-candidate.sh",
]);

const USABLE_FORMS =
  "Usable forms: one standalone read-only command per call (gh issue view, gh pr view, git log, git show, ls), " +
  "with a regular expression or --jq program in single quotes; " +
  "bash <absolute path>/bin/sweep-issues/run-evidence-test.sh or verify-candidate.sh with literal arguments; " +
  "the Read, Grep, and Glob tools; the Write tool on this session's result_file.";

const SESSION_ID_RE = /^[A-Za-z0-9_-]+$/;
const UNQUOTED_ACTIVE = "$`\\*?[{~()<>|&;#!";
const DOUBLE_QUOTED_ESCAPABLE = "$`\"\\";

const toSlash = (p) => p.split("\\").join("/");
const hasDotSegment = (p) => toSlash(p).split("/").some((s) => s === "." || s === "..");
// A //host/share path is refused before any fs call, which would contact that host.
const isLocalAbsolute = (p) => (process.platform === "win32" ? /^[A-Za-z]:[\\/]/.test(p) : /^\/(?!\/)/.test(p));

// literalOf(raw) -> the exact string bash passes for one raw token, or null when bash would expand it.
function literalOf(raw) {
  let quote = "";
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote !== "") {
      if (ch === quote) { quote = ""; continue; }
      if (quote === '"' && (ch === "$" || ch === "`")) return null;
      if (quote === '"' && ch === "\\" && DOUBLE_QUOTED_ESCAPABLE.includes(raw[i + 1])) return null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    } else if (UNQUOTED_ACTIVE.includes(ch)) {
      return null;
    }
    out += ch;
  }
  return quote === "" ? out : null;
}

function isEvidenceScript(spelled) {
  const { toWindowsPath } = require("./lib/branch-diff");
  const { checkoutRootOf, samePath, realpathOrNull } = require("./lib/checkout-identity");
  const file = toWindowsPath(spelled);
  if (!isLocalAbsolute(file) || hasDotSegment(file)) return false;
  const root = checkoutRootOf(file, AGENTS_ROOT);
  if (root === null) return false;
  const rel = toSlash(path.relative(root, file));
  const entry = EVIDENCE_SCRIPTS.find((s) => samePath(s, rel));
  if (entry === undefined) return false;
  // The walk above is lexical, so a link inside the checkout could still name a file outside it.
  const realRoot = realpathOrNull(root);
  const realFile = realpathOrNull(file);
  return realRoot !== null && realFile !== null && samePath(realFile, path.join(realRoot, entry)) && fs.statSync(realFile).isFile();
}

function isEvidenceScriptCall(ir) {
  const { isPlainSingleCommand } = require("./bash-guard/allow");
  const seg = isPlainSingleCommand(ir);
  if (!seg || seg.cmd0 !== "bash" || seg.cmd0Raw !== "bash") return false;
  const raws = Array.isArray(seg.argvRaw) ? seg.argvRaw : [];
  if (raws.length === 0 || raws.length !== seg.argv.length) return false;
  const args = raws.map((raw) => (typeof raw === "string" ? literalOf(raw) : null));
  return !args.includes(null) && isEvidenceScript(args[0]);
}

function commandRefusal(toolName, toolInput) {
  const { commandListOf } = require("./lib/tool-command-text");
  const { parse } = require("./lib/command-ir");
  const { matchReadOnlyCommand } = require("./bash-guard/readonly-class");
  const commands = commandListOf(toolName, toolInput);
  if (commands.length === 0) return "the call carries no command";
  const permitted = (commandText) => {
    const ir = parse(commandText);
    return Boolean(matchReadOnlyCommand(ir, { ir, commandText })) || isEvidenceScriptCall(ir);
  };
  return commands.every(permitted) ? null : "the command is neither one plain read-only command nor an evidence script";
}

function writeRefusal(toolInput, sessionId) {
  const { toWindowsPath } = require("./lib/branch-diff");
  const { samePath } = require("./lib/checkout-identity");
  const { getWorkflowPlansDir } = require("./lib/workflow-plans-dir");
  const refusal = "the Write target is not a result file of this session";
  const spelled = toolInput && toolInput.file_path;
  if (typeof spelled !== "string" || typeof sessionId !== "string" || !SESSION_ID_RE.test(sessionId)) return refusal;
  const file = toWindowsPath(spelled);
  if (!isLocalAbsolute(file) || hasDotSegment(file)) return refusal;
  if (!samePath(path.resolve(path.dirname(file)), path.resolve(toWindowsPath(getWorkflowPlansDir())))) return refusal;
  // Same name as resultFile() in bin/sweep-issues/pipeline/survey.js.
  if (!new RegExp(`^${sessionId}-sweep-issues-result-[0-9]+\\.json$`).test(path.basename(file))) return refusal;
  const existing = fs.lstatSync(file, { throwIfNoEntry: false });
  return existing && !existing.isFile() ? refusal : null;
}

// refusalOf(input) -> null (permitted) | why an auditor call is refused.
function refusalOf(input) {
  const { isCommandTool } = require("./lib/tool-command-text");
  if (isCommandTool(input.tool_name)) return commandRefusal(input.tool_name, input.tool_input);
  if (input.tool_name === "Write") return writeRefusal(input.tool_input, input.session_id);
  return "this tool is not available to sweep-issues-auditor";
}

function block(reason) {
  console.log(JSON.stringify({ decision: "block", reason }));
  process.exit(0);
}

module.exports = { refusalOf, literalOf };

if (require.main === module) {
  const r = readHookInput();
  if (r.kind === "read-error") block(readFailureReason(HOOK_NAME, r.error));
  if (r.kind === "json-invalid") block(`[${HOOK_NAME}] hook input is not valid JSON, so the call is blocked (fail-closed).`);
  const input = r.input || {};
  if (input.agent_type !== AUDITOR_AGENT_TYPE) process.exit(0);

  let refusal;
  try {
    refusal = require("./lib/session-markers").isWorkflowOff(input.session_id) ? null : refusalOf(input);
  } catch {
    refusal = "the judgment failed, so the call is blocked (fail-closed)";
  }
  if (refusal === null) process.exit(0);

  // The command text may hold a credential, so only the tool name is recorded.
  try { require("./lib/supervisor-emit").reportBlock(HOOK_NAME, String(input.tool_name), input.session_id, { reason: refusal }); } catch { /* fail-open */ }
  block(`[${HOOK_NAME}] ${refusal}. ${USABLE_FORMS}`);
}
