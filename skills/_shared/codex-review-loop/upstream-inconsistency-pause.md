# Upstream Inconsistency Pause

Pause the loop for the user's decision on every `[upstream-inconsistency …]` concern (tag format: [`skills/_shared/priority-hierarchy/tag.md`](../priority-hierarchy/tag.md)).
CLI: `bin/review-loop-upstream` (`list` / `decide` / `pick-upstream` / `return` / `accepted`).

## When to pause

Every round, APPROVED included, on the codex path and the fallback path:

1. Write `{"format": "<fmt>", "round": <N>, "report": "<report path>"}` to a scratchpad file.
   - A fork (`## Who asks`) adds `"fork": true`.
2. Run `node "$AGENTS_MAIN_ROOT/bin/procedure-steps" upstream-inconsistency --at start --session <sid> --input <that file>`.
   - Run it after the round's `reduce`, before the planner is called again, before `CONCERNS_LOG` is appended, and before CONFIRM.
3. Follow each printed `NEXT_HINT` until it says the procedure ends.

## Who asks

- make-outline-plan and make-detail-plan ask the user themselves, in the main conversation.
- review-plan-security and review-tests (`context: fork`) never ask; they return the printed `## Upstream inconsistency` section without the completion sentinel.
- For a fork's section, the main conversation starts this procedure itself with the round and report of its `list-args`, without `fork`.
- When every row ends C or course-correction and `Other surviving concerns` is 0, the main conversation does not re-run the skill.
  - It shows the user each record body, then:
    - security-plan: summarize in the RPS-5 APPROVED form;
    - test-review: tell the user the rows `upstream-resolved C<N>[,C<M>…]`, then take the WARNINGS_ACCEPTED exit of `skills/review-tests/SKILL.md` `## Rules`:
      - emit the `step=review_tests kind=review-tests-warnings[ over-limit] <reason>` sentinel, approved in its ask dialog;
      - add over-limit only while review_tests is held at its reentry limit;
      - acceptance: exit-codes.md "Accepted-warning recovery".
- Otherwise it re-runs the skill, as for A / D.

## How to ask

- Put only `list`'s `ask` rows (column 15) into AskUserQuestion. <!-- askuser-none -->
- Pass the printed ASK_ID verbatim as `metadata.source` (`metadata.source=codex-review-loop.upstream-inconsistency~<payload>`).
- The payload is `~v1;f=<format>;c=<cycle>;e=<reentry>;r=<round>;q=<kind>:<id>><b_return_step>[,...]`.
- Ask one question per q item from column 16 (`reviewer:C<n>` or `planner-objection:O<n>`), in q order.
- Start each question text with `<id>: `.
- Label the options `A: …` / `B: …` / `C: …` / `D: …` for every format.
- The planner drops an objection decided A in its next revision.

## A and D: who revises what

| format | reviser | revised artifact | resume |
|---|---|---|---|
| `detail-plan` | the detail-planner (PLANNER_AGENT) | detail | the review loop runs the next round |
| `outline-plan` | the outline-planner (PLANNER_AGENT) | outline | the review loop runs the next round |
| `security-plan` | the main conversation | detail | re-run `/review-plan-security` as the next round |
| `test-review` | the main conversation | test files (stage again) | re-run `/review-tests` as the next round |

- With a PLANNER_AGENT, put a D instruction verbatim into the re-delegation prompt.
- When the main conversation revises, record the D instruction verbatim first.
- Keep the concern open; the next round confirms the fix.

## C: accept the downstream as is

Scope: `skills/_shared/priority-hierarchy/core.md` "C scope".

## Approval screen

- List "Accepted upstream inconsistencies" from `review-loop-upstream accepted --session <sid> --format <fmt>`, never `--all-cycles`.
- List "Automatically revised (A)" from `review-loop-upstream accepted --session <sid> --format <fmt> --auto`; the user sends one back through CONFIRM's Revise.
- For each course-correction row of `accepted`, Read its `record=` file and output the body verbatim under the heading `User course corrections`.
