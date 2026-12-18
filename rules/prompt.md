---
paths:
  - "rules/**/*.md"
  - "skills/**/SKILL.md"
  - "agents/**/*.md"
---

# Prompt-Content Quality Criteria

SSOT for prompt-style content quality. Applies to: `rules/*.md`, `skills/*/SKILL.md`, `agents/*.md`, `skills/_shared/*.md`.
Referenced by: `bin/review-prompt-size`, `/refactor-prompts` skill, future review skills.

## 1. Form

### 1.1 Directives, not prose

Write imperative directives. Prose explanations belong in architecture docs, not in prompt files.

### 1.2 One line per directive

Each directive occupies exactly one line. Do not run two rules into a single sentence.

### 1.3 Multi-step procedures live in CLI

If a procedure has more than 3 steps, move it to `bin/<tool>` or `skills/<name>/scripts/<verb>.sh`.
SKILL.md calls the CLI; it does not inline the steps.

### 1.4 Every token counts

Remove every word that does not change meaning or add constraint. Prefer the shorter form.

### 1.5 Abstract principles stay abstract

`rules/core-principles.md` holds abstract principles only — specific skill names, file paths, and step-by-step procedures must not appear there.
Put those in the relevant SKILL.md / agent / CLI documentation instead.

### 1.6 No inline code blocks in prompt files

Code blocks (3+ contiguous lines fenced with ```) are PROHIBITED in `rules/*.md`,
`skills/*/SKILL.md`, and `agents/*.md` for NEW additions and edits.

When a procedure needs an executable snippet of 3 lines or more:
1. Move the snippet into `skills/<skill-name>/scripts/<verb>.sh`
2. Replace the prompt-file content with a one-line reference

Existing violations in files not touched by the current change are out of scope — apply this rule at the point of addition or edit, not retroactively to the whole file.

This section governs snippets written INTO prompt files; compound command lines folded onto one line are governed by `rules/shell-commands.md` Command-Line Issuance Discipline.

> Note: examples in this section illustrate the rule itself and are not subject to it.

### 1.7 Rules injection scope

See [docs/architecture/claude-code/rules-injection.md](../docs/architecture/claude-code/rules-injection.md) for choosing a `rules/*.md` file's injection scope and the on-demand notation.

## 2. Examples discipline

### 2.1 No redundant hook examples

The hooks layer already enforces specific command literals:
- `hooks/lib/bash-write-patterns.js` WRITE_PATTERNS — blocked command patterns
- `settings.json` `deny` array — blocked tool invocations
- `hooks/enforce-system-ops.js` — blocked system-state-changing operations

Rules and SKILL.md files **must not** re-enumerate the same literals as illustrative examples.

**Allowed:**
- One representative example per **category** to anchor the reader's mental model
- Explicit process triggers — sentinel literals the reader must reproduce verbatim
  (e.g. `<<WORKFLOW_USER_VERIFIED: reason>>`)

**Prohibited:**
- Bullet lists that enumerate multiple hook-blocked literals as separate items

### 2.2 Few examples per concept

At most 2 examples per concept. More examples belong in the hook source (machine-checked)
or in a `bin/` script (executable and testable).

### 2.3 "See issue" only for complex background

Omit `see issue #N` (and similar "see X.md" pointers) unless the topic requires complex background or many examples that cannot be inlined.

### 2.4 No post-invocation skill explanations

After instructing to run a skill, do not describe what the skill does. The skill name is self-documenting.
Exception: unexpected behavior or out-of-scope cases the reader must anticipate.

## 3. SSOT (specialization of `core-principles.md` CPR-SSOT for prompt content)

### 3.1 Reference the master — never copy

Never reproduce content from another authoritative file. Link or reference instead.

### 3.2 No echo in references

When pointing to a master file, do not restate its content. A one-line pointer is enough.

## 4. Step numbering

### 4.1 Decimal step labels are PROHIBITED

Decimal-fractional step labels (e.g. `WE-2.5`, `SC-3.5`, `WI-4.5`) are PROHIBITED.
When inserting a new step between existing integer labels, use the next integer and renumber all subsequent siblings.

### 4.2 Letter-suffix labels are permitted for sub-steps

Letter-suffix labels (e.g. `WE-3b`, `MDP-4a`, `SC-3a`, `WF-CODE-2a`) are permitted for conditional branches or sub-steps of a parent integer step.
Letter-suffix labels do NOT participate in renumber sweeps when a new integer step is inserted.

### 4.3 Renumber the tail, not the head

When a new step lands at integer N, every existing step at integer >= N shifts by +1.
Update all cross-references (siblings, `Rules` section, scripts under `scripts/`, tests under `tests/`, and `CLAUDE.md` references) in the same diff.

## 5. Absolute claims

Back every absolute claim (`unconditionally`, `always`, `regardless of`) with the gate or hook that guarantees it, or state the condition it holds under.
Read `regardless of X` as a conditional sentence that names the ignored axis X; it needs nothing more.
When responsibility moves (from a hook to the model, for example), derive the directive's scope again.

