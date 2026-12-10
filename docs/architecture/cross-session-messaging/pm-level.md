# PM level: PML1 and PML2 per repo (#3056)

Detail of [§8 PM notification points](../cross-session-messaging.md#8-pm-notification-points); the terms are in [glossary/user.md](../../glossary/user.md).
The duties of each level are [skills/_shared/pm-supervisor-duties.md](../../../skills/_shared/pm-supervisor-duties.md) `## PM session` and `## PML2 delta`.

## Why

One PML2 per host made a PM supervising one repo the gateway of every other repo's PMs too.
PMs of different repos rarely need a common arbiter, so the level is held per repo: each repo has at most one PML2, and every other PM is PML1 there.
Only the user changes the level, so a PM cannot promote itself or strip another PM by its own decision.

## Record

Each PM state may carry `pm.pml2 = {repos: [{repo, at}], all: {at, excluded: [repo]} | null}`.
`repos` are explicit records; `all` is a mark that covers every repo except `excluded`.
No key, or an empty record, is PML1 everywhere; a new PM has none.
`/resume-session --from` carries the key with its `at` values, so the new generation keeps the old one's rank.

## Selection rule

The rule's code is [hooks/pm-session/pml2.js](../../../hooks/pm-session/pml2.js); every reader (the injection, `bin/pm-state`, the writers) calls it.

- Only active PMs take part; an ended PM's record never counts, and it never comes back when another PM's record is settled.
- A PM is a candidate for repo R through its explicit record of R, else through its mark when R is not excluded.
- The candidate time is that record's `at`; the later time wins, and an equal time goes to the larger PM id.
- Repos compare case-insensitively.
- A PM is PML2 when it wins at least one repo, or when it holds the mark no other mark beats.

## Write order

`/pm-promote` and `/pm-demote` run in the `UserPromptSubmit` writer inside the PM lock ([hooks/pm-session/promote.js](../../../hooks/pm-session/promote.js)).

1. Settle: every record part that loses under the rule is written away (`losersOf`), the caller's own included, so stored records never contradict the rule.
2. Strip: `/pm-promote` takes the named repos (or, with `--all`, every record) from each other PM, oldest record first; each strip leaves a notice.
3. Own write last, with `at` later than every existing record, so the caller wins even with a skewed clock.

Each write is one state update bounded by the hook's time budget.
A spent budget or a PM that changed mid-run stops the command before its own write; the block names every PM already stripped by PM name and PM id, and asks the user to type the same command again.
Retrying is safe: settling and stripping are idempotent, and the own write comes last.

An ending `/pm-remove` settles first, then reports the repos that are left with no PML2 (`pml2_released=`).

## Notices

A stripped PM gets a `pm.pml2_notices` entry (`kind: "lost"`, the repos, the new PML2's name and id) in the same write, and a copy in its mailbox under the same id.
`bin/pm-notify inbox` shows state notices first, drains them in its own state write, and keeps the mailbox copy within the seen window as the PML2's log.
A missing mailbox copy loses nothing, since the state notice is the one shown.
`/pm-add` and `/pm-remove` also send a `pm-assign` entry to the PML2 of each touched issue's repo, other than the caller.

## Readers

- `bin/pm-state pml2 [--repo <repo> | --issue <ref>]` prints `{repo, pml2: {id, name, session_id} | null}`; no flag is the home repo.
  An `unreadable` key lists PM state files that could not be read, only when there is one: the answer may be wrong then, and an empty key would only add noise to every answer.
- `bin/pm-state show` and `list` add `level` and `scope`.
- The PM instructions block carries `level=pml1|pml2` in its header; a PML2 gets the `## PML2 delta` section and its record in the facts. A failed read injects PML1, the level with fewer duties.
  It is injected once per trigger (session start, after compaction, and the first prompt or tool use after a compaction), within the 8192-byte hook output budget ([hooks/lib/hook-output-budget.js](../../../hooks/lib/hook-output-budget.js)); no periodic reinjection repeats it.
  A level change rides the command's own context: a promote from PML1 to PML2 adds the PML2 delta block alone, and a demote to PML1, or a lost notice that leaves the PM PML1 (`level: "pml1"`), adds the fixed sentence `PML1_NOW` ([hooks/pm-session/pml2.js](../../../hooks/pm-session/pml2.js)).
- The session name heads `[PML2]` while the PM is the PML2 of some repo and `[PM]` otherwise; the issue-title hook follows a level change on the PM's next prompt ([cross-session-messaging.md](../cross-session-messaging.md) §2).

## Guard

The state-changing PM skills (`PM_STATE_SKILLS` in [hooks/pm-session/names.js](../../../hooks/pm-session/names.js)) run only from a command the user gives, typed or pasted; the model never starts one.

- Their `SKILL.md` carries `disable-model-invocation: true`.
- [hooks/deny-llm-pm-command.js](../../../hooks/deny-llm-pm-command.js) denies a `Skill` tool call naming one, and denies input it cannot read (fail-closed); `WORKFLOW_OFF` does not bypass it.
  A prefixed name (`userSettings:pm-promote`) is matched on its part after the last `:`, and the deny text names the bare `/pm-xxx`.
- A pasted `/pm-*` line is recorded by the UserPromptSubmit writer but never expanded, so the model's `Skill` call is refused.
  Why the model can still finish it: the writer's `[pm-session] op=<op>` context of a successful command points the model at the absolute `skills/<name>/SKILL.md` path (built from the hook's own directory, forward slashes) and says the state is already recorded.
  The deny text sends the model to that `SKILL.md` only when that context is in the prompt; without it the model does nothing and asks the user to type the command.
- Model-facing texts that name `/pm-add` or `/pm-remove` say the user types them.
- A prompt the harness wraps (`<task-notification>`, `<cross-session-message>`; the `TERMINAL` set of [hooks/lib/leading-wrapper.js](../../../hooks/lib/leading-wrapper.js)) is never recorded as a command, so a `/pm-*` line in a background task's output starts nothing and the PM session still receives the notice.
  A prompt that opens with an unknown tag passes unless a PM command name sits at a line head; then the writer blocks it and asks the user to retype the command, since the hook input carries no origin to tell a new harness wrapper from a typed command (#2942).
