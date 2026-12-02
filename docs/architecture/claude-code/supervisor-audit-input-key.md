# Supervisor Audit Input Key, Cover Judgment, and Stage-form Acceptance

What and why for the #3170 change to the key the supervisor audit compares (#2859, #3074 folded in).
[supervisor-audit-ledger.md](supervisor-audit-ledger.md) stays the SSOT for the ledger, the triggers,
the freshness key composition, and the TR5 hold; this file owns how each key component is computed,
which sites share the cover judgment, and the stage form of the acceptance sentinel.

## Why

An audit was armed again on input that had not changed in substance:

- A WARN fixed by a cosmetic plan edit (a path wrapped in backticks, a CRLF rewrite) moved the
  byte hash, made the audit stale, and drove the stage to its audit run cap.
- A session that skipped outline had no outline artifact, so the `outline-detail` key was null and
  TR3 never settled (#3074).
- A WARN the user accepted still re-armed the TR5 audit (#2859).
- Past the cap with `CONFIRM_DETAIL=OFF`, no acceptance path was left.

## Key format

Every key is `n1:` + the full 64-hex sha256 (`KEY_VERSION_PREFIX`, `hooks/lib/diff-fingerprint/artifact-key.js`).
A key stored before this change has no prefix, so it never matches a new key: after deploy, an
in-flight session runs one extra audit, once.

## Plan side: normalized artifact key

`hooks/lib/diff-fingerprint/artifact-key.js` digests each named plan artifact over its normalized
text, not its raw bytes. The normalization is a closed list plus a fence rule, both owned by
`hooks/lib/diff-fingerprint/normalize-plan.js`; every difference outside that list stays meaningful.
Why a closed list: an open-ended "ignore formatting" rule would let a content edit hide inside a
formatting edit and reuse an audited verdict.

A plan step the session skipped keys its absent artifact by a fixed value
(`hooks/lib/diff-fingerprint/skip-marker.js`), so a skip is not read as a missing input and the
stage can settle (#3074). An unreadable or unresolvable workflow state is never read as a skip.

## Code side: blob id per changed path

`hooks/lib/diff-fingerprint/code-blob.js` keys each changed regular file by its git blob id (clean
filter and `text` attribute applied), so only a line-ending difference that commits to the same
bytes folds. The path-kind handling of #2256 stays: a gitlink keys by its submodule head, a symlink
by its target, a deleted path and an unreadable path by their own markers, and none of them reaches
`git hash-object`. A failed git call makes the whole code side null, which callers treat as
fail-closed. `hooks/lib/diff-fingerprint.js` composes the two sides into the freshness key.

## Four sites, one key

Four sites read the same run against the same keys, so a cosmetic rewrite is "the same content" at all of them:

| Site | Code |
|---|---|
| Pre-confirm audit (TR1–TR3) | `hooks/lib/pre-confirm-audit.js` |
| TR5 `user_verification` gate | `hooks/workflow-gate/user-verified-audit.js` |
| Stop hook edge arm | `hooks/supervisor-guard/audit-arm.js` |
| Pre-merge backstop / null freshness | `hooks/workflow-gate/supervisor-check.js`, `hooks/lib/null-freshness.js` |

Two shared judgments keep the sites from drifting:

- **Cover predicate** (`hooks/lib/audit-cover.js` `subCheckCovered`): a sub-check is covered at a key
  when a terminal run settled it there, or when a run the user accepted judged it at that key. A
  null key is never covered. The Stop edge arm and the TR5 gate drop a covered sub-check from the
  judgment set, so an accepted WARN with unchanged input arms nothing (#2859, #3170); the TR5 gate
  approves when nothing is left to judge.
- **TR5 release** (`hooks/lib/null-freshness.js` `tr5Release`): the TR5 gate and the pre-merge
  backstop release a BLOCK run or a null key through the same rule.

An acceptance never covers through a run that carries TR5, so a stage acceptance of a coalesced
run cannot settle the sub-checks the TR5 gate still has to judge.

## Stage-form acceptance

Why: past the cap the user takes over the judgment, and the run-id form failed when a later run of
another trigger had become the last terminal run, or when the cap procedure had released the
in-flight run. `WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED` therefore also takes a plan stage name in
place of a run id; `hooks/lib/supervisor-block-override.js` owns the rules:

- **Cap only.** The stage form is refused until the stage's `audit_run_counts` reaches the cap. It
  accepts the stage's own last run (`lastStageRun`), never the global last terminal run, and arms nothing.
- **Reason required.** The sentinel stays ask-gated and needs the user's reason, including for a
  run with no verdict: a released run (`discarded-stale`) is recorded as `UNSETTLED`.
- **No in-flight run.** A run still armed is refused (`run-in-flight`); the run-id form likewise
  refuses a stage run that has no verdict yet.
- **TR5 stays closed.** A stage acceptance of a run that includes TR5 records `freshness_key` and
  `artifact_keys` as null, so it pins no content and never releases the TR5 gate.
