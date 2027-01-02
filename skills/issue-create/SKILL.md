---
name: issue-create
description: Create a task GitHub Issue with the type:task label and add it to Projects v2, after surveying existing issues for duplicates, parents, and siblings.
user-invocable: true
---

The sanctioned path for creating **task issues** (`type:task`) from a Claude Code session.

## Scope

- **Out of scope**: incident issues; use the web UI incident template or your own `--label "type:incident"` call.
- Another repository: confirm its ownership before filing, and name it as `repo` in the request; without it, `gh` resolves the repo from the working directory and files there publicly.

Read `rules/github-issues.md` before writing any title or body.
Read `rules/coding.md` before writing any title or body; its Public GitHub Rules govern this outbound write.
Read the TERMS line of `hooks/lib/lang-directives.txt` and the Writer directives of `skills/_shared/combined-glossary.md` too; both govern terminology only, not the body language.

## Pre-flight

`AGENTS_MAIN_ROOT` must be set, and `gh` authenticated with the `project` scope (`gh auth refresh -s project` adds it).

## Mid-workflow gate

Read `rules/mid-workflow-findings.md` when the driver prints a notice about the `closes_issues` of this session; that rule owns the capture paths.

## Procedure

Run from a linked worktree when `ENFORCE_WORKTREE=on`.
Exception: the notes-promotion pass of `/session-close` SC-8 and of `/issue-close-finalize` runs from the main worktree.

Write the request of Phase 1 to a file, then run `node "$AGENTS_MAIN_ROOT/skills/issue-create/scripts/issue-create-driver.js" --at start --session <session-id> --input <that file>`.
Without a session id, leave out `--session`.
Follow what each call prints until it says that the skill is finished.

### Phase 1 — Gather

Before writing the request, run `node "$AGENTS_MAIN_ROOT/bin/qcd-kpi" d-ois-line` and weigh its output in deciding whether to file.
Collect the title and the body from the user or the caller, then classify the severity (`## Label policy`).
A `/issue-create` the user types is approved by its own typed-command record; never ask whether to file it.

- The body carries `Background` and `Changes`, each as `<Field>: <text>`, `## <Field>` or `### <Field>`; `bin/github-issues/issue-create.sh` exits 3 without them.
  - `ISSUE_CREATE_SKIP_SCHEMA=1`, the bypass of that check, is for emergencies only; the sanctioned path adds the missing field.
- Write `Changes` so the done state reads from it; never add a separate DoD field.
- Give each item of `Changes` one line, and omit an item that has neither of these:
  - for an LLM-added item, the adoption condition it meets (`## Reporting minimum` of `skills/_shared/review-criteria.md`);
  - for a user-directed one, a quote of the user's statement.

The request is one JSON object:

| Key | Value |
|---|---|
| `title`, `body`, optional `assignee`, `milestone` | the issue |
| `repo` | `owner/repo`, for another repository |
| `finding_keys` | list of every finding key the caller gave |
| `severity`, `labels`, `reporter_model_text` | see `## Label policy` |
| `placement_into`, `placement_parent` | the issue number a caller gave with `--placement-into` or `--placement-parent` |
| `skip_survey`, `parent`, `manifest` | a caller that surveyed already (`--skip-survey` with the verdict `bulk-sub-of`); `manifest` is a TSV file, one `title<TAB>body` row per child |

### Phase 2 — Survey

`skills/_shared/issue-verdict-cascade.md` owns the criteria of the verdict.
Never read `proposal` or `candidates[].body` of the survey artifact into the main context.

### Phase 3 — Review and confirm

An independent review checks the survey verdict (`docs/architecture/issue-create-review.md`); a gate then asks the user when any of five conditions holds:
- G0 — no filing approval: neither the HIGH auto condition (claim, `## Severity` evidence and reviewer severity agree) nor an unconsumed approval record for this finding (`bin/finding-filing-gate`)
- G1 — final verdict is `reopen`, `make-parent`, `sub-of` or `bulk-sub-of` (mutates existing state; the last two may reopen closed ancestors of the parent); `same_fix` never counts
- G2 — `review.status` is `disputed`, or the survey and final verdicts differ
- G3 — the final JSON is missing or unreadable (no readable verdict to agree with)
- G4 — review status is anything other than `upheld` or `disputed` (verdict unverified); the driver then asks for an `unreviewed approval`

### Phase 4 — Dispatch

Read `skills/_shared/issue-create-dispatch.md` before running the printed `bin/github-issues/issue-create-dispatch.sh` call; it owns the retry rules and the notifications.

- `make-parent` creates TWO issues: a `meta`-labeled, `Group: `-titled parent with a generated body, and the proposal verbatim as its child; the named children attach under it too.
- `sub-of` and `bulk-sub-of` vet the parent first: not `meta` + `Group: ` → exit 2, unreadable → exit 1; recover per `rules/github-issues.md` "Converting an issue into a meta parent".
- The issue URLs are the last lines of stdout: `make-parent` emits two (parent first, proposal last), `bulk-sub-of` one per child in manifest order, every other verdict one.

### After a reopen

Continue the workflow with the existing issue number, on `/workflow-init` path A or B as the printed `PATH_DECISION` says: A skips the interview, B pre-fills it from the issue body.

## Dialogs

Ask only what the driver prints, by AskUserQuestion with the printed `ASK_ID` as `metadata.source`: <!-- askuser-none -->

- Board, body, reviewer, AskUserQuestion: `metadata.source=issue-create.no-board`, `metadata.source=issue-create.body-missing`, `metadata.source=issue-create.review-pick`.
- Filing, AskUserQuestion: `metadata.source=issue-create.confirm-gate`, `metadata.source=notes-promotion.final-list`.

## Label policy

- `type:task` is attached on every call; a `type:*` label in `labels` is rejected.
- **severity**: judge it by `skills/_shared/severity.md`, the only definition; no script under `bin/` infers severity from keywords or any other signal.
  - Write the claimed level as `severity`, and add to `labels` the one label that file maps it to: `severity:high`, `severity:low`, or no label.
- **reporter-model**: pass the self-report sentence of the system prompt unchanged as `reporter_model_text`; the driver hands it over as `--reporter-model-text "<sentence>"`.
  - It reads `You are powered by the model named <name>. The exact model ID is <id>.` or, in short, `You are powered by the model <name>.`
  - Without such a sentence, leave the key out; never add a `reporter-model:*` label by hand.
- **Origin marker**: never add an `origin-session` line by hand (`docs/architecture/cross-session-messaging.md` §3).
