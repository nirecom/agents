# Session Title: Whose It Is and How It Reaches the App

Detail of [cross-session-messaging.md §2](../cross-session-messaging.md#2-session-name-format), which owns the name format.

## Whose name it is

The hook replaces only its own names, the start name of a spawn command, and titles the model gave unasked. A user's
name stays (#3283). `title-judge.js` decides, and the order of its checks is the design (#3326).

| Sign | Whose the title is |
|---|---|
| A rename tool call in the transcript with `isAskedFor`, with no other title or `/rename` after it | The user's when `true` |
| A name recorded for the hook (below) | The user's when recorded as asked for |
| The start name of `wf-spawn` or `pm-spawn`, not given again by anyone | The hook's |
| `--name` at any other launch | The user's |
| Unknown origin | The user's |

A spawn command puts its start name in `AGENTS_SPAWN_SESSION_NAME` of the new session, which is how the hook tells
that name from a `--name` the user typed ([session-spawn.md](../claude-code/session-spawn.md#environment-of-the-session)).

## How a name reaches the app

The `sessionTitle` the hook returns does not reach every app (next section), so the hook also adds context that makes
the model carry the name over: the same name, or, once per session for a `none` name, a short summary of the first
request plus the session-name suffix. A summary that looks like a secret is refused or replaced (`title-check.js`).

The app that runs the session decides the means (`rename-means.js`):

| `CLAUDE_CODE_ENTRYPOINT` | Means | Who names the session |
|---|---|---|
| `claude-vscode` | `mcp__claude-vscode__renameSession` | The model calls the tool; `isAskedFor` in the transcript tells whose the name is |
| `claude-desktop` | `mcp__ccd_session_mgmt__set_session_title` | The model records the name, then calls the tool; the tool cannot say who asked |
| `cli` | No tool | The model records the name, and the hook returns it as `sessionTitle` on the next prompt |
| Any other, or in doubt | None | The hook's `sessionTitle` only |

A means needs a session a person reads: `CLAUDE_CODE_SESSION_ATTENDED=1`, or a background `cli` session.
`claude -p` has none. The session's sessions entry must name the same entrypoint.

A new app is a new row in `rename-means.js`, added after measuring its entrypoint and its rename tool.

## A name recorded for the hook

`<sid>.control/issue-title-pending.json` holds one name that waits for the hook (#3396).

- Only `bin/record-session-title` (the model, for the hook's note) and `bin/resume-session-detect`
  (`/resume-session --from`) write it. The hook only reads it and notes what it has dealt with in its own record, so a
  name recorded while the hook runs is not lost.
- A name taken over by `/resume-session` is not overwritten while it waits.
- The hook drops a waiting name when the user typed `/rename` or named the session since, when the name looks like a
  secret, or when an issue or PM name goes first.
- So on a `cli` session the name shows one prompt later than it was recorded.

## Hand-over by `/resume-session`

`/resume-session --from` hands the session-upstream's title over, unless the user already named this session or the
inherit failed. Only a session-name suffix that is the session-upstream's own becomes this session's; none is added.

## Apps that do not show the hook's title

In a session hosted by the VS Code extension and reached through Remote Control, the `sessionTitle` names the local
session only; the Claude app list keeps its own title (#3258). Checked on Claude Code 2.1.339.

Upstream sources: anthropics/claude-code issues #114456 (UserPromptSubmit `sessionTitle` not reaching the app, 2.1.337,
no fix) and #104473 (open; a VS Code host ignores SessionStart `sessionTitle` too, while `/rename` reaches the app).
The CHANGELOG 2.1.336 SessionStart title fix covers `claude remote-control` only, and SessionStart runs before
`/wf-init`, so it cannot carry the issue title. Hook output contract: <https://code.claude.com/docs/en/hooks>,
<https://code.claude.com/docs/en/remote-control>.

Workaround where no means applies: run `bin/session-name --kind work --session <sid> -- <N>` and pass its output to
`/rename`.
