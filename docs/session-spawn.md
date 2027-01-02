# Starting Sessions by Command

Start a workflow session or a PM session in the background with one command, from a terminal or from inside another
session. The command checks first that the host has room and that the issue or PM name is not already taken, so parallel
sessions neither overload the host nor work on the same issue twice.

The CLI is the main way to run sessions. VS Code with the Claude Code extension is supported as a secondary way:
the slash commands below work there too, and a terminal is still needed to attach to a background session.

How the checks work inside: [architecture/claude-code/session-spawn.md](architecture/claude-code/session-spawn.md).

## Quick start

| Goal | In a terminal | Inside a Claude Code session |
|---|---|---|
| Work on issues in a new session | `wf-spawn 12 34` | `/wf-spawn #12 #34` |
| Open a PM session under a name | `pm-spawn ops 12 : clear the backlog` | `/pm-spawn ops #12 clear the backlog` |
| Work on an issue in the session you are in | not applicable | `/wf-init #12` |

Run the command anywhere inside the repository to work on. A success prints this:

```
ATTACH_ID=1a2b3c4d
SESSION_NAME=wf #12
ATTACH=claude attach 1a2b3c4d
The session name changes later; look for #12 in the session list.
The session was started; whether its first command went through is not confirmed. Attach to check.
```

Attach once to see that the first command went through. When the session does not open yet, wait a few seconds and
attach again: a new session takes a moment to appear in the list.

`SESSION_NAME` is the name the session starts under. It is renamed once work begins, so look for `#12` in the list, or
for the PM name of a PM session.

## Before the first start

1. Run the installer. It puts `wf-spawn` and `pm-spawn` on `PATH`, and records the environment that background
   sessions need.
2. Open `claude` once in the main worktree of the repository, and accept the trust dialog. A background session cannot
   show that dialog. Trust given to a parent folder does not count.

On Windows the native `claude.exe` is required; an installation that has only `claude.cmd` is refused.

## Commands

```
wf-spawn [--local-llm] <N | #N | owner/repo#N> ...
pm-spawn [--local-llm] <name> [N | #N | owner/repo#N ...] [: theme]
```

`--help` prints the form. `--local-llm` is accepted only as the first argument.

What holds for every session started this way:

- It is independent. It keeps running after the session or terminal that started it ends, and the role of that session
  does not change.
- It starts in the main worktree of the repository, even when the command runs in a linked worktree.
- It always starts in the `manual` permission mode, so it waits for you at every permission request.
- Its first command is `/wf-init` with the issues, or `/pm-init` with the name, the issues and the theme.
- A [session handover](session-handover.md) starts its session with `/resume-session --from` instead. A session started
  with `/wf-init` or `/pm-init` cannot use `--from`: it already has workflow steps or a PM of its own.

Only you can start a PM session. The model can run `/wf-spawn` after a permission dialog, but it can start neither a PM
session nor `claude --bg` itself. A session handover only moves a PM session that already runs to a session-downstream.

### PM names and themes

- A PM name is 1 to 40 letters, digits or hyphens. A name that another PM already holds is refused.
- The theme is one line. It cannot begin with `#N` or `owner/repo#N`, which would be read as an issue.
- In a terminal, the issues end at the first word that is not an issue. Put a lone `:` before a theme that begins with
  a number: `pm-spawn ops 12 : 2026 roadmap`.
- A typed `/pm-spawn` reads only words with a `#` as issues, so it needs no `:`. A bare number there is part of the
  theme.

### Quoting in each shell

Your shell reads the line before the command does.

| Shell | Take care of |
|---|---|
| PowerShell, Bash (Git Bash included) | A word that begins with `#` starts a comment. Write `12`, or quote it: `'#12'`. |
| PowerShell, Bash (Git Bash included) | Put a theme with `$`, `` ` ``, `;`, `&`, `\|`, `(`, `)`, `*` or quotes inside single quotes. |
| `cmd.exe` | `"` and the `%NAME%` of a defined variable cannot be passed. Use PowerShell or Git Bash. |

`pm-spawn` needs a real terminal. In Git Bash without `winpty`, or with a pipe on stdin, run it in PowerShell.

When PowerShell refuses to run the command as a script, its execution policy is `Restricted` or `AllSigned`. Run
`Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` in each PowerShell you use.

## Watching and stopping sessions

| Command | Use |
|---|---|
| `claude agents` | List the sessions and open one |
| `claude attach <id>` | Open the session in this terminal |
| `claude logs <id>` | Print its recent output |
| `claude stop <id>` | End the session |
| `claude respawn <id>` | Start a stopped session again, with its conversation |

`<id>` is the `ATTACH_ID`. Changes made by a session stay in its worktree after `claude stop`.

A session that `codes` did not start does not push the session history when it ends. Run `session-sync push` when you
need it on another machine: [session-sync](architecture/claude-code/session-sync.md).

## Settings

Set these in the global `.env` of the main worktree of this repository. The commands ignore environment variables and
`.env.local` for the first five keys. `.env.example` carries the same list.

| Key | Values | Default |
|---|---|---|
| `WORKFLOW_SESSION_MODEL`, `PM_SESSION_MODEL` | `opus`, `sonnet`, `haiku` | `opus` |
| `WORKFLOW_SESSION_EFFORT`, `PM_SESSION_EFFORT` | `low`, `medium`, `high`, `xhigh`, `max` | `medium` |
| `LOCAL_LLM_SETTINGS_FILE` | Absolute path of a Claude Code settings file in JSON | none |
| `MAX_SESSIONS_PER_HOST` | Positive integer | `7` |

- A default applies only when the line is missing. An empty or wrong value is refused, so that a typing error never
  starts a session on another model. The one exception is an empty `MAX_SESSIONS_PER_HOST`, which means 7.
- The version behind `opus`, `sonnet` and `haiku` is the default of Claude Code. It can differ from the version that
  `codes` pins.
- The first turn of a workflow session runs on `sonnet`, because `/wf-init` names its own model.
  `WORKFLOW_SESSION_MODEL` applies from the next turn.
- After the start, `/effort` and `/model` change the values for that session. `/effort` also saves the value as your
  default for new sessions; sessions started by these commands still use the value in `.env`.
- One workflow session takes 1 of `MAX_SESSIONS_PER_HOST`, and one PM session takes 0.25. A session handover is not
  refused for this limit, because its session replaces a running one.

### Local LLM

`--local-llm` starts the session with the `env` of `LOCAL_LLM_SETTINGS_FILE`. That file must name
`ANTHROPIC_BASE_URL`, for example `http://llm.example.com:8080`. The command checks that the address accepts a
connection; it sends no request, so a wrong model name or key shows up only in the session.

## When a start is refused

Nothing falls back silently: stdout gives `REASON=<code>`, and stderr gives the cause and the way out.

| Exit code | Meaning |
|---|---|
| 0 | Started |
| 2 | Wrong arguments |
| 3 | Refused; the cause is known |
| 4 | Cannot be decided, for example because a file cannot be read |
| 5 | Not started, or not confirmed |

| `REASON` | What to do |
|---|---|
| `untrusted` | Open `claude` in the printed folder, accept the trust dialog, and retry. |
| `no-capacity` | End a session, or raise `MAX_SESSIONS_PER_HOST`. |
| `starting` | Another start for the same issue or PM name is under way. See below. |
| `running` | A session already has the issue or PM name. Find it with `claude agents` and attach. |
| `pm-name-taken` | Choose another PM name, or follow the printed instruction. |
| `pm-origin` | Type `/pm-spawn` yourself, or run `pm-spawn` directly in a terminal. |
| `env-value` | Fix the printed key in the global `.env`. |
| `gateway-unreachable` | Start the gateway, fix its address, or leave out `--local-llm`. |
| `no-claude` | Install the native `claude`, or set `CLAUDE_BIN` to its absolute path. |
| `repo-unresolved` | Write the issue as `owner/repo#N`. |
| `claude-config-dir` | Point `CLAUDE_CONFIG_DIR` at an existing folder with an absolute path, or unset it. |
| `lock-timeout`, `busy` | Wait a moment and retry. |
| `launch-failed`, `settings-file` | Fix the printed cause and retry. |
| `launch-unconfirmed` | Do not retry yet. Look for `#N` or the PM name with `claude agents`. |
| `internal-error` | Check `claude agents` for the session before a retry. |

For the other codes of exit 4, check the printed file and retry. When it is urgent, start the session yourself in a
terminal with `claude --bg`. That start skips every check above.

### `starting` does not go away

- **An ID is printed.** Open the session with `claude attach <id>`, or end it with `claude stop <id>`. Retries stay
  refused until 120 seconds after the first start, even when the session was stopped.
- **No ID is printed.** Look for the session with `claude agents`. When there is none, the claim on the issue is
  released 120 seconds after the start.
- **The ID is printed but Claude Code does not know it.** The background record below the Claude folder is gone. Confirm
  that no such session runs, then delete the printed reservation from the printed file by hand.

## Files kept for each session

Each start writes a settings file to `~/.agents/session-spawn/<launch id>.settings.json`, with small companion files of
the same name. It gives the session its environment, and `claude respawn` reads it again. With `--local-llm` it can hold
credentials, so never share it.

The files are deleted automatically: a later start removes them once the session has been seen ended for 120 hours.
Files that a handover may still need to restart its session-upstream are kept. To delete them earlier by hand, both of these
must hold:

- `claude agents` shows that the session has ended.
- You will not run `claude respawn` on it. Without the file, start a new session with `wf-spawn` or `pm-spawn` instead.

## Environment variables on a Linux desktop

Hooks need `AGENTS_MAIN_ROOT` and the folder of `node` in the environment of the program that starts Claude Code. On
Linux the installer writes both to `~/.config/environment.d/99-zz-agents.conf`, which systemd user sessions read, and to
the profile of your login shell. Log out and in once after the installation.

Two cases need your hand:

- **The desktop uses neither systemd nor a login shell.** The installer cannot detect this. The sign is that `node` or
  `$AGENTS_MAIN_ROOT` is missing in hooks of a session started from the desktop, while a terminal works. Copy the two
  values from `99-zz-agents.conf` to the environment settings of the desktop itself.
- **The login shell is not `sh`, `dash`, `ksh`, `bash` or `zsh`** (for example `fish`). The installer prints a warning
  with the two values. Set them in the configuration of that shell.

With nvm, run the installer again after you change the default version of Node.js.

## Salvage

Use this when a session is stuck or lost and you need its work back. The steps use only Claude Code, git and the
transcript files. They need neither this repository nor a PM session. Stop at the first step that gives you what you
need.

1. **Find the session.** Run `claude agents`, and look for the issue number or the PM name (`#12`, `ops`). The name
   it started under (`wf #12`) changes once work begins.
2. **Open it.** Run `claude attach <id>`. If it answers, ask it for the state of its work. If it does not open, read
   `claude logs <id>`.
3. **Resume the conversation.** End the stuck session with `claude stop <id>`. Go to the folder the session worked in,
   and run `claude --resume`, which lists the conversations of that folder. `claude --resume <session id>` opens one
   directly.
4. **Read the transcript.** When nothing opens, the conversation is still on disk, one JSON object per line:
   `~/.claude/projects/<folder>/<session id>.jsonl`. `<folder>` is the path of the working folder with every character
   other than letters and digits replaced by `-`. With `CLAUDE_CONFIG_DIR` set, `projects` is below that folder. Find
   the file by a phrase you remember:

   ```
   grep -rl --include='*.jsonl' 'phrase' ~/.claude/projects
   ```

   In PowerShell:

   ```
   Get-ChildItem ~/.claude/projects -Recurse -Filter *.jsonl | Select-String -SimpleMatch 'phrase' -List | Select-Object Path
   ```

   Print only what Claude answered, with `jq`:

   ```
   jq -r 'select(.type == "assistant") | .message.content[]? | select(.type == "text") | .text' <file>
   ```

5. **Recover the changes.** Run `git worktree list` in the repository, then `git -C <worktree> status` for the
   uncommitted files and `git -C <worktree> log --oneline -10` for the commits. Commit or copy what you need before you
   remove a worktree.

If hooks block you while you recover, start `claude` in a folder outside the repository, or work with git alone.

To carry on afterwards, start a new session for the same issue, or keep working in the resumed one. Do not run both: end
the old session first, or the new start is refused as `running`.

## Known limits

- A session that you opened by hand and that has not run `/wf-init` or `/pm-init` does not count toward the limit.
- Sessions under another `CLAUDE_CONFIG_DIR` are not counted.
- After a start without a readable ID, the reserved room is released after 120 seconds even if the session is running.
- Background sessions inherit part of their environment from the background service of Claude Code, which may have been
  started long before. When a session behaves as if it had an old setting, end all background sessions so that the
  service stops, then start again.
- The checks read files of Claude Code whose format is not public. When a new version changes them, starts are refused
  instead of going unchecked.
