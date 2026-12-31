---
paths:
  - "rules/**/*.md"
  - "skills/**/SKILL.md"
  - "agents/**/*.md"
  - "skills/_shared/**/*.md"
---

# Prompt-Content Quality Criteria

Applies to prompt files: `rules/**/*.md`, `skills/**/SKILL.md`, `agents/**/*.md`, `skills/_shared/**/*.md`.

## 1. Form
### 1.1 Directives, not prose

Write imperative directives.
Put prose explanations in architecture docs.

### 1.2 One line per directive

Write each directive on exactly one line, and never two rules in one sentence.
Give each sequential step and each condition's action its own line, whether `;` or a period would join them.
Keep on one line, joined by `;`, a prohibition and its alternative, a contrast, or a short remark on the clause before it.

### 1.3 Multi-step procedures live in CLI

Move a procedure of more than 3 steps to `bin/<tool>` or `skills/<name>/scripts/<verb>.sh`.
SKILL.md calls it and never inlines the steps.
When changing what a skill does, first try to put each step and branch in a CLI; write in the prompt only judgment and dialog.

### 1.4 Every token counts

Remove every word that does not change meaning or add constraint. Prefer the shorter form.

### 1.5 Abstract principles stay abstract

Never put skill names, file paths, or step-by-step procedures in `rules/core-principles.md`.
Put them in the relevant SKILL.md, agent, or CLI docs.

### 1.6 No inline code blocks in prompt files

Never add or edit in a fenced code block of 3+ lines in a prompt file.
Move the snippet to `skills/<skill-name>/scripts/<verb>.sh` and leave a one-line reference.
Apply this at the point of addition or edit, not retroactively to the whole file.
For compound commands folded onto one line, follow `rules/shell-commands.md` Command-Line Issuance Discipline.

### 1.7 Rules injection scope

Choose a `rules/*.md` file's injection scope and on-demand notation per [rules-injection.md](../docs/architecture/claude-code/rules-injection.md).

### 1.8 Line length

Keep every line within 200 characters, including table rows, frontmatter, generated blocks, and dispatch lines.

### 1.9 No runtime instructions

Never write an instruction that a CLI or hook prints at run time.

## 2. Examples discipline
### 2.1 No redundant hook examples

Never enumerate command literals that `hooks/lib/bash-write-patterns.js`, `hooks/enforce-system-ops.js`, or the `settings.json` `deny` array already blocks.
Allowed: one representative example per category, and sentinel literals the reader must reproduce verbatim (e.g. `<<WORKFLOW_USER_VERIFIED: reason>>`).

### 2.2 Few examples per concept

Give at most 2 examples per concept.
Put more in the hook source or a `bin/` script.

### 2.3 "See issue" only for complex background

Omit `see issue #N` and "see X.md" pointers unless the topic needs complex background or many examples that cannot be inlined.

### 2.4 No post-invocation skill explanations

After an instruction to run a skill, never describe what the skill does.
Exception: unexpected behavior or out-of-scope cases the reader must anticipate.

## 3. SSOT (specialization of `core-principles.md` CPR-SSOT for prompt content)
### 3.1 Reference the master — never copy

Never reproduce content from another authoritative file; reference it.

### 3.2 No echo in references

Point to a master file in one line, without restating its content.

## 4. Step numbering
### 4.1 Decimal step labels are PROHIBITED

Never use decimal step labels (e.g. `WE-2.5`, `SC-3.5`).
Give an inserted step the next integer and renumber all subsequent siblings.

### 4.2 Letter-suffix labels are permitted for sub-steps

Letter-suffix labels (e.g. `WE-3b`, `WF-CODE-2a`) are permitted for conditional branches or sub-steps of a parent integer step.
Never renumber them when a new integer step is inserted.

### 4.3 Renumber the tail, not the head

When a new step lands at integer N, shift every existing step at integer >= N by +1.
Update all cross-references (siblings, `Rules` section, `scripts/`, `tests/`, `CLAUDE.md`) in the same diff.

## 5. Absolute claims

Back every absolute claim (`unconditionally`, `always`, `regardless of`) with the gate or hook that guarantees it, or state the condition it holds under.
Read `regardless of X` as a conditional sentence that names the ignored axis X; it needs nothing more.
When responsibility moves (e.g. from a hook to the model), derive the directive's scope again.
