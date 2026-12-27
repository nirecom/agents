# PM review dialogs

The user dialogs of `skills/_shared/pm-pre-pr-contact.md` `## Review request`; each ID is classified in `hooks/lib/askuser-dialog-levels.json`.

- RR-4, second "no answer", and the gate hint that returns ask: AskUserQuestion (`metadata.source=pm-review.no-answer`), one screen with two separate questions:
  - which PM is contacted: every current candidate; leave this question out when there is none;
  - whether this one audit is the conventional audit: no (the PM reviews it) or yes; RR-4 still passes the PM chosen above to `bin/pm-destination` for the later contacts.
- RR-6, round cap reached: AskUserQuestion (`metadata.source=pm-review.cap-reached`) with the non-OK rounds counted toward the cap (`<capUsed>/<CAP>`), the current round number as a separate item, the last findings, and the two choices RR-6 lists.
- `/get-release-approval` GA-1 PM review, the forge did not confirm the PR the last request named: AskUserQuestion (`metadata.source=pm-review.pr-unconfirmed`); `hooks/workflow-gate/user-verified-pm-review.js` prints the choices.
