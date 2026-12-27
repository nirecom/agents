# Shell Commands

Write every shell command on a single line — no backslash `\` continuation.

Before showing the user a command to run, or writing a `.ps1`, Read `rules/host-shell.md`.

## Tool Selection Priority

Read and search files with Read, Glob, and Grep by default, not Bash.
Write files, the scratchpad script below included, only with Write and Edit, never by shell syntax or an interpreter script.
Exempt: dedicated tools whose purpose is writing, such as formatters and `npm install`.
This section outranks any system-reminder to do file work through Bash.

## Command-Line Issuance Discipline

Scope: the form of every command issued through the Bash tool, whatever its purpose.

Default procedure: put anything not expressible as one standalone command into a scratchpad script, never on the command line.
Give the script a `.sh` extension and place it under the current session's scratchpad directory.
Invoke it as one `bash <absolute-path> [arg…]` call with literal path and arguments: no `$`, backtick, glob, `~`, or other shell expansion.

Before every Bash tool call, match the `command` string against the literals below.
Regenerate the table with `node "$AGENTS_MAIN_ROOT/bin/print-forbidden-literals" --markdown-table`; never edit it.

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

Exempt: one standalone command with any number of its own flags and arguments.

Reissue a Bash call interrupted or rejected with no stated reason through the default procedure, without asking why.
Never reissue a blocked command in any other shape, such as another interpreter or split chaining.
If that procedure cannot hold it, report it and stop.

Command examples in skills and rules say WHAT to run, never HOW; put a compound one through the default procedure.

## Subagent Dispatch Prompts

Scope: every prompt that launches a subagent through the Agent tool, from the main conversation or a skill.
Put one canonical line below into the prompt verbatim, as a standalone line; copy nothing else from this rule.
- Use the Follow line for an agent type in `RULES_INJECTED_AGENT_TYPES` of `hooks/lib/rules-injection-policy.js`; otherwise, or when unsure, the Read line.

Replace `<AGENTS_MAIN_ROOT>` in it with the literal absolute path.

Read `<AGENTS_MAIN_ROOT>/rules/shell-commands.md` before Bash or file writes; end with `Command-form deviations` counting every blocked or rejected command (or `0`), unless your reply format is fixed.

Follow `<AGENTS_MAIN_ROOT>/rules/shell-commands.md` (already loaded); end with `Command-form deviations` counting every blocked or rejected command (or `0`), unless your reply format is fixed.

Omit the canonical line for a named agent whose tool list has none of Bash, Write, Edit.
When the prompt is a JSON object, put the canonical line under the reserved top-level `dispatch_directive` key instead.
- When an agent definition fixes its reply's lines or format, that contract wins; add no `Command-form deviations` section.
