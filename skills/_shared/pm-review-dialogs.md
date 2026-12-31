# PM review dialogs

The user dialogs of `skills/_shared/pm-pre-pr-contact.md` `## Review request`; `hooks/lib/askuser-dialog-levels.json` classifies each ID.

- Second "no answer", or the gate hint that returns ask: AskUserQuestion (`metadata.source=pm-review.no-answer`), one screen with two separate questions:
  - which PM is contacted: every current candidate; leave this question out when there is none;
  - whether this one audit is the conventional audit: no (the PM reviews it) or yes.
    - Use the PM chosen above for the later contacts either way.
- Round cap reached: AskUserQuestion (`metadata.source=pm-review.cap-reached`) with the printed choices and these separate items:
  - the non-OK rounds counted toward the cap (`<capUsed>/<CAP>`), and the current round number as a separate item;
  - the last findings.
- `/get-release-approval` GA-1 PM review, the forge did not confirm the PR the last request named: AskUserQuestion (`metadata.source=pm-review.pr-unconfirmed`).
  - `hooks/workflow-gate/user-verified-pm-review.js` prints the choices.
