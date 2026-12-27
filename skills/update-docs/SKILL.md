---
name: update-docs
description: Update all project documentation to reflect recent changes
model: sonnet
user-invocable: false
---

Target files: every existing `.md` file in the project root's `docs/`, plus the root `README.md`.

## Procedure

UD-0. **Read the rules**: `rules/docs.md` and `rules/coding.md` now.
   - Read `rules/host-shell.md` before writing a command for the user to run, or a `.ps1`.
UD-1. **Gather recent changes**: run `git diff`, `git diff --cached`, and `git log --oneline -20`.
UD-2. **Read current docs**: Read all target files.
   - `README.md` missing → create it first, highest priority, as crisp "what it does for you" features that make the reader want to use it.
   - Put initial install/setup instructions in `README.md`, not `ops.md`.
   - Public repo without a root `CHANGELOG.md` → create it, with no manual seed.
   - When `docs/glossary/` exists, Read `rules/docs/glossary.md` for the UD-3 glossary check.
UD-3. **Identify gaps**: compare the changes against each document. Look for:
   - Unrecorded commits or phases, incidents, bug fixes, and progress
   - Undocumented architecture, design, infrastructure, or operational changes
   - `README.md`: a user-visible feature added or changed, install/usage steps shifted, or a bullet that no longer matches real behavior
   - Glossary promotion: the user / internal rows of `<INTENT_MD>` `## Glossary` are candidates for the UD-4 proposal; do not write yet.
   - Resolve `<INTENT_MD>`: `node "$AGENTS_MAIN_ROOT/bin/plan-artifact-path" --step clarify_intent`.
   - Glossary definition language: run `node "$AGENTS_MAIN_ROOT/bin/glossary-definition-lang" --repo "<project-root>"` once and keep its `TRANSLATE_TO` value.
   - Never add a glossary entry outside glossary promotion.
UD-4. **Propose updates**: for each file, present the sections to change, why, and the specific edits.
   - Draft History/Changelog bullets in the `DOCS_LANG_PUBLIC` / `DOCS_LANG_PRIVATE` language, routed by repo visibility.
   - `TRANSLATE_TO` names a language → translate the Definition of every user / internal add and redefine row.
     - Show each intent wording with its translation.
UD-4a. **Glossary self-review**: apply the reviewer directives of `skills/_shared/combined-glossary.md` to the UD-4 proposal text.
   - Raise each drift as a tagged concern per `skills/_shared/glossary-drift-check.md`.
UD-5. **CONFIRM_DOCS gate**:
   Gate check: apply skills/_shared/confirm-plan.md CPA-3 — run next-step --gate and follow GATE_ACTION.
   - On both branches, show the UD-4 proposal with the approval list of `skills/_shared/glossary-drift-check.md`.
   - `GATE_ACTION=ask`: present it via `AskUserQuestion` (`metadata.source=update-docs.proposal-approve`) and wait for approval before applying edits.
   - `GATE_ACTION=proceed`: apply the edits without waiting. <!-- askuser-none -->
   - When applying, promote first: `node "$AGENTS_MAIN_ROOT/bin/glossary-promote" "<INTENT_MD>" "<project-root>" --related "<term>=<link>"`.
   - Pass one `--related` per add row.
     - `<link>` is a Markdown link to the doc that owns the term.
   - `TRANSLATE_TO` names a language → add `--translated-definitions "<file>"`, a scratchpad JSON file of the approved translations keyed by term.
   - `TRANSLATE_TO=none` → pass no `--translated-definitions`.
UD-6. **Propagate to parent docs**: update a parent-level summary doc (e.g. an engineering hub) too, if the project has one.
   - Skip for repo-local `docs/`.
   - Leave `infrastructure.md` to `/update-infrastructure`.
UD-7. **Commit separately**: commit each repo independently when docs live in a separate repo.

## Rules

- Follow `skills/_shared/combined-glossary.md` (writer directives).
- Emit no MARK_STEP; the docs step records itself.
- Never emit `WORKFLOW_USER_VERIFIED`; `/get-release-approval` owns it.

## Completion

Complete delivery by Path A or Path B, then run `/review-docs` before the commit.

### Path A — ENFORCE_WORKTREE=on

UD-8a. Append history bullets to `<worktree>/WORKTREE_NOTES.md` `## History Notes`.
   - Replace `- (none)` on first append.
   - When `closes_issues` is non-empty, write one bullet per closed issue.
UD-8b. Public repo: append user-facing bullets to `## Changelog Notes`.
   - Replace `- (none)` on first append.
UD-8c. Never write `docs/history.md` or `CHANGELOG.md` directly; `/worktree-end` WE-17 owns both.
UD-8d. Run `git add docs/ README.md`; a no-op is fine, the `WORKTREE_NOTES.md` bullets alone satisfy the gate.

### Path B — ENFORCE_WORKTREE=off

UD-9a. History entry: dispatch the `doc-append` worker per `skills/_shared/worker-dispatch.md`.
   - Payload: `mode: "history"`, `cwd`, `category`, `subject`, `commits`, `background`, `changes`, `test_gap` (required when `category` is BUGFIX), `artifact_dir`.
UD-9b. Public repo, changelog entry: same dispatch with `mode: "changelog"`, no `commits`, and WD-2 `<seq>` 2.
   - On `failed` status of either dispatch: surface `summary` + `artifact_path` to the user and stop.
UD-9c. Run `git add docs/ README.md CHANGELOG.md`.
