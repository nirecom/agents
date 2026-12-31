# Review Criteria

## Scope

Review only the artifact of the step under review.
Treat the approved upstream plan steps as premises, not targets.
Review scope and round rules: `skills/_shared/priority-hierarchy/core.md`.

## Coverage

Stay adversarial: report every concern that meets the Reporting minimum without departing from the upstream plan steps.
Raise new concerns in round 1 only.
Check each section of the artifact and each decision of the upstream plan steps one by one.
<!-- code-review-only -->
Report an implementation behaviour no test exercises, as Concern Delta category `test`, only when it meets the test demand of the Reporting minimum.
<!-- /code-review-only -->

## Reporting minimum

Report a concern only when it has the required content and meets an adoption condition.

### Required content

- State the location, the problem, and a realistic path by which the problem occurs.
- When the location or path is missing, look for it in the artifact and its callers; drop the concern only when it is not found.
- Raise one concern per closing change, stated so that a reader of the diff can answer yes or no to "is it fixed?".

### Adoption conditions

An item an LLM added, every reviewer concern included, meets at least one:

1. Without it the requested behaviour does not hold, or something that works now breaks; name what breaks.
2. The problem actually happened, and a record of it exists.
3. Ordinary input reproduces it.
   - Crafted input counts only for data loss, a secret leak, or a `security` finding whose origin the threat boundary handles `in`.

- Condition 1 covers a specific check required by these criteria, the reviewer instructions, or a written repository rule on size, placement or structure.
- For such a check, name the upstream decision, canonical source or rule it guards as what breaks.
- Condition 1 covers a prompt file (`Applies to` in the PROMPT CRITERIA block) that violates those criteria, or whose edit loses a needed directive.
- Check an artifact that changes what a skill does against PROMPT CRITERIA 1.3.
- For data loss (silently losing the user's edits included) or a secret leak, also report a path with exactly one point the repository cannot verify; name that point.
- Fix such a path in this PR or drop it; never file it.
- Only at issue filing and work start, exempt items the user directed or steered from a hypothesis, and the purpose of an issue the user named for work; quote the user's statement.

### Test demand

Whatever instruction asks for a test, demand it only in these cases, which meet condition 1:

- The requested behaviour can break with no test failing.
  - A false-green test counts (`## False-Green Detection` of `skills/_shared/test-design.md`).
- A defect that occurred has no regression test.
- A test the user directed is missing; quote the user's statement.

## Severity

Judge severity by the SEVERITY DEFINITION block, weighed against the PROJECT NFR block.

## NFR compliance

Report an artifact that violates the PROJECT NFR as a concern in itself.
Never cite the NFR to drop a concern that meets the Reporting minimum.
In a repository whose code or prompts serve other projects, report text that assumes one `PROJECT_NFR` value.
Report a stated condition (`unless PROJECT_NFR states …`) only when it misses the actual risk.

## Neutral framing

Judge whether a choice is safe and simple enough for the requirements and constraints; never demand the best conceivable choice.

## Copies of a canonical source

Report, as MEDIUM, content copied from a canonical source, such as an upstream plan step or an existing procedure in code; ask for a one-line reference or a call.
A one-line reference is not a concern.
Exempt only `## Issues`, a script-verified copy (`skills/_shared/no-upstream-copy.md`).

## Threat boundary

Version: v1

This is the default threat model of every review, with or without a PROJECT NFR block.
The PROJECT NFR adds to or removes from it.
Bump `Version:` with every edit that changes this section's meaning.
When the boundary pin test fails, bump the version or update the pin.
Prefix the text of every finding, whatever its category or report format, with its threat origin (axis A), amplifier (axis B) and category: `axis:<A>/<B> cat:<category> <text>`.
Example: `N. [SEV] axis:<A>/<B> cat:<category> <text>`.
A `[NOT-CONCERN]` line uses the form below.
The category is one word of the concern-ledger vocabulary (`skills/_shared/concern-ledger.md`).
A threat finding is `security`.

| Axis A | Threat origin | Handling |
|---|---|---|
| A0 | No path: the input → agent action → harm path cannot be stated | no-path |
| A1 | External adversary, indirect: through an agent input source such as the repo, the web, a dependency or tool output | in |
| A2 | External adversary, direct: attacks the host or a service over the network | out |
| A3 | User-mediated: the user's own direct prompt or command | out |
| A4 | Compromised component: memory or context poisoning | in |
| A5 | The agent's own malfunction: hallucination, misalignment, drift, or an artifact it writes that a trusted component later consumes | in |
| A6 | A human third party on the same host | out |

| Axis B | Amplifier | Question |
|---|---|---|
| B1 | Excessive functionality | Can the agent reach a tool beyond what the task needs? |
| B2 | Excessive permissions | Does the agent run with more permissions than the task needs? |
| B3 | Excessive autonomy | Does a high-impact action proceed without a human in the loop? |
| B0 | None of them | Every question above is no |

The boundary applies to category `security` only.
Report every other category as usual, tagged.
A security concern states its path from input through the agent's action to harm.
It asks only to reduce the agent's functionality, permissions or autonomy, or to verify agent output before a trusted component consumes it.
Never ask for defenses against an external attacker, such as encryption.
A security finding whose origin is handled `out` or `no-path` is not a concern: write it on its own line as `[NOT-CONCERN] axis:<A>/<B> | <path>#<anchor or -> | <text>`.
Put that line inside the Concern Delta section when the format has one.
Reconsider an `out` row when the PROJECT NFR states a shared host, a remotely exposed service, CI execution, or several users who can feed input.
A finding the NFR brings inside the boundary stays a concern and adds `nfr:in` after its category tag: `axis:A2/B0 cat:security nfr:in <text>`.
When every finding is a `[NOT-CONCERN]` line, the verdict is APPROVED.

## Examples

Example blocks are stripped before delivery; never put a definition inside one.

<!-- example -->
Weighing severity by NFR: a banking project weighs security concerns more heavily.
<!-- /example -->
