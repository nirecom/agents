---
name: issue-create
description: Create a task GitHub Issue with the type:task label and add it to Projects v2, after surveying existing issues for duplicates, parents, and siblings.
user-invocable: true
---

The sanctioned path for creating **task issues** (`type:task`) from a Claude Code session: survey existing issues, classify the relationship semantically, then dispatch.
The dispatcher handles reopen / sub-issue attach / new-parent reclassification / sibling cross-reference, and delegates new-issue creation to `bin/github-issues/issue-create.sh`.

## Scope

- **In scope**: task issues (`type:task`) for the current repository.
- **Out of scope**: incident issues (use the web UI incident template or your own `--label "type:incident"` call); issues for other repos or projects, which take the cross-repo path below.
- Cross-repo work: confirm the ownership of the target repository before filing the issue — an issue lands publicly in whichever repo `gh` resolves, and that resolution follows the working directory when no target is named.

Required reading: Read `rules/github-issues.md` before Pre-flight — it is on-demand-only and never auto-injected.
Read `rules/coding.md` before writing any issue title or body — on-demand-only, never auto-injected; its Public GitHub Rules govern this outbound write.
Apply the TERMS line of hooks/lib/lang-directives.txt and the Writer directives in skills/_shared/combined-glossary.md to issue titles and bodies; both govern terminology only, not the body language.

## Phase 0b — Target repo and project preflight

Runs before Pre-flight. Resolves the target repo, then detects a missing Projects v2 board and offers to run `/migrate-tracker`. Independent of Phase 0a (label auto-repair in `issue-create.sh`) — one's result never affects the other.

- Resolve `<target_repo>` (`owner/repo`) once: the caller's explicit `--repo`, else `gh repo view --json nameWithOwner --jq .nameWithOwner`.
- Pass this one value to every later phase as `--target-repo` / `target_repo` / `--repo`.
- Skip the board check and proceed to Pre-flight only when the caller gave no `--repo` and `bin/is-github-dotcom-remote` returns non-zero (non-GitHub remote).
- Run `bash "$AGENTS_MAIN_ROOT/bin/github-issues/issue-create-preflight.sh" --check-project --repo <target_repo>`.
- On rc=1 (no board), AskUserQuestion (`metadata.source=issue-create.no-board`):
  - `run-issue-setup`: run `/migrate-tracker` against the target repo, then re-check Phase 0b.
  - `skip-this-time`: proceed to Pre-flight; the attach step remains warn-only.
- `skip-this-time` is NOT persisted — Phase 0b re-checks on every `issue-create` run (no suppression state file).

## Pre-flight

- `AGENTS_MAIN_ROOT` must be set.
- `gh` must be authenticated against the current repository.
- `gh` must have the `project` scope for Projects v2 attach. Add with `gh auth refresh -s project`.
- The `type:task` label must exist. `issue-create.sh` Phase 0a auto-syncs it when missing (run `/migrate-tracker` to initialize a fresh repo).

## Mid-workflow gate

Runs after Pre-flight, before Phase 1. Detects mid-workflow context to surface adjacent-issue awareness to the user.
Informational-only — never aborts the skill; Phase 1 runs regardless of gate outcome.

IC-1. Resolve session intent:
   Resolve `<PLANS_DIR>` with one standalone Bash call — `bash "$AGENTS_MAIN_ROOT/bin/workflow-plans-dir"` — and read `<SESSION_ID>` from `$CLAUDE_CODE_SESSION_ID`.
   `<INTENT_MD>` is the output of `node "$AGENTS_MAIN_ROOT/bin/plan-artifact-path" --step clarify_intent --session <SESSION_ID>` (a failed call counts as no intent).
   Skip the gate silently when `<SESSION_ID>` is empty or `<INTENT_MD>` does not exist.

IC-1a. Read `rules/mid-workflow-findings.md` — on-demand-only, never auto-injected; it owns the capture paths the IC-3 notice points the user at.

IC-2. Parse `closes_issues` with one standalone call (pass the path as a script argument — never use `node -e`):
   `node "$AGENTS_MAIN_ROOT/bin/parse-closes-issues" "<INTENT_MD>"`.
   If its stdout is `[]`, empty, or the call fails: skip the gate silently and proceed to Phase 1.

IC-3. When `CLOSES` is non-empty, emit a notice:
   - **Interactive:** "A goal of `closes_issues` (#N, ...) returns to this session as a this-pr entry (`fix-in-session`); anything else is filed now and implemented in a separate session.
     Fallback: write to `<worktree>/WORKTREE_NOTES.md` — see `rules/mid-workflow-findings.md`." Then proceed to Phase 1.
   - **Non-interactive:** print the same notice to stderr. Proceed to Phase 1.

## Procedure

Must be invoked from a linked worktree when `ENFORCE_WORKTREE=on`.
Exception — the notes-promotion pass reaches this skill from the main worktree via `/session-close` SC-8 and via `/issue-close-finalize`; both are sanctioned callers with no linked worktree of their own.

Four phases: **Gather → Survey → Confirm → Dispatch**.

### Phase 1 — Gather

Collect title and canonical-schema body from the user.
A `/issue-create` the user types is approved by its own typed-command record, which G0 (Phase 3) consumes; never ask whether to file it.
Write `Changes` so the done state reads from it; never add a separate DoD field.
Give each item one line: the adoption condition it meets (`## Reporting minimum` of `skills/_shared/review-criteria.md`) for an LLM-added item, or a quote of the user's statement for a user-directed one.
Omit an item that has neither.

Required body schema for `type:task` (enforced by `bin/github-issues/issue-create.sh` exit 3):

| Field | Shape variants accepted |
|---|---|
| `Background` | `Background: <text>` / `## Background` / `### Background` |
| `Changes`    | `Changes: <text>` / `## Changes` / `### Changes` |

When the user-provided body is missing one or both required fields, use `AskUserQuestion` (`metadata.source=issue-create.body-missing`) with these branches:
- `fix-now`: re-author the body inline with the missing field(s) added.
- `template`: prefill the 2-section template `## Background\n<TBD>\n\n## Changes\n<TBD>` and ask the user to fill it.
- `bypass`: set `ISSUE_CREATE_SKIP_SCHEMA=1` for this invocation — emergency escape hatch; sanctioned path is always to add the missing fields.

### Phase 2 — Survey

The survey follows an ordered cascade that considers `reopen` first; the criteria are defined in `skills/_shared/issue-verdict-cascade.md` (SSOT — never restated here or in the worker).

Every route below produces the same schema-v2 artifact. The worker-bypassing routes write it with `bash "$AGENTS_MAIN_ROOT/skills/issue-create/scripts/make-empty-verdict.sh" <out-path> <verdict> --target-repo <target_repo> --title T --background B --changes C [--parent N] [--severity S --body BODY]`.

Of that artifact the main conversation reads only `verdict` / `target` / `children` / `related` / `reason` / `review_result` / `review.worth_filing` / `review.verdict` / `review.target` / `review.children` / `review.related`. Never read `proposal` or `candidates[].body` into the main context.

If invoked with `--skip-survey` (caller already ran a bulk dedupe pass and supplies an explicit `--verdict bulk-sub-of --parent N --manifest FILE`): skip Phase 2 entirely, write the artifact by the form above with verdict `bulk-sub-of` and target `--parent N`, and proceed to Phase 3 with the caller-supplied verdict.

If invoked with `--placement-into N` or `--placement-parent N`, first run `bash "$AGENTS_MAIN_ROOT/skills/issue-create/scripts/run-placement.sh" --target-repo <target_repo> <that flag> N --title T --background B --changes C --out <out-path> --notes auto --finding-key K...` and follow its `ROUTE=`:
`survey` → continue this phase; `artifact` → Phase 3 with `<out-path>`.
`stopped` with `DIALOG=final-list-item` → ask by the item dialog with `--claim <out-path> --into N`, re-run the same command once after the answer, and follow its `ROUTE=`.
`merged` / `failed` / `stopped` without `DIALOG=` or on the re-run → report it and stop.
Item dialog: run `node "$AGENTS_MAIN_ROOT/bin/filing-approval-dialog" final-list-item --claim <file> [--into N] [--finding-key K]... --text-unjudged` (every key received).
Pass its output unchanged to AskUserQuestion (`metadata.source=notes-promotion.final-list`).

Skip this phase only when the caller gave no `--repo` and `bin/is-github-dotcom-remote` returns non-zero (non-GitHub remote) — write the artifact by the form above with verdict `none` and proceed to Phase 3 with `verdict: none`.

2a. Pre-resolve in main: `session_id` (from `$CLAUDE_CODE_SESSION_ID`), `agents_main_root` (absolute), `artifact_dir` (`PLANS_DIR` resolved by calling `bash "$AGENTS_MAIN_ROOT/bin/workflow-plans-dir"` directly at this callsite — do NOT reuse any variable from IC-1).
2b. Invoke the `issue-create-survey-worker` subagent via the Agent tool (`subagent_type`) with `title`, `background`, `changes` from Phase 1 input, `target_repo` from Phase 0b, plus `severity` (the claimed level, when one is claimed) and the full `body` — G0's claim, on every route (`--severity` / `--body` for make-empty-verdict.sh).
    Set the JSON prompt's `dispatch_directive` key to the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
    Pass the IC-2 numbers as `closes_issues` when IC-2 produced any; omit the key otherwise.
2c. `status: failed` → stop and report error.
2d. `status: no_candidates` → write the artifact by the form above with verdict `none` and proceed to Phase 3 with `verdict: none`.
2e. `status: complete` → read verdict JSON from `artifact_path`.

### Phase 3 — Review and confirm

3a. Review the survey verdict: `bash "$AGENTS_MAIN_ROOT/bin/github-issues/review-survey-verdict-codex.sh" --artifact <survey-artifact> --out <final-artifact>`.
3b. Of `<final-artifact>` read only `verdict` / `target` / `children` / `related` / `reason` / `review.status` / `review.worth_filing` / `review.verdict` / `review.target` / `review.children` / `review.related` / `review.reason`. Phase 4 dispatches on these, not on the Phase 2 values.
    When `review.reason` starts with `changes-unmet:`, drop the listed items from `Changes` before Phase 4, unless the user says to keep one: then keep it with the user's statement quoted.
    When `verdict` (or `review.verdict`) is `fix-in-session`: run `bash "$AGENTS_MAIN_ROOT/skills/issue-create/scripts/run-fix-in-session.sh" <final-artifact> auto --closes <IC-2 numbers> --title "<Phase 1 title>" [--severity S] [--finding-key K]...` (every key received), report its output lines verbatim, run 3c, and stop — never file, never ask.
3c. Delete the Phase 2 survey artifact (`rm -f <survey-artifact>`) when Phase 3 ends (before Phase 4, or on a stop), never before 3d: G0 reads the claim from it via `review.artifact_path`. It is the only file holding full candidate bodies.
    Skip silently if absent.
3d. Classify the gate: `bash "$AGENTS_MAIN_ROOT/skills/issue-create/scripts/eval-confirm-gate.sh" <final-artifact> [--finding-key <key>]...` (every key received).
    Stdout is `confirm: yes|no`, `reasons: <G-list>`, the info line `worth_filing: true|false|unknown`, and, only when they apply, `defer: yes`, `text: unjudged`, `dialog: final-list-item`.
    `dialog: final-list-item` → ask by the Phase 2 item dialog with `--claim <survey-artifact>`, then re-run 3d once.
    `defer: yes` without `dialog:` or on the re-run → stop without filing and leave the finding in the notes.
3e. `confirm: no` → proceed to Phase 4 without asking.
3f. Applies only when `confirm: yes`, `review.status` is not `disputed`, and neither G0 nor G3 fired → check the fired conditions against the verdict and placement yourself.
When you agree, first record with `bash "$AGENTS_MAIN_ROOT/skills/issue-create/scripts/record-confirm-decision.sh" '<PLANS_DIR>' '<session-id>' auto '<reasons>' '<rationale>'`.
  Proceed to Phase 4 without asking only when that exits 0, and tell the main conversation why in 1–2 sentences.
Single-quote every argument of record-confirm-decision.sh and drop any `'` from the text you substitute (rationale is free text; double quotes would expand `$(...)`).
3g. Otherwise (`disputed`, G0 or G3 fired, you disagree or are unsure, or the 3f record exited non-zero) → ask before Phase 4, and record it the same way with `asked`.
    Run `node "$AGENTS_MAIN_ROOT/bin/filing-approval-dialog" confirm-gate --final <final-artifact> --claim <survey-artifact> --reasons <G-list> [--finding-key K]...` (every key received).
    Add `--text-unjudged` when 3d printed `text: unjudged`.
    Pass the output unchanged to AskUserQuestion (`metadata.source=issue-create.confirm-gate`).
    G0 fired → after approval re-run 3d with the same `--finding-key` set, or none; proceed only when G0 is gone from `reasons`.
    G3 fired → on approval restart from 3a, whose 3d uses the recorded approval; on a second G3 report it and stop.
    Neither fired → read the answer and follow it.

The gate is the logical OR of five conditions; the scripts own the decision and the question text:
- G0 — no filing approval: neither the HIGH auto condition (claim, `## Severity` evidence and reviewer severity agree) nor an unconsumed approval record for this finding (`bin/finding-filing-gate`)
- G1 — final verdict is `reopen`, `make-parent`, `sub-of` or `bulk-sub-of` (mutates existing state; `sub-of` / `bulk-sub-of` may reopen closed ancestors of the parent chain)
- G2 — `review.status` is `disputed`, or the survey and final verdicts differ
- G3 — the final JSON is missing or unreadable (no readable verdict to agree with, so G3 always goes to 3g)
- G4 — review status is anything other than `upheld` or `disputed` (verdict unverified)

Note: the artifact's `same_fix` is a different axis and is never a gate input — G1 asks how destructive the action is, `same_fix` asks whether one fix covers both.

After a `reopen`: continue the workflow using the existing issue number. Follow the same routing as `/workflow-init`:
- If the existing issue has `intent:clarified` → Path A (skip interview).
- Otherwise → Path B (pre-fill interview from issue body).

### Phase 4 — Dispatch

Read `skills/_shared/issue-create-dispatch.md` before dispatching; it owns the `--final-artifact` contract, `--note`, `--merged-finding-file` and the post-dispatch notifications.

Run one standalone call: `bash "$AGENTS_MAIN_ROOT/bin/github-issues/issue-create-dispatch.sh" --verdict <none|reopen|sub-of|make-parent|sibling> --final-artifact <final artifact> [--target N | --parent N | --children N,M | --related N,M] [--note "<review note>"] [--merged-finding-file <file>] -- --title "<title>" --body "<body>" [--label "<extra-label>" ...] [--assignee "<user>"] [--milestone "<name>"]`.

`make-parent` creates TWO issues:
- a `meta`-labeled, `Group: `-titled parent with a generated body
- the proposal verbatim as its child
- the named `--children` and the new child all attach under that parent

`sub-of` / `bulk-sub-of` vet the parent before creating anything:
- parent is not `meta` + `Group: ` → exit 2
- parent is unreadable → exit 1
- recover per `rules/github-issues.md` "Converting an issue into a meta parent"

**Stdout contract**: `none|reopen|sub-of|sibling` emit exactly one URL line on success (last line of stdout).
`make-parent` emits two (parent first, proposal last).
`bulk-sub-of` emits N URL lines (one per child, manifest order, end of stdout). All other output goes to stderr.
Single-verdict callers read the last stdout line and take the trailing digits of that URL as the issue number — no pipeline; `bulk-sub-of` callers loop over all trailing URL lines. Enforced by `bin/github-issues/issue-create-dispatch.sh`.

For `bulk-sub-of`, the manifest path is `<PLANS_DIR>/<session-id>-bulk-dispatch-<n>.tsv` with n the parent issue number (Phase 5 reuses this value).
Pipe TSV rows (one `title<TAB>body` per child) to `bash "$AGENTS_MAIN_ROOT/skills/issue-create/scripts/run-bulk-dispatch.sh" "<manifest path>" N --final-artifact <final artifact> [-- passthrough flags]`.
The script writes the manifest there and calls the dispatcher; stdout is N URL lines (one per child, manifest order).

### Phase 5 — Record to WORKTREE_NOTES.md (primary-path capture)

Runs for all Phase 4 verdicts (none|reopen|sub-of|make-parent|sibling|bulk-sub-of).
Write Phase 4's stdout to `<PLANS_DIR>/<session-id>-issue-create-dispatch.txt` with the Write tool, then issue one standalone call: `bash "$AGENTS_MAIN_ROOT/skills/issue-create/scripts/run-phase5-record.sh" "<VERDICT>" auto "<Phase 1 title>" "<manifest path>" --input-file "<PLANS_DIR>/<session-id>-issue-create-dispatch.txt"` (`auto` resolves WORKTREE_NOTES.md itself; the manifest arg is the Phase 4 value, used only for `bulk-sub-of`, pass `""` otherwise).
For `bulk-sub-of`, append `--remove-manifest` only when the Phase 4 dispatch exited 0 (on a non-zero exit or partial failure the manifest is kept for retry); append every `--finding-key K` received, and relay any `finding-key unsettled:` line to the user verbatim.
Failure is non-fatal — the script logs a stderr warning and continues.

## Label policy

- `type:task` is attached by `bin/github-issues/issue-create.sh` on every call. (meaning: implementation task ticket — closes as a FEATURE history entry)
- Additional non-`type:*` labels (e.g. `area:hooks`, `priority:high`) may be passed via `--label`. `type:*` is rejected to avoid confusing `/issue-close-finalize` routing.
- **severity label (auto-classify, Phase 1)**: after gathering the issue title and body, classify severity; add at most one `severity:*` label — no script under `bin/` infers severity from keywords or any other signal.
  - Read `skills/_shared/severity.md` before judging severity; it is the only definition (SSOT).
  - Apply the label that file maps the severity to (`--label severity:high`, `--label severity:low`, or no label).
- **reporter-model label (auto-detect, Phase 4)**: the system prompt contains a self-report sentence — either the named form `"You are powered by the model named <name>. The exact model ID is <id>."` or the named-less short form `"You are powered by the model <name>."` (#1988) — pass it verbatim as `--reporter-model-text "<sentence>"` in the `--` passthrough args. The dispatch script extracts the identifier and resolves the label through the shared matcher.
  - No self-report sentence present → omit the flag; never add a `reporter-model:*` label by hand.

## Behavioral notes

- **Dispatch internals** (Projects v2 attach, Content Date, sub-issue API, `make-parent` / `bulk-sub-of` partial failure): `docs/architecture/issue-create-dispatch.md`.
- **Origin marker**: `issue-create.sh` appends the filing session's `<!-- origin-session: <id> -->` line to the body; never add it by hand (`docs/architecture/cross-session-messaging.md` §3).
- **Untrusted content**: title/body are passed as separate `gh` arguments — no shell expansion. Do not interpolate unvalidated input into `--title`.
- **Schema enforcement (#443)**: `bin/github-issues/issue-create.sh` exits 3 when `Background` or `Changes` is missing. `ISSUE_CREATE_SKIP_SCHEMA=1` is an emergency escape hatch only — the sanctioned path is to add the missing fields. Incident issues (`type:incident`) bypass this skill entirely per Scope.
