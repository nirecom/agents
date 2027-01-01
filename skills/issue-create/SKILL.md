---
name: issue-create
description: Create a task GitHub Issue with the type:task label and add it to Projects v2, after surveying existing issues for duplicates, parents, and siblings.
user-invocable: true
---

The sanctioned path for creating **task issues** (`type:task`) from a Claude Code session.

## Scope

- **In scope**: task issues (`type:task`) for the current repository.
- **Out of scope**: incident issues; use the web UI incident template or your own `--label "type:incident"` call.
- Another repository: confirm its ownership before filing, and name it as `repo` in the request.
  - An issue lands publicly in whichever repo `gh` resolves, and that resolution follows the working directory when no target is named.

Read `rules/github-issues.md` before writing any title or body.
Read `rules/coding.md` before writing any title or body; its Public GitHub Rules govern this outbound write.
Read the TERMS line of `hooks/lib/lang-directives.txt` and the Writer directives of `skills/_shared/combined-glossary.md` too; both govern terminology only, not the body language.

## Pre-flight

- `AGENTS_MAIN_ROOT` must be set.
- `gh` must be authenticated against the current repository, with the `project` scope (`gh auth refresh -s project` adds it).

## Mid-workflow gate

The driver reads the `closes_issues` of this session and prints a notice; it never stops the skill.
Read `rules/mid-workflow-findings.md` when it does; that rule owns the capture paths.

## Procedure

Run from a linked worktree when `ENFORCE_WORKTREE=on`.
Exception: the notes-promotion pass of `/session-close` SC-8 and of `/issue-close-finalize` runs from the main worktree.

Write the request of Phase 1 to a file, then run `node "$AGENTS_MAIN_ROOT/skills/issue-create/scripts/issue-create-driver.js" --at start --session <session-id> --input <that file>`.
A caller without a session id leaves out `--session`.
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
| `title`, `body` | the issue |
| `repo` | `owner/repo`, for another repository |
| `finding_keys` | list of every finding key the caller gave |
| `severity`, `labels`, `reporter_model_text` | see `## Label policy` |
| `assignee`, `milestone` | optional |
| `placement_into`, `placement_parent` | the issue number a caller gave with `--placement-into` or `--placement-parent` |
| `skip_survey`, `parent`, `manifest` | a caller that surveyed already (`--skip-survey` with the verdict `bulk-sub-of`); `manifest` is a TSV file, one `title<TAB>body` row per child |

### Phase 2 — Survey

`skills/_shared/issue-verdict-cascade.md` owns the criteria of the verdict.

Never read `proposal` or `candidates[].body` of the survey artifact into the main context.

### Phase 3 — Review and confirm

An independent review checks the survey verdict, then a gate decides whether to ask the user.

The gate is the logical OR of five conditions; the scripts own the decision and the question text:
- G0 — no filing approval: neither the HIGH auto condition (claim, `## Severity` evidence and reviewer severity agree) nor an unconsumed approval record for this finding (`bin/finding-filing-gate`)
- G1 — final verdict is `reopen`, `make-parent`, `sub-of` or `bulk-sub-of` (mutates existing state; the last two may reopen closed ancestors of the parent)
- G2 — `review.status` is `disputed`, or the survey and final verdicts differ
- G3 — the final JSON is missing or unreadable (no readable verdict to agree with)
- G4 — review status is anything other than `upheld` or `disputed` (verdict unverified)

When the driver leaves the judgment to you, compare the fired conditions with the verdict and the placement; ask when you disagree or are unsure.
The artifact's `same_fix` is never a gate input: G1 asks how destructive the action is, `same_fix` whether one fix covers both.

### Phase 4 — Dispatch

Read `skills/_shared/issue-create-dispatch.md` before running the printed `bin/github-issues/issue-create-dispatch.sh` call; it owns the retry rules and the notifications.

- `make-parent` creates TWO issues: a `meta`-labeled, `Group: `-titled parent with a generated body, and the proposal verbatim as its child.
  - The named children attach under that parent too.
- `sub-of` and `bulk-sub-of` vet the parent before creating anything: a parent that is not `meta` + `Group: ` → exit 2, an unreadable one → exit 1.
  - Recover per `rules/github-issues.md` "Converting an issue into a meta parent".
- The issue URLs are the last lines of stdout; all other output goes to stderr.
  - `make-parent` emits two (parent first, proposal last), `bulk-sub-of` one per child in manifest order, every other verdict one.
  - The trailing digits of a URL are the issue number.

### After a reopen

Continue the workflow with the existing issue number, on the path the driver prints as `PATH_DECISION`:

- `A`: the issue has `intent:clarified`; skip the interview as `/workflow-init` path A does.
- `B`: pre-fill the interview from the issue body as `/workflow-init` path B does.

## Dialogs

Ask only what the driver prints, by AskUserQuestion with the printed `ASK_ID` as `metadata.source`: <!-- askuser-none -->

- Board and body, AskUserQuestion: `metadata.source=issue-create.no-board`, `metadata.source=issue-create.body-missing`.
- Filing, AskUserQuestion: `metadata.source=issue-create.confirm-gate`, `metadata.source=notes-promotion.final-list`.

## Label policy

- `type:task` is attached on every call; a `type:*` label in `labels` is rejected.
- **severity**: judge it by `skills/_shared/severity.md`, the only definition; no script under `bin/` infers severity from keywords or any other signal.
  - Write the claimed level as `severity`.
  - Add to `labels` the one label that file maps it to: `severity:high`, `severity:low`, or no label.
- **reporter-model**: pass the self-report sentence of the system prompt unchanged as `reporter_model_text`; the driver hands it over as `--reporter-model-text "<sentence>"`.
  - It reads `You are powered by the model named <name>. The exact model ID is <id>.` or, in short, `You are powered by the model <name>.`
  - Without such a sentence, leave the key out; never add a `reporter-model:*` label by hand.

## Behavioral notes

- **Dispatch internals** (Projects v2 attach, Content Date, sub-issue API, partial failure): `docs/architecture/issue-create-dispatch.md`.
- **Origin marker**: never add an `origin-session` line by hand (`docs/architecture/cross-session-messaging.md` §3).
