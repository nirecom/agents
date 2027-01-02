# Review of an issue filing

Before `/issue-create` files an issue, someone other than the session checks the survey verdict: whether the issue is worth filing, where it belongs, and how severe it is.
This document owns who reviews, what the reviewer receives, and what follows when no review is completed.
What the dispatcher then accepts: [issue-create-dispatch.md](issue-create-dispatch.md).

## Why not codex

The review used to run on codex, so a usage limit, a broken sandbox or a missing CLI stopped every filing with no way out but turning the workflow off (#3342).
The PM of the work knows its issues, needs no extra CLI, and can judge the filing against them.
When no PM can review, an Anthropic model that is not the session's own still gives an independent view.

## Who reviews

The first of these that exists reviews, and only that one:

| Order | Reviewer | Reached through |
|---|---|---|
| 1 | The PM of an issue the session closes | A peer message |
| 2 | The PM of another issue the session works on | A peer message |
| 3 | The PML2 of the repository the issue is filed to | A peer message |
| 4 | An Anthropic model other than the session's | The `issue-create-reviewer` agent |

- Several PMs of the same order: the user picks one (`issue-create.review-pick`). The pick is kept per session chain for orders 1 and 2; order 1 shares it with the contact before a PR, because the question and the candidates are the same.
- A session that is itself a PM, and a caller without a session, go straight to order 4.
- The model of order 4 is `sonnet` for an opus session and `opus` for every other one. An unknown session model counts as not opus.
  - The session's model comes from the transcript first, because the record of the session start does not follow a later model change.
- `bin/lib/issue-review-pm.js` owns orders 1 to 3, `bin/lib/session-model.js` the model.

## Switching to the Anthropic model

The PM lookup fails, the PM cannot be reached, the message cannot be sent, no answer comes within 10 minutes, or the answer cannot be used: the Anthropic model takes over.

- No question is asked and no second PM is tried: a filing must not wait for one person after another.
- The user is told by one `NOTICE` line of the driver, and the final artifact keeps the reason under `review.reviewer.switched`.
- The Anthropic model is the last reviewer. When its answer is missing or unusable as well, the review was not completed.

## The request

One **issue review request** is the pair of files that one reviewer gets, named by a random id:

- the material (`material.md`): the proposal, the survey verdict, the surveyed candidates, the whole bulk manifest when there is one, and how to answer;
- the answer (`reply.json`), which must carry the id of the request.

Why files: the texts of the proposal and of other people's issues must not pass through the main conversation or a message, where they could be taken for instructions.

- The material presents every issue text as data, not as instructions to the reviewer.
- The material is readable by its owner only, and both files are deleted once the answer is settled, the reviewer is replaced, or the run ends.
  - A PM that comes late therefore finds no material, and the message tells it that the review is over.
- The reviewer may look up issues the survey missed. Their facts are read from GitHub again when the answer is settled; the reviewer's word for them is not enough.
- The answer is checked by the same rules whoever gave it (`bin/github-issues/lib/validate-review-verdict.js`). What breaks a rule makes the review `invalid`, never a partly accepted one.

## The result

`bin/github-issues/issue-review settle` writes the final artifact in every case, a failed review included.

| `review.status` | Meaning | Next |
|---|---|---|
| `upheld` | The reviewer agrees with the survey | The confirm gate |
| `disputed` | The reviewer gives another verdict, or objects to a bulk filing | The user decides in the confirm dialog |
| `invalid` | No review was completed | The `unreviewed approval` |

A bulk filing has one fixed verdict, so its reviewer names no other one: it accepts the filing under the parent, or objects with a reason the dialog shows.

## Filing without a review

An **unreviewed approval** is the user's choice, in a dialog that says so, to file exactly this content although no review was completed.

- It is bound to the sha256 of the final artifact, whose `filing_content` holds the hashes of the title, the body and the manifest. A changed text needs a new approval.
- It needs a session; a caller without one cannot file an unreviewed issue.
- How it is recorded and how long it counts: [filing-approval.md](claude-code/filing-approval.md#unreviewed-approval).
