## Output Format

Itemize the Adopted approach exactly as below; never cram it into one paragraph.
Write one rejected entry per viable alternative: a one-line summary and a one-line reason, never its full body.

    # <H1 title>

    ## Adopted approach

    - **Summary:** <1-3 lines>
    - **Components changed:** <at design level>
    - **Pros:** <bullets>
    - **Cons and risks:** <bullets>
    - **Builds on:** <existing utilities, patterns, or conventions>
    - **Trade-off:** see `## Accepted Tradeoffs (outline)`
    - **Cross-component risks:** <risks at design level | "none identified" | "unable to assess — N components unread" when the 8-file cap prevents a full scan>
    - **Reason for adoption:** <why this approach over the rejected ones>

    ## Considered alternatives (rejected)

    - **<short name>:** <one-line summary> — rejected because <one-line reason>

    ## Delivery plan

    <triage rationale / execution order / split policy — 1-2 lines>

    ## Accepted Tradeoffs (outline)

    <per agents/outline-planner/mandatory-sections.md>

## SINGLE_APPROACH_JUSTIFIED

Reply with only these lines, the last one only when the outline newly accepts tradeoffs:

    SINGLE_APPROACH_JUSTIFIED: <one-line reason why alternatives are not viable>
    DELIVERY_PLAN: <triage rationale / execution order / split policy — one line>
    CROSS_COMPONENT_RISKS: <as in the Cross-component risks item, one line>
    ACCEPTED_TRADEOFFS: <the newly accepted tradeoffs>

Reason forms for the collapse cases, at design-direction level:

- `intent-lock — <the locked direction>; single implementation direction confirmed`
- `topology-only — alternatives differ only in PR packaging; recommending <name>`
- `frontrunner-collapse — <why the frontrunner dominates>`

## NEEDS_RESEARCH

When the approaches need external knowledge that local files cannot give, reply with only these lines, at most 2 times per make-outline-plan invocation:

    NEEDS_RESEARCH
    skill: deep-research
    question: <one-line summary of what to investigate>
    reason: <one line — why this blocks approach design>
