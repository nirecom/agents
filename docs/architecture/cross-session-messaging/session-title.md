# Session Title: Whose It Is and How It Reaches the App

Detail of [cross-session-messaging.md §2](../cross-session-messaging.md#2-session-name-format), which owns the name format.

## Whose name it is

The hook replaces only its own names, the start name of a spawn command, and titles the model gave unasked. A user's
name stays (#3283). `title-judge.js` decides, and the order of its checks is the design (#3326). The first sign that
applies decides:

| Order | Sign | Whose the title is |
|---|---|---|
| 1 | The display the hook last made from a user's name (a wait decoration, a retired head) | The user's |
| 2 | The same as the name this prompt composes | The hook's |
| 3 | A name in the history of composed names (next section), given by a rename tool call or recorded for the hook | The hook's, `isAskedFor` or not; a title the secret check refuses is replaced first |
| 4 | A rename tool call in the transcript with `isAskedFor: true`, with no other title or `/rename` after it, or a name recorded for the hook (below) as asked for | The user's |
| 5 | A title that looks like a secret (`title-check.js`) | Nobody's: refused and replaced |
| 6 | Any other rename tool call or recorded name | The hook's |
| 7 | The start name of `wf-spawn` or `pm-spawn`, not given again by anyone | The hook's |
| 8 | In a record from before the own record kept the user's name: the user's name that the shared record holds | The user's |
| 9 | The hook's last name, or this session's `none` name | The hook's |
| 10 | Anything else: `--name` at any other launch, a typed `/rename`, an unknown origin | The user's |

The history comes before `isAskedFor` because the model also sets `isAskedFor: true` when it only gives the hook's own
name again; read as the user's, that name would stay after the PM name or the issues change. A typed `/rename` is never
compared with the history, so it is how a user keeps a name that equals one of the hook's.

A spawn command puts its start name in `AGENTS_SPAWN_SESSION_NAME` of the new session, which is how the hook tells
that name from a `--name` the user typed ([session-spawn.md](../claude-code/session-spawn.md#environment-of-the-session)).

## The history of composed names

Each session keeps the names composed for it, the newest 20 per store, and a title matches only as a whole string. Each
store has one writer, so neither loses the other's change; the format is in `composed-names.js`.

| Store | Writer | Names |
|---|---|---|
| `composed` in `<sid>.control/issue-title-own.json` | The hook | Names it gave, and a title it found equal to the name it composes |
| `<sid>.control/issue-title-composed.json` | `bin/session-name`; the hook only reads it | Names it printed for a known session |

The hook adds a name it gives only when its own code composed it:

- the name was composed in this prompt, or made from one that was;
- or it was made from a name already in the history: a wait decoration put on or taken off, a name given again after a
  resume, a retired head;
- or it was made from the base kept for a session wait, when the decorated name shown until then is in the history.

A display of a user's name, a summary the model wrote and a name taken over from another session never enter, with or
without a decoration. A record without `composed` reads as an empty history.

When a past name of the history is given again, the hook takes it as its last name. The current name then differs from
it, so the hook gives the current name and its note once more. This happens only on a prompt where the hook composes a
name; without one, the past name stays.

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

A report that a name given by the rename tool did not reach the screen could not be reproduced (#3326). A person watched
the screen on 2027-01-01 and 2027-01-02, with sessions hosted by the VS Code extension:

| Rename by the model | Result |
|---|---|
| `isAskedFor: false` | Shown in the browser, VS Code and the Claude app |
| A second rename of that session, back to its old name | Shown in the browser without a reload |
| `isAskedFor: true`, asked for from the browser | Shown in the browser without a reload |

Not verified:

- a session that has run for long, across several Claude Code versions: the reported failure is thought to come from one;
- sessions of the `claude-desktop` and `cli` entrypoints.

The hook cannot read the screen, so only the user can tell. When it happens again, record:

- the kind of screen (browser, VS Code, Claude app);
- the day the session started and its Claude Code versions;
- whether a reload changes the title;
- the name in the transcript.

What the model says after a rename: [rules/session-title.md](../../../rules/session-title.md).

Workaround where no means applies: run `bin/session-name --kind work --session <sid> -- <N>` and pass its output to
`/rename`.
