## Output Format

Write one Adopted approach, itemized exactly as below; never cram it into one paragraph.

```
## Adopted approach

- **Summary:** <1-3 lines at design-direction level. No file paths. No steps.>
- **Components changed:** <the components this approach changes, at design level>
- **Pros:** <bullets>
- **Cons and risks:** <bullets>
- **Builds on:** <existing utilities, patterns, or conventions already in the codebase>
- **Trade-off:** see `## Accepted Tradeoffs (outline)` (write the content there, not here)
- **Cross-component risks:** <component contract mismatches, dependency direction violations, or uncovered responsibility areas at design level; "none identified" if clean; "unable to assess — N components unread" if 8-file cap prevents full scan>
- **Reason for adoption:** <why this approach over the rejected ones>

## Considered alternatives (rejected)

- **<short name>:** <one-line summary> — rejected because <one-line reason>
- **<short name> (optional second, only when viable):** <one-line summary> — rejected because <one-line reason>

## Delivery plan

<triage rationale / execution order / split policy — 1-2 lines>

## Accepted Tradeoffs (outline)

<the tradeoffs this outline newly accepts; the empty marker (skills/_shared/no-upstream-copy.md) when none>
```

## Considered alternatives (rejected) — compression

Each rejected approach becomes one entry: one line naming it plus one line stating the rejection reason.
Never re-include a rejected approach's full body, description paragraphs, or field list — one entry, one reason (#2339).

## SINGLE_APPROACH_JUSTIFIED

If only one approach is genuinely viable (not just the easiest), emit **only** the following as your entire reply:

```
SINGLE_APPROACH_JUSTIFIED: <one-line reason why alternatives are not viable>
DELIVERY_PLAN: <triage rationale / execution order / split policy — one line>
CROSS_COMPONENT_RISKS: <component contract mismatches, dependency direction issues, or coverage gaps; "none identified" if clean; "unable to assess" if 8-file cap prevents full scan>
ACCEPTED_TRADEOFFS: <optional — the tradeoffs this outline newly accepts; omit the line when none>
```

`<one-line reason>` recognized forms: `topology-only — …`, `intent-lock — …`, `frontrunner-collapse — …`.

The make-outline-plan skill writes the outline from these lines and reviews it like any other.

## NEEDS_RESEARCH

If external knowledge is required to propose correct approaches, emit **only** the following as your entire reply:

```
NEEDS_RESEARCH
skill: deep-research
question: <one-line summary of what to investigate>
reason: <one-line — why this blocks approach design and cannot be resolved by reading local files>
```

**Budget:** research can be requested at most 2 times per make-outline-plan invocation.
