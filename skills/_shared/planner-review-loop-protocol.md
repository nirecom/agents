## Risk-Signal File

Outline and detail planners only: when any condition below holds, run `node "$AGENTS_MAIN_ROOT/bin/record-risk-signal" --session <session-id> --planner <PLANNER_TYPE> --reason "<one line>"`.
Keep the reason one short line with no marker or prefix, and write nothing about it in the plan draft.

- This plan cannot achieve the requirements in intent.md (scope conflict or missing information).
- The reviewer keeps raising the same concern without referencing source files.
- An unresolved security concern exists.
