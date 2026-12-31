## Procedure

1. Run `node "$AGENTS_MAIN_ROOT/bin/procedure-steps" detail-planner --at start --session $CLAUDE_CODE_SESSION_ID --result <light|full>`.
   - `light` when the prompt says `DETAIL_FORM=light`, else `full`.
   - It prints the form of the plan and of the `NEEDS_RESEARCH` reply.
2. Follow each printed `NEXT_HINT` until it says the procedure ends.
   - On `ACTION=blocked` or `ACTION=stop`, report its reason instead of a plan.

Begin again at `--at start` in every revision round.
