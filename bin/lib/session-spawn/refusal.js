"use strict";
// refuse(code, detail) -> {ok: false, exitCode, reason, lines}: the one place of the launcher's reason codes, their exit
// codes and the way out of each (#3380). lines never carry a value read from a settings file: it may be a credential.
// Exit codes: 2 arguments | 3 refused | 4 cannot be decided | 5 not started or not confirmed.

const RETRY_DIRECT = "Check it, then retry. When it is urgent, start the session yourself in a terminal with `claude --bg`.";
const MISSING = "(unknown)";

function starting(d) {
  if (d.attachId) {
    const lines = [
      `A session for the same issue or PM name is already starting: session ${d.attachId}.`,
      `Open it with \`claude attach ${d.attachId}\`, or end it with \`claude stop ${d.attachId}\` and retry.`,
      "A retry within 120 seconds of the first launch stays refused even after the stop.",
    ];
    if (d.recordId) {
      lines.push(
        `When \`claude attach\` and \`claude stop\` do not know ${d.attachId}, its background record is gone or unreadable: check the folder ${d.attachId} below ${d.claudeDir || MISSING}.`,
        `After confirming no such session runs, delete the reservation with id ${d.recordId} from ${d.reservationsFile || MISSING}.`,
      );
    }
    return lines;
  }
  const lines = ["A session for the same issue or PM name is already starting; its ID is not known yet."];
  if (d.sessionId) lines.push(`It is session ${d.sessionId}.`);
  lines.push("Find it with `claude agents` and attach to it.");
  if (d.recordId) lines.push("When no such session exists, the reservation is released 120 seconds after the launch; retry then.");
  return lines;
}

const capacity = (c) => [
  `This host has no room for one more session: workflow ${c.workflow} + 0.25 x PM ${c.pm} + reserved ${c.reserved} + without a workflow state ${c.unstated}, of MAX_SESSIONS_PER_HOST=${c.max}.`,
  "End a session, or raise MAX_SESSIONS_PER_HOST in the global .env, then retry.",
];

const launchNotice = (d) => [
  `The session name is: ${d.name}`,
  "`claude` was run, but whether the session started is not confirmed; do not retry yet.",
  `The name changes once the session runs: look for ${d.searchKey} with \`claude agents\`, and attach to it when it is there.`,
  "Its reservation is kept: without an ID it is released 120 seconds after the launch.",
];

const CODES = {
  "usage": [2, (d) => [`${d.problem}.`, "Run the command with --help for its form."]],
  "env-value": [3, (d) => [`${d.key} in ${d.file || "the global .env"} ${d.problem}.`, `Fix ${d.key}, then retry.`]],
  "env-unreadable": [4, (d) => [`${d.file || "The global .env"} cannot be read, so ${d.key} is unknown.`, RETRY_DIRECT]],
  "main-root-unknown": [4, () => ["The main worktree of the agents checkout cannot be found.", RETRY_DIRECT]],
  "no-repository": [4, (d) => [`The main worktree of ${d.cwd} cannot be found.`, "Run the command inside a git repository."]],
  "claude-config-dir": [4, () => ["CLAUDE_CONFIG_DIR is not the absolute path of an existing folder.", "Fix or unset CLAUDE_CONFIG_DIR, then retry."]],
  "handover-ticket": [3, (d) => [`The session handover cannot start a session: ${d.problem}.`]],
  "handover-launch-record": [4, () => ["The settings file the session-upstream was launched with cannot be read, so its model choice is unknown."]],
  "pm-origin": [3, () => [
    "A PM session is started only by the user.",
    "Type /pm-spawn in a Claude Code session, or run pm-spawn directly in a terminal.",
    "In Git Bash without winpty, or with a pipe on stdin, no terminal is seen: run it in PowerShell instead.",
  ]],
  "pm-name-taken": [3, (d) => [d.problem]],
  "pm-state-unreadable": [4, (d) => [d.problem, RETRY_DIRECT]],
  "repo-unresolved": [4, () => [
    "The repository of an issue is unknown: the folder has no readable origin.",
    "Write the issue as owner/repo#N, or run the command in a repository with an origin.",
  ]],
  "untrusted": [3, (d) => [
    `Claude Code has no trust record for ${d.folder}, so a background session cannot start there.`,
    "Open `claude` once in that folder in a terminal, accept the trust dialog, then retry.",
  ]],
  "trust-unknown": [4, (d) => [`The trust of ${d.folder} cannot be decided: ${d.file} cannot be read.`, RETRY_DIRECT]],
  "gateway-unreachable": [3, () => [
    "The gateway of LOCAL_LLM_SETTINGS_FILE does not answer, or the file names no ANTHROPIC_BASE_URL.",
    "Start the gateway or fix the address, or retry without --local-llm.",
  ]],
  "no-claude": [3, () => [
    "No usable `claude` was found (CLAUDE_BIN, PATH, ~/.local/bin).",
    "On Windows only claude.exe is run: a claude.cmd would let cmd.exe read the theme. Install the native claude, then retry.",
  ]],
  "starting": [3, starting],
  "running": [3, (d) => [
    `A session already runs for the same issue or PM name${d.sessionId ? `: session ${d.sessionId}` : ""}.`,
    "Find it with `claude agents` and attach to it.",
  ]],
  "unknown": [4, (d) => [
    d.sessionId ? `The state of session ${d.sessionId} cannot be read, so whether it holds the issue or the PM name is unknown.`
      : `The running sessions cannot be counted: check ${d.sessionsDir || MISSING} and ${d.reservationsFile || MISSING}.`,
    RETRY_DIRECT,
  ]],
  "no-capacity": [3, (d) => capacity(d.census)],
  "lock-timeout": [4, (d) => [`The reservations stay locked by another process: ${d.reservationsFile || MISSING}.`, "Wait a moment, then retry."]],
  "reservations-unusable": [4, (d) => [`The reservations cannot be read or written: ${d.reservationsFile || MISSING}.`, RETRY_DIRECT]],
  "settings-file": [5, () => ["The settings file of the new session could not be written under ~/.agents/session-spawn.", "Check the folder and the free space, then retry."]],
  "launch-failed": [5, (d) => ["`claude` did not start the session. Its output:", d.output || "(none)", "The reservation was released; retry after fixing the cause."]],
  "launch-unconfirmed": [5, (d) => [...launchNotice(d), ...(d.output ? ["The output of `claude`:", d.output] : [])]],
  "busy": [4, () => ["Not enough time was left to start a session safely, so nothing was started.", "Retry /pm-spawn, or run pm-spawn in a terminal."]],
  "internal-error": [4, (d) => [`The launch stopped on an unexpected error (${d.code || "unknown"}).`, "Check `claude agents` for the session before a retry."]],
};

function refuse(code, detail) {
  const [exitCode, linesOf] = CODES[code];
  return { ok: false, exitCode, reason: code, lines: linesOf(detail || {}).filter(Boolean) };
}

module.exports = { refuse };
