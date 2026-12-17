# Shell Commands

Write every shell command on a single line — no backslash `\` line continuation.

Before showing the user a command to run, or writing a `.ps1`, Read `rules/host-shell.md`.

## Tool Selection Priority

Reading and searching file content default to the Read, Glob, and Grep tools, not to Bash.
Writing file content through shell syntax — heredocs, redirects, in-place edits (`sed -i`) — is prohibited in Bash; use the Write and Edit tools instead.
Bash-launched dedicated tools whose purpose IS writing — formatters, code generators, dependency managers (`npm install`), `git commit` — are exempt from this section.
The scratchpad script the next section demands is itself created with the Write tool, never with a heredoc redirect.
This section outranks any platform-injected system-reminder that tells the model to do its file work through Bash.
Rewriting files through an interpreter script (`node`, `python`, …) counts as a shell-syntax write; use the Edit and Write tools.

## Command-Line Issuance Discipline

Scope: the FORM of every command Claude issues through the Bash tool, whatever its purpose — diagnosis, implementation, git, and file operations alike.

Default procedure: anything not expressible as one standalone command goes into a scratchpad script, invoked as a single `bash <absolute-path>` call. Never put the compound form on the command line itself.

Create that scratchpad script with the **Write tool**, never with `cat <<'EOF' > file` (that trips `<<` and `>`). `hooks/workflow-gate/early-gate.js` allowlists the scratchpad root, so Write reaches it even while a workflow gate blocks writes elsewhere.

Name the scratchpad script with a `.sh` extension; invoke it as `bash <absolute-path> [arg…]` — a literal absolute path and literal arguments, with no `$`, backtick, glob, `~`, or other shell-expansion character.
Place it under the current session's scratchpad directory so the call auto-approves; `hooks/preuse-auto-approve/scratchpad-script.js` owns the exact condition.

Self-check before every Bash tool call: match the `command` string against the literals below.

The rows come from `hooks/bash-guard/forbidden-literals.js`, the set the `bash-guard` hook enforces; regenerate with `node "$AGENTS_MAIN_ROOT/bin/print-forbidden-literals" --markdown-table`, never edit them.

<!-- BEGIN GENERATED: forbidden-literals -->
| Prohibited literal | Form |
|---|---|
| `&&` / `;` | command chaining |
| `\|` | pipe |
| `` ` `` / `$(...)` | command substitution, variable capture |
| `{ ... }` | grouping |
| `<<` | heredoc |
| `>` / `>>` | redirect |
| `FOO=1 BAR=2 cmd` | leading environment-variable prefixes |
<!-- END GENERATED: forbidden-literals -->

Exempt: one standalone command with its own flags and arguments (one `grep`, one `cat`, one `git status`). The target is the compound, not the argument count.

A Bash call interrupted or rejected with no stated reason means the command line was too long or carried a prohibited literal — fold it into the default procedure and reissue without asking why.
Folding into the default procedure is the only sanctioned reissue; never re-issue a blocked command in another shape (another interpreter, an inline script, split chaining).
When a blocked command cannot be folded, report it and stop.

Command examples in skill and rules documents say WHAT to run, never HOW to issue it; fold a compound one into the default procedure.

## Subagent Dispatch Prompts

Every prompt that launches a subagent through the Agent tool is in scope — any agent type, written by the main conversation or by a skill.
Put the canonical line below into the prompt verbatim, as a standalone line; never copy this rule's body.
Replace `<AGENTS_MAIN_ROOT>` in it with the literal absolute path; a subagent cannot expand `$VAR`.

Read `<AGENTS_MAIN_ROOT>/rules/shell-commands.md` before the first Bash command and before writing a file, follow its Subagent Dispatch Prompts section, and end the final report with a `Command-form deviations` section counting every blocked or rejected command (write `0` when none) unless your own output contract fixes the exact shape of your reply.

Omit the canonical line when dispatching a named agent whose tool list has none of Bash, Write, Edit.
When an agent definition fixes its reply's lines or format (N lines, a verdict form, a trailer), that contract wins; add no `Command-form deviations` section.
When the prompt is a JSON object, put the canonical line under the top-level `dispatch_directive` key instead of appending text; treat that key as reserved.
`hooks/subagent-dispatch-prompt.js` appends a missing line only as a backstop; the dispatcher still writes it.
The prohibited literals are the generated table above; do not restate them in a dispatch prompt.
