#!/usr/bin/env node
// PostToolUse recorder (#1610): records native worktree entry/exit transitions
// so the Stop advisory hook has a positive-evidence source independent of the
// transcript. Fail-open in every branch; independent of hooks/workflow-mark.js.
//
// Since #1733 each transition is its own `worktree` event carrying the branch, the
// cwd, the worktree path, and `path_source` — HOW that path was determined. Two
// entries into the same worktree are now two distinguishable records instead of one
// overwritten timestamp, and worktree_entered_at / worktree_exited_at are derived
// from the stream by the projection rather than stored.
"use strict";

const fs = require("fs");

const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");

// `noted` comes only with a line left unconfirmed; it is agent-written, so an invalid id is never echoed.
function reportKeptLine({ noted }, input) {
  const { isValidSid } = require("./workflow-state/state-ancestry");
  if (!isValidSid(noted)) return;
  const text = `[worktree-notes] The Session-ID line of WORKTREE_NOTES.md was left unchanged because session ${noted} could not be confirmed as an ended predecessor of this session; to take over its work, type \`/resume-session --from ${noted}\`.`;
  const { withConvLangForToolCall } = require("./lib/conv-lang-tool-call");
  const hookSpecificOutput = { hookEventName: "PostToolUse", additionalContext: withConvLangForToolCall(text, input) };
  fs.writeSync(1, `${JSON.stringify({ hookSpecificOutput })}\n`);
}

if (require.main === module) {
  const r = readHookInput();
  if (r.kind !== "ok") {
    try {
      fs.writeSync(2, readFailOpenDiagnostic("postuse-native-worktree-record", r, "worktree event not recorded") + "\n");
    } catch (_) {}
    process.exit(0);
  }
  const input = r.input;

  const tool = input.tool_name;
  if (tool !== "EnterWorktree" && tool !== "ExitWorktree") process.exit(0);

  try {
    const { readState, appendEvents, resolveWorktreeContext } = require("./workflow-state/state-io");
    const sid = input.session_id;
    if (!sid) process.exit(0);
    // No state file means no session to attach the transition to. Creating one here
    // would fabricate a session out of a worktree move.
    if (!readState(sid)) process.exit(0);

    const toolInput = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};

    const transition = tool === "EnterWorktree" ? "entered" : "exited";
    const ctx = resolveWorktreeContext(toolInput.path);
    const base = {
      kind: "worktree",
      transition,
      git_branch: ctx.git_branch,
      cwd: ctx.cwd,
      provenance: "observed",
      origin: "worktree-postuse",
    };

    if (transition === "entered" || ctx.path_source === "tool_input") {
      appendEvents(sid, [
        Object.assign({}, base, { worktree_path: ctx.worktree_path, path_source: ctx.path_source }),
      ]);
      if (transition === "entered") {
        const { reassignNotesSession } = require("./lib/notes-session-owner");
        reportKeptLine(reassignNotesSession({ sid, worktreePath: ctx.worktree_path, claimEnded: true }), input);
      }
    } else {
      // An exit with no usable path of its own: the hook process is not standing in
      // the worktree that was left, so the path recorded on the most recent entry is
      // the honest answer — and path_source says exactly that it was inherited.
      // Resolved inside the lock so a concurrent entry cannot be missed.
      appendEvents(sid, (events) => {
        let priorPath = null;
        for (let i = events.length - 1; i >= 0; i--) {
          const e = events[i];
          if (e && e.kind === "worktree" && e.transition === "entered") {
            priorPath = e.worktree_path === undefined ? null : e.worktree_path;
            break;
          }
        }
        return [Object.assign({}, base, { worktree_path: priorPath, path_source: "prior-entry" })];
      });
    }
  } catch (_) {}

  process.exit(0);
}
