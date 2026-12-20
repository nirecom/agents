"use strict";
// The /session-wait typed command (#3228) at UserPromptSubmit: `/session-wait [--session <sid>] <ref>… | clear`.
// The user's own act, so no permission is judged (it is the guard's way out). run(input, {homeOf}) ->
// {notice} | {block} | null (no command in the prompt). homeOf() -> the typing session's cwd origin repo, read on a hit only.

const { classifyTypedSlashCommand } = require("../typed-slash-command");
const { refDisplay } = require("../issue-identity");
const io = require("../../workflow-state/state-io");
const write = require("./write");

const NAME = "session-wait";
const USAGE = "/session-wait [--session <sid>] <ref>… | clear";

const refused = (why) => ({ block: `[session-wait] /session-wait refused: ${why}. Usage: ${USAGE}` });

// argsOf(text, callerSid) -> {target, rest} | {error}.
function argsOf(text, callerSid) {
  const tokens = String(text || "").split(/\s+/).filter(Boolean);
  let target = callerSid;
  if (tokens[0] === "--session") {
    if (!tokens[1] || !io.SESSION_ID_VALID_RE.test(tokens[1])) return { error: "--session needs a session id" };
    target = tokens[1];
    tokens.splice(0, 2);
  }
  return { target, rest: tokens };
}

function run(input, opts) {
  const c = classifyTypedSlashCommand(input && input.prompt, [NAME]);
  if (c.status === "none") return null;
  if (c.status === "undecidable") return refused(`the prompt cannot be read as one command (${c.reason}); type it again on a prompt of its own`);
  const callerSid = input && input.session_id;
  if (typeof callerSid !== "string" || !io.SESSION_ID_VALID_RE.test(callerSid)) return refused("the typing session is unknown");
  const a = argsOf(c.args, callerSid);
  if (a.error) return refused(a.error);
  let home = null;
  try { home = opts && typeof opts.homeOf === "function" ? opts.homeOf() : null; } catch { home = null; }
  const sid8 = a.target.slice(0, 8);
  if (a.rest.length === 1 && a.rest[0].toLowerCase() === "clear") {
    const r = write.clearWait(a.target, "user");
    return r.ok ? { notice: `session wait state cleared: ${sid8}` } : refused(r.reason);
  }
  const p = write.refsOf(a.rest, home);
  if (!p.ok) return refused(p.reason);
  const r = write.setWait(a.target, p.refs, "user");
  if (!r.ok) return refused(r.reason);
  return { notice: `session wait state set: ${sid8} waits on ${p.refs.map((ref) => refDisplay(ref, home)).join(", ")}` };
}

// failure(input, e) -> the refusal when run threw on a /session-wait prompt, else {} (any other prompt passes).
function failure(input, e) {
  try {
    if (classifyTypedSlashCommand(input && input.prompt, [NAME]).status === "none") return {};
  } catch { return {}; }
  return { block: `[session-wait] /session-wait failed (${String(e && e.message).split("\n")[0]}). Retry; if it keeps failing, report it.` };
}

module.exports = { run, failure, USAGE };
