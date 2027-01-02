# Filing Approval

An issue is filed only when the user approved it, or when a HIGH claim passes the
automatic check. This document owns how an approval is recorded, how long it
counts, and what the user can do when it is not recognized.

## Why it exists

Approval used to rest on tags the LLM wrote into option labels, so a missing or
wrong tag lost or misplaced the user's decision, and words the user typed counted
for nothing. Now three kinds of evidence count, and none of them is written by the LLM:

- the user typed `/issue-create`;
- the user chose an option of a dialog a script issued;
- the user wrote something that Jev judges to approve this finding.

## Parts

| Part | Role |
|---|---|
| `bin/filing-approval-dialog`, `T consult dialog` | Print a dialog payload and write the issued record that says which option approves which finding |
| `hooks/pre-tool-use-askuser-jev.js` | Compares the shown dialog with the issued record, denies a changed one, and records it as `pending` |
| `hooks/record-finding-approval-answer.js` | Records the answer |
| `hooks/record-finding-approval-prompt.js` | Records what the user typed; ends earlier approvals |
| `bin/finding-filing-gate` (G0) | Consumes one approval for one issue |

The three dialogs are `issue-create.confirm-gate`, `notes-promotion.final-list`
and `mid-workflow-findings.blocking-file`.

## Records

All three files live in the session state directory and are protected: the LLM can
read them but not write them. They are swept after seven days.

| File | Content |
|---|---|
| `<sid>.finding-filing-prompt` | The id of the user's latest input |
| `<sid>.finding-filing-approval` | Append-only JSONL; every row carries `event`, `prompt_id` and `at` |
| `<sid>.finding-filing-issued` | JSONL of issued dialogs; the newest eight within two hours count |

Events of the approval file:

| `event` | Written when |
|---|---|
| `prompt` | The user typed something |
| `pending` | An approval dialog is about to be shown |
| `answer` | The dialog was answered |
| `deferred` | An answer arrived as a prompt after its dialog had closed |
| `used` | G0 spends one slot of a record |
| `void` | The input id could not be replaced |

Rows are never rewritten. Only rows with the latest input id count, so replacing the
id ends every earlier approval at once, even while another process is appending.

A record holds a type, the keys it covers and its number of slots, and counts for two hours:

| Type | Comes from | Covers |
|---|---|---|
| `typed-command` | `/issue-create` typed by the user | Any one finding |
| `askuser-answer` | A chosen option of `confirm-gate` or `final-list` | The finding of that option |
| `askuser-answer` | A chosen option of `blocking-file` | Any one finding, since the title may still change |
| `utterance` | A prompt, text in `blocking-file`, or a prompt after closing a dialog other than `final-list` | Any one finding, if Jev agrees |
| `utterance` | Text in `confirm-gate` | The finding shown, if Jev agrees |
| `utterance` | Text in `final-list`, or a prompt after closing it | Each item shown, once, if Jev agrees |

A chosen option with a written note becomes one `utterance`, so a note that refuses
is never overruled by the option.

## When earlier approvals end

| What happens | Earlier approvals |
|---|---|
| The user types a prompt, also right after closing a dialog | All end |
| An approval dialog is shown to the user | Those for the findings it shows end |
| An answer to a closed dialog arrives late | Those for the findings it shows end |
| Jev answers a dialog in the user's place | Kept |
| An unrelated dialog is answered | Kept |
| Another session's message or a completion notice arrives | Kept |

An unselected item of a list was shown, so its earlier approvals have ended too.

## How G0 decides

G0 looks for the finding's own approval, then one that covers any finding, then the
user's texts, newest first. It spends exactly one. Each text is judged by itself:
a refusal or an unjudged text does not stop an older approval that still counts.

The HIGH automatic check needs a single finding whose claim, stated evidence and
reviewer severity agree on the same artifact. It passes without an approval, but
spends one when there is one, so that it is not left over for another finding.

## Unreviewed approval

When no review of a filing was completed (G4), the confirm dialog asks whether to file without one.
Choosing to file leaves an `askuser-answer` record that also carries `unreviewed_sha256`, the sha256 of the final artifact.

- It counts for that artifact only, under the same rules as above: the latest input id, two hours, and no later approval dialog for the same finding.
- G0 never spends it. The dispatcher uses it instead, and the claim on the artifact makes it good for one filing.
- Nothing else stands in for it: neither `/issue-create` typed by the user, nor a text, nor the HIGH automatic check says that the user knows the review is missing.
- It asks once for both things, so the other confirm conditions open no second dialog.

Why a review may be missing: [issue-create-review.md](../issue-create-review.md).

## When Jev cannot judge

Jev is off, fails, is unsure, or the text is over 4,000 characters: the text approves
nothing, and G0 reports it as unjudged. The caller then shows a dialog that says so, and
choosing an option is enough. Options and `/issue-create` never need Jev.
Exception: a single-key HIGH finding that Phase 3 defers gets no dialog of its own; it stays in the notes.
During notes promotion it goes to the final-list dialog, where the user decides.

What Jev is sent: [jev.md](../jev.md#what-is-sent-to-jev).

## Exits for the user

- Type `/issue-create`: works with no dialog and no Jev.
- Choose the approving option without adding text.
- Write the instruction as a normal prompt.

A denied dialog names the script that prints the right payload, and these exits.

## Remaining gaps

An earlier approval survives in five cases:

1. Neither the input id nor the `void` row could be written.
2. The prompt hook did not start, or timed out before replacing the id.
3. A stalled prompt hook of an older input resumed after the newer one finished.
4. The user refused a dialog whose `pending` row could not be written.
5. A late refusal could not be read or recorded.

A refusal also misses an approval the finding already had when:

- the LLM rewrote a dialog so far that it no longer looked like an approval dialog;
- the LLM passed a wrong `--finding-key` to the refused dialog;
- the title changed after a refused `blocking-file` dialog;
- the user wrote it into a dialog about another finding.

Typing the refusal as a normal prompt ends every earlier approval.

A typed instruction approves nothing when the prompt carries an attached block, such as an
IDE selection, and the text left after removing it still holds a closing tag of that family.
This stops quoted outside text from counting as the user's words.

An automatic prompt that arrives in the same form as typed input, such as a scheduled
one, counts as the user's. Users whose `CONV_LANG` is neither Japanese nor English see
the dialogs in English.
