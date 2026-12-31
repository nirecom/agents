---
name: clarify-intent
description: Conduct a decision-tree interview with the user to lock in requirements, motivation, scope, and non-goals before planning.
model: sonnet
---

This skill interviews the user: in a non-interactive context (`claude -p`, `/loop`, subagents), hard-fail with a diagnostic message and stop.

## Skip Conditions

Skip when a prior `*-intent.md` covers the request, or the task is self-contained and unambiguous.
Start the driver with `--result skip --input <file with the reason>` then; it prints the `WORKFLOW_CLARIFY_INTENT_NOT_NEEDED` sentinel.

## Procedure

Read `rules/github-issues.md` first.

Write the user's request to a file, then run `node "$AGENTS_MAIN_ROOT/skills/clarify-intent/scripts/clarify-intent-driver.js" --at start --session <session-id> --result ready --input <that file>`.
Follow what each call prints until it hands over to the next skill.

Other files name its parts by these ids:

- Companion issues (CI-2b): judge and present them per `reference/companion-batch-presentation.md`.
- Interview (CI-3): below.
- Decomposition verdict (CI-3a): from the signals of `skills/_shared/judge-decomposition.md`.
  - Never switch to wf-meta without the user's confirmation.
- Intent (CI-4): written per `reference/intent-md-schema.md`; it owns the section order and the language.
- Self-review (CI-4a): below.
- Approval (CI-5): per `skills/_shared/confirm-plan.md`; the driver follows the `GATE_ACTION` of CPA-3.
- Completion: the side effects on the issues, only after the approval.

## Interview

- Identify the root question that unlocks all downstream decisions, and ask in dependency order.
- Take a grill-me interrogation stance (after Matt Pocock's `grill-me`): probe assumptions until the scope is unambiguous.
- One question per dialog, with one option marked **(recommended)**.
- A branch still unresolved after the last round becomes a constraint of the intent.
- Let the user discard the framing of a pre-filled issue by free text; never ask about it.
- Show the candidate class members per `reference/class-members-proposal.md`.
- Give the companion analysis as turn-final text or in the dialog preview, never between tool calls: VS Code does not show it there.

## Terms and scope

Decide these before writing the intent.

- Check each term this session newly introduces against the combined glossary per `skills/_shared/combined-glossary.md`; reuse the existing term when it is a rewording.
- Record every term this session adds, redefines or deletes in the intent's `## Glossary`.
- Pick each new term's category per `rules/docs/glossary.md`.
- Split the issue's work items into do and not-do by the adoption conditions (`skills/_shared/review-criteria.md` `## Reporting minimum`); an item the user directs is a do item.

## Self-review

Run it after the first write, and again after every revision of the intent.

- Check the body with the reviewer directives of `skills/_shared/combined-glossary.md`.
- Raise each drift as a tagged concern per `skills/_shared/glossary-drift-check.md`.
- Compare the body with the issue snapshot, and rewrite any restatement that `skills/_shared/no-upstream-copy.md` forbids.

## Dialogs

Ask only what the driver prints, by AskUserQuestion with the printed `ASK_ID` as `metadata.source`: <!-- askuser-none -->

- Interview, AskUserQuestion: `metadata.source=clarify-intent.interview`.
- Companions, AskUserQuestion: `metadata.source=clarify-intent.companion-batch`, `metadata.source=clarify-intent.companion-add-confirm`.
- Type, AskUserQuestion: `metadata.source=clarify-intent.wf-meta-confirm`.
- Other repositories, AskUserQuestion: `metadata.source=clarify-intent.closes-issues-add`, `metadata.source=clarify-intent.sibling-worktree-path`.
- Closed issue, AskUserQuestion: `metadata.source=clarify-intent.closed`, `metadata.source=clarify-intent.closed-entry`.
- Failed completion, AskUserQuestion: `metadata.source=clarify-intent.scan-blocked`, `metadata.source=clarify-intent.rc2`, `metadata.source=clarify-intent.retry-exhausted`.
