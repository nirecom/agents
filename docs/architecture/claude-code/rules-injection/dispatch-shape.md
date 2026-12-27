# Subagent Dispatch Shape

Which subagents receive the unconditional rules at launch, and how a dispatch prompt makes up for the ones that do not.
The injection scopes themselves are in [rules-injection.md](../rules-injection.md).

## Why it is a second axis

Scope decides which rules a session loads. Dispatch shape decides whether a subagent launched
from that session receives them at all — a rule can be unconditional and still be absent from
the context that needs it.

A subagent that has never seen the Command-Line Issuance Discipline of `rules/shell-commands.md`
issues compound command lines and only learns they are denied. Telling every subagent to Read
the rule closes that gap, but one that already holds the rule then loads it twice. So the
treatment follows what each agent type was measured to receive.

## What each agent type receives

Measured on 2026-12-24 (#3337): the main conversation launched 20 agent types through the Agent
tool (model haiku) and asked each to quote two sentences of `rules/shell-commands.md`. Every
subagent answered with zero tool uses, so what it quoted came from its launch context.
`sweep-issues-auditor`, added later, was measured the same way on 2026-12-27.

| Result | Agent types |
|---|---|
| Received (19) | the 16 types of the repo's `agents/` that hold Bash, Write, or Edit, plus `claude`, `general-purpose`, `statusline-setup` |
| Not received (2) | `Explore`, `Plan` |
| Not measured | `context: fork` skills |

`claude` summarized the first sentence instead of quoting it, but quoted the second correctly, so it counts as received.

`RULES_INJECTED_AGENT_TYPES` in `hooks/lib/rules-injection-policy.js` declares the 19 types by
name. Add a type there only after measuring it: an unlisted type is told to Read the rule, which
costs a second copy at worst, while a wrongly listed one works without the rule.

## The canonical line and its two forms

Every Agent-tool dispatch follows the Subagent Dispatch Prompts section of
`rules/shell-commands.md` (#2263), which owns the wording of both forms:

- **Read form** — tells the subagent to Read the rule. It is correct for every type.
- **Follow form** — tells the subagent to follow the copy it already has. It is correct only for a declared type.

Both ask for the `Command-form deviations` report, except where the agent's own output contract
fixes the shape of its reply, which wins. A named agent whose tool list has none of Bash, Write,
Edit is out of scope.

The Read form triggers on file writes as well as on Bash: the rule's Tool Selection Priority
section decides whether a write goes through the Write tool or through shell syntax at all, and
a subagent told to Read it only before Bash has already made that choice.

## The backstop hook

The dispatcher writes the line. `hooks/subagent-dispatch-prompt.js` (PreToolUse, `Agent|Task`)
adds a missing one: it appends the line to a text prompt, and sets the reserved
`dispatch_directive` key when the prompt is a JSON object.

| `subagent_type` | Form the hook adds | Forms it accepts as already present |
|---|---|---|
| exactly equal to a declared type | Follow | Read, Follow |
| omitted, unknown, `Explore`, `Plan` | Read | Read |
| any, when the declaration cannot be read | Read | Read |

An undeclared type whose prompt carries only the Follow form therefore gets the Read form added.

`bin/check-md-contracts.sh` (`dispatch-line-not-copied`) keeps the rule's two lines equal to the
hook's templates and rejects a copy of either line in any other prompt.

## The two writer-agent sites

`skills/write-code/SKILL.md` (WCD-4) dispatches `code-writer` and `skills/write-tests/SKILL.md`
(WT-7) dispatches `test-writer`, each with `mode: "default"`. Both agents hold `Edit` and `Bash`
because writing code and tests needs an iterative self-repair loop over existing files.

Their definitions carry no Read of `rules/shell-commands.md`, since the rule is injected. They do
Read the on-demand rules they depend on, such as `rules/coding.md` and `rules/test.md`, which no
subagent receives automatically.

`rules/ops.md` is Read by `code-writer` and deliberately **not** by `test-writer`. The filter is
action-triggered, not symmetric: self-repair of code may reach a destructive command, whereas the
test-writing procedure names no action that rule governs.

## Forked skills

`context: fork` (#501) is a different shape. An Agent-tool dispatch hands a subagent one bounded
task; a forked skill runs its whole procedure in a forked session. It is not an Agent-tool
dispatch, so the hook never sees it, and the skill's own text has to carry any directive.

Whether a fork receives the unconditional rules has not been measured. In review-tests RT-2 a
fork issued a compound Bash command carrying prohibited literals, and the guard refused it. That
shows the rule was not effectively available at that moment, not that the loader withholds it.
The countermeasure holds either way: `skills/review-tests/SKILL.md` and
`skills/refactor-prompts/SKILL.md` each carry an explicit Read of `rules/shell-commands.md`.

The other 13 `context: fork` skills — `review-plan-security`, `save-research`,
`update-infrastructure`, `create-key`, `sweep-branches`, `sweep-shell-snapshots`,
`sweep-supervisor-state`, `sweep-worktrees`, and the five `aws-scan` skills — only invoke fixed
scripts or enumerate single CLI calls. None assembles free-form Bash, so none can reproduce
RT-2's shape.

The shapes must not be conflated. `tests/bin/feature-2124-tool-selection-priority/injection-policy.sh`
U8a pins the number of writer-agent dispatch sites at two; a `context: fork` skill adds nothing to that count.
