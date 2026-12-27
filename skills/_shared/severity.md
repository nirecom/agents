# Severity

Grade every concern, finding, and issue by the size of its impact, weighed against the project's PROJECT NFR at the time of judging.
Never write a project's NFR content or examples here.

## HIGH

- A primary feature becomes unusable, or data is lost.
- Security is breached within the threat boundary: a confidential-information leak, an external attack vector, or prompt injection.
  - Boundary: `## Threat boundary` of `skills/_shared/review-criteria.md`, adjusted by PROJECT_NFR; a threat outside it is not a concern.
- Progress stops with no workaround, or the change cannot be released.

An issue label needs a confirmed instance, not a theoretical or deferred risk.
In a review, a concern that meets the Reporting minimum of the review criteria counts as confirmed.
A finding or issue proposal claiming HIGH carries a `## Severity` section in its body whose first line is `HIGH — <reason>`.

## MEDIUM

A defect or omission that yields a wrong result or rework unless fixed now:

- Deterministic code logic that produces a wrong result.
- A prompt that misleads an LLM into a wrong result, small open-weight and local models included, even when it misleads only non-Anthropic models.
- Progress that stops but has a workaround, at a cost in tokens and time.
- Any other loss in quality, cost, or delivery.

A requirement or NFR violation is not HIGH by itself; grade it by the impact it causes.

## LOW

Minor or latent harm:

- A code logic flaw whose effect is minor, where other logic rescues the result.
- A prompt open to misreading that misleads neither Anthropic models nor local LLMs.
- A cosmetic problem with no effect on logic.

## Labels

- HIGH maps to `severity:high`, MEDIUM to no label, LOW to `severity:low`.

## Test gaps

- A missing test is a gap only when it meets the test demand of `## Reporting minimum` in the review criteria.
  - It takes the severity of the defect it would let through.
- Only a HIGH gap blocks `/review-tests` COMPLETE.
- MEDIUM and LOW gaps are advisory.
