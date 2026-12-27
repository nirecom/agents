---
paths:
  - "**/.env.example"
  - "**/.env.sample"
  - "**/.env.template"
  - "**/.env.dist"
---

## .env.example Rules

Write each variable's comment block for the end user, with only these lines:
- The user-visible effect, with no prefix such as `What you can do:`.
- `You can't do:` — what the setting does not affect.
  - Omit when the first line makes it obvious.
- `Format:` — value syntax, an example per supported platform, and when to use which value.

## Wording and length

- Write one sentence per line.
  - Never wrap a sentence onto a continuation line.
- Aim for 2–3 comment lines per variable.
  - Never exceed 5.
- For paired variables, explain the shared part only on the first.
  - Give the others their difference and `Format:`.

## Prohibited content

- Heading lines that repeat the variable name.
- Issue numbers.
- Internal details: repo file paths (`hooks/*.js`, `bin/*`), `*.js` names, hook event names, protocol terms.
- `# Example: VAR=…` lines.
- Design rationale (goes to `docs/architecture.md` or `history.md`).
- Instructions to run a command (go to `README.md` or `docs/ops.md`).

## Category headings

Group related variables contiguously under `# --- <Category name> ---`.

## OS-conditional markers

- `#@if <os>` and `#@endif` lines are exempt from the comment-block rules.
- Put no blank line right before `#@endif`.
- When the Windows and POSIX blocks differ only in format examples, describe the variable in the Windows block only.
  - Write just `VAR=` in the POSIX block.

## Enforcement

`bin/review-env-example` checks these rules.
Change both files in the same diff, and judge its WARN findings yourself.
