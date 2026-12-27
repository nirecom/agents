# Upstream Inconsistency Pause

Pause the loop for the user's decision on every `[upstream-inconsistency …]` concern (tag format: [`skills/_shared/priority-hierarchy/tag.md`](../priority-hierarchy/tag.md)).
CLI: `bin/review-loop-upstream` (`list` / `decide` / `pick-upstream` / `return` / `accepted`).

## When to pause

- Every round, APPROVED included, on the codex path and the fallback path: run `review-loop-upstream list --session <sid> --format <fmt> --round <N> --from-report <report>`.
- Run it after that round's `reduce` (codex path), before re-delegating to the planner and before appending to `CONCERNS_LOG`.
- For `test-review`, add `--context-file "$AGENTS_MAIN_ROOT/skills/_shared/test-design.md"`.
- When `list` prints `ask` rows, pause before going on, and before CONFIRM on an APPROVED round.
- Treat a row with `prior_choice=C` or `prior_choice=course-correction` as accepted; never ask it again.
- Before asking, look up course corrections when a printed row has an empty `prior_choice`:
  1. In the main conversation, run `node "$AGENTS_MAIN_ROOT/bin/course-correction-record" locate --session <CC session id>`.
     - On a non-zero exit, pause without dispatching.
  2. On exit 0, dispatch the supervisor-audit agent once in course-correction lookup mode, with the printed transcript path, `--session`, `--format` and the `list` rows in the prompt.
  3. When it returns, re-run `list` with the same arguments.
     - Pause only on rows whose `prior_choice` is still empty.

## Who asks

- make-outline-plan and make-detail-plan ask the user themselves, in the main conversation.
- review-plan-security and review-tests (`context: fork`) never ask.
- They stop without the completion sentinel and return an `## Upstream inconsistency` section holding:
  - `list-args: --round <N> --from-report <report path>` (test-review appends `--context-file <path>`), as passed to `list`;
  - the `ask` rows of the `list` output;
  - `Other surviving concerns: <N>`, the untagged concerns left after triage.
- For a fork's section, the main conversation runs the course-correction lookup, re-runs `list` with `list-args`, then asks, following this procedure.
- When every row ends C or course-correction and N is 0, the main conversation does not re-run the skill.
  - It shows the user each record body, then:
    - security-plan: summarize in the RPS-5 APPROVED form;
    - test-review: tell the user the rows `upstream-resolved C<N>[,C<M>…]`, then take the WARNINGS_ACCEPTED exit of `skills/review-tests/SKILL.md` `## Rules`:
      - emit the `step=review_tests kind=review-tests-warnings[ over-limit] <reason>` sentinel, approved in its ask dialog;
      - add over-limit only while review_tests is held at its reentry limit;
      - acceptance: exit-codes.md "Accepted-warning recovery".
- Otherwise it re-runs the skill, as for A / D.

## How to ask

- Put only `list`'s `ask` rows (column 15) into AskUserQuestion. <!-- askuser-none -->
- Pass the `auto-a` rows to the reviser as revision input, as for A.
  - An automatic A is never an approval.
- Show each `ask` row's quote, defect and downgrade reason verbatim, as body text before the dialog.
- For a `source=test-design` concern, state that B revises the shared `skills/_shared/test-design.md` in write_tests, as a reviewed change of this PR.
- Issue one AskUserQuestion per `DIALOG_SOURCE=<value>` line of `list`, its value verbatim as `metadata.source` (`metadata.source=codex-review-loop.upstream-inconsistency~<payload>`).
- That value ends `~v1;f=<format>;c=<cycle>;e=<reentry>;r=<round>;q=<kind>:<id>><b_return_step>[,...]`.
- Ask one question per q item from column 16 (`reviewer:C<n>` or `planner-objection:O<n>`), in q order.
- Start each question text with `<id>: `.
- Label the options `A: …` / `B: …` / `C: …` / `D: …` for every format.
- Put an `ask` row that no q holds into a further AskUserQuestion with the bare `metadata.source=codex-review-loop.upstream-inconsistency` and the same forms.
- Mark the `effective_recommend` choice `(recommended)`.
- Record every answer: `review-loop-upstream decide --session <sid> --format <fmt> --id <C<n>|O<n>> --text-hash <hash> --choice <A|B|C|D> --reason <reason>`.
- The planner drops an objection decided A in its next revision.

## A and D: who revises what

| format | reviser | revised artifact | resume |
|---|---|---|---|
| `detail-plan` | the detail-planner (PLANNER_AGENT) | detail | the review loop runs the next round |
| `outline-plan` | the outline-planner (PLANNER_AGENT) | outline | the review loop runs the next round |
| `security-plan` | the main conversation | detail | re-run `/review-plan-security` as the next round |
| `test-review` | the main conversation | test files (stage again) | re-run `/review-tests` as the next round |

- A: revise the downstream to match the upstream quote.
- D: revise exactly as the user's instruction says.
  - With a PLANNER_AGENT, put the instruction verbatim into the re-delegation prompt.
  - When the main conversation revises, record the instruction verbatim first.
- A D instruction that amounts to C takes the C path.
- Keep the concern open; the next round confirms the fix.
  - Exception: for `auto-a` rows of an `APPROVED` plan round (`outline-plan` / `detail-plan`), apply them and go to CONFIRM without another round.
- For test-review, A on a `source=test-design` concern aligns the test files; never revise the test design.

## B: return to the upstream plan step

1. Pass every B concern's `b_return_step` to `review-loop-upstream pick-upstream <step>...`; it prints the most upstream step.
2. The main conversation emits `<<WORKFLOW_RESET_FROM_<step>: upstream-inconsistency C<N>[,C<M>…]>>` once.
3. Only after that reset, run `review-loop-upstream return --session <sid> --to <step> --from-format <fmt>` once.

- When the skill of that step re-runs, pass it:
  - the quote and defect of every B concern;
  - the paths of that step's existing artifacts (the plan, or the test files and the test design), to revise as a diff against the re-approved upstream;
  - the quote and defect of the same confirmation's A/D concerns and the D instruction verbatim, which the re-run step and each later step apply to their own artifact.
- A return to write_tests also revises `skills/_shared/test-design.md` as a change of this PR.
- When one confirmation holds a B, record A / C / D with `decide` and revise nothing yet.

## C: accept the downstream as is

- Record C with the user's reason through `decide`.
  - On exit 1 no C is recorded.
- With a PLANNER_AGENT, the planner writes `accepted(upstream-inconsistency): <reason>`.
- A main-conversation reviser revises nothing.
- Scope: `skills/_shared/priority-hierarchy/core.md` "C scope".
- When only accepted concerns remain in a round, end the loop as accepted.

## Downstream after B

- Re-run every step the reset set back to pending as a diff revision of its existing artifact.
- Never delete a downstream plan file.
- Review each revised downstream from round 1.

## Approval screen

- List "Accepted upstream inconsistencies" from `review-loop-upstream accepted --session <sid> --format <fmt>`, never `--all-cycles`.
- List "Automatically revised (A)" from `review-loop-upstream accepted --session <sid> --format <fmt> --auto`; the user sends one back through CONFIRM's Revise.
- For each course-correction row of `accepted`, Read its `record=` file and output the body verbatim under the heading `User course corrections`.
