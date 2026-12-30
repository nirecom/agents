# Plan Impact Judgment

Run when `next-step` names this file: a completed plan changed.

1. Run `node "$AGENTS_MAIN_ROOT/bin/workflow/plan-impact" input --session <sid>`; it prints the input file path.
2. Launch the `plan-impact-judge` agent with that path as its whole prompt.
   - Write its reply verbatim, with the Write tool, to a file in the session scratchpad.
3. Run `node "$AGENTS_MAIN_ROOT/bin/workflow/plan-impact" record --session <sid> --reply-file <path>`.

- When `record` refuses the reply's form or the reply holds no verdict, launch the agent once more from step 2.
- When it fails again, show the user the refusal and the judge's `REASON`, and stop.
- When a command refuses because a plan changed, run `next-step` instead.
- Never write or edit a verdict yourself.
- Emit `WORKFLOW_PLAN_IMPACT_USER_VERDICT` only on the user's decision.
