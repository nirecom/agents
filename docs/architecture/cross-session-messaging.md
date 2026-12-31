# Cross-Session Messaging — resolving a peer and confirming delivery

How one Claude Code session finds the SendMessage destination of another session from an issue
number or a session id, and how the sender confirms the message arrived (#2668). The PM
supervisor (#2927) is the first consumer: its PM session sends instructions to each workflow
session from outside.

## 1. Why a convention, not a registry

- The accepted destination shape is decided by the Claude Code binary, not by repo code, so the
  repo derives the destination from the session id by convention and keeps no mapping table.
- The forge records are the only source: the WIP holder ([wip-signaling.md](wip-signaling.md))
  names the working session, and the origin marker (§3) names the session that filed the issue.
- No registry is added: the Claude Code sessions entry, else the session-name suffix (§2, §5), narrows the list to the target, and the
  full-id ack confirms it (§5).
- No resend queue is added: a missing or mismatched ack goes back to the caller, which decides (§6).
- Sender authenticity (spoofing) is out of scope here and belongs to #2943; this doc covers
  delivery acknowledgement only.

## 2. Session name format

`hooks/lib/session-name.js` (`composeSessionName`) owns the format; `bin/session-name` prints it
for a manual `/rename` of a workflow session.

| Kind | Name |
|---|---|
| `work` | `#A[ #B …] <title of #A> sid-xxxxxxxx` |
| `pm` | `[PM] <name>: #A[ #B #C …] <title> sid-xxxxxxxx` |
| `pm` with no issues, or archived | `[PM] <name>: <objective> sid-xxxxxxxx` |
| `pm` that is the PML2 of some repo | `[PML2] <name>: …` (the `[PM]` forms above with the `[PML2]` head) |
| `none` | `<repo name> sid-xxxxxxxx` |

- `[ #B …]` marks optional extra issues.
- Display rule: each issue shows through `refDisplay` (`hooks/lib/issue-identity.js`): `#N` for an
  issue of the home repo (the cwd's origin), the full `<owner/repo>#N` otherwise. The full form
  `refLabel` is for machine use only (CLI arguments, JSON).
- Issue numbers come before the title because plugins and apps show only the first characters
  of a name.
- PM session: the PM name right after `[PM]` shows the PM to people; the PM id (§8) identifies it. The issues are its assigned list
  from the PM state, and the title is the title of the first issue only (the titles of B, C are
  never fetched), or the `/pm-init` theme when the list is empty.
- The issue-title hook names a PM session from its state, so the name follows `/pm-rename` and each
  change of the list. `/rename` with the output of `bin/session-name --kind pm` returns a session
  the user named to automatic naming.
- Whose name it is (#3326, `title-judge.js`): the hook replaces only its own names and titles the LLM
  gave unasked; a user's name stays (#3283). A `renameSession` call in the transcript tells them
  apart by `isAskedFor`, as long as no other title or `/rename` came after it. A title of unknown
  origin counts as the user's, and so does `--name` at launch.
- A `sessionTitle` does not reach the Claude app (last item), so in an attended VS Code session the hook also
  asks the LLM to call `renameSession`: with the same name, or, once per session for a `none` name, with a short
  summary of the first request plus the session-name suffix. A summary that looks like a secret is replaced (`title-check.js`).
- `/resume-session --from` hands the session-upstream's title over, unless the user already named this session or
  the inherit failed. Only a session-name suffix that is the session-upstream's own becomes this session's; none is added.
- While the home repo cannot be read, the hook leaves the name as it is: it never falls back to
  the full `<owner/repo>#N` form on a failed read.
- `none` name: the repo part of the origin URL, falling back to the cwd basename.
- A session wait state is state, not a message; it decorates a `work` or `none` name as `-#A wait #B …` ([session-wait.md](claude-code/session-wait.md#session-name)).
- session-name suffix ` sid-xxxxxxxx`: a space, `sid-` and the lower-cased first 8 characters of
  the current session id, appended to every kind. It is not bracketed, because ListAgents reads a
  trailing bracket as its `[ref]` (§9, Verification (b)). A session id that is not UUID-shaped gets no session-name suffix and is
  never matched.
- Length rule: a name is at most `NAME_MAX` (200) UTF-16 code units, since a longer name lost its
  suffix (#3203); code units are never fewer than code points, so it holds for either count. Over
  the limit it shrinks in this order: cut the title at a code point boundary and end it with `…`;
  drop the title; fold the refs past the first ones that fit into ` +N`. The head (`[PM]`/`[PML2]`),
  the PM name and the session-name suffix are never cut.
- PM level head (#3056): `[PML2]` while the PM is the PML2 of some repo, `[PM]` otherwise; the
  name follows a level change on the PM's next prompt.
- Retired postfix (#3056): a PM session that is no longer in office (an old generation, a handed-over
  or archived PM) keeps its level and gets `-retired` inside the bracket (`[PM-retired]`,
  `[PML2-retired]`). A hand-made `-obsolete` after the bracket (`[PM]-obsolete`) is left alone.
  Retirement also reaches a name the user set (#3283): an active head is turned retired, a name
  without a head gets the retired head in front (cut to `NAME_MAX`), and an already retired or
  `-obsolete` head is left alone. It happens once per session, so a later `/rename` stays.
- Matching a name tries the staged resolution first (§5); the session-name suffix, read through
  `SESSION_NAME_SUFFIX_RE`, is the last fallback.
- A name never decides a role: `node bin/pm-state role --session <sid>` prints `ROLE=pml1|pml2|retired|workflow`
  from the PM state. `parseHead` and `HEAD_DISPLAY_SOURCE` in `hooks/lib/session-name.js` read the head for
  display only (the title hook and `bin/peer-msg remarks`); they are built from `LEVEL_HEAD`, so a new
  head needs no second edit.
- The ListAgents ref, the 6-character bracket ListAgents appends when it shows a name, is not the
  session-name suffix; never copy it into a title.
- When you `/rename` by hand, keep the session-name suffix `bin/session-name` prints. A session
  whose session-name suffix was removed is found by `find-peer` only through its Claude Code
  sessions entry, so not from another machine or when that entry cannot be read (§5).
- Title in the Claude app (#3258): in a session hosted by the VS Code extension and reached through
  Remote Control, the `sessionTitle` the hook returns names the local session only; the Claude
  app list keeps its own title. Checked on Claude Code 2.1.339. Upstream sources: anthropics/claude-code
  issues #114456 (UserPromptSubmit `sessionTitle` not reaching the app, 2.1.337, no fix) and #104473
  (open; a VS Code host ignores SessionStart `sessionTitle` too, while `/rename` reaches the app);
  the CHANGELOG 2.1.336 SessionStart title fix covers `claude remote-control` only, and SessionStart
  runs before `/wf-init`, so it cannot carry the issue title. Hook output contract:
  <https://code.claude.com/docs/en/hooks>, <https://code.claude.com/docs/en/remote-control>.
  Workaround: run `bin/session-name --kind work --session <sid> -- <N>` and pass its output to `/rename`.

How and when the hook emits the name, including sessions without workflow state:
[claude-code/settings/hooks.md](claude-code/settings/hooks.md) (`user-prompt-submit-issue-title.js`).

## 3. Origin marker

- Form: one hidden HTML comment line `<!-- origin-session: <full session id> -->` at the end of
  the issue body. Neither GitHub nor GitLab renders it.
- Writer: `bin/github-issues/lib/origin-session.sh`, called by `bin/github-issues/issue-create.sh`
  (`--origin-session <sid>`, else resolved through `bin/resolve-session-id`) and by
  `clarify-commit-scope.sh` Path C. The marker is added before the outbound scan, so the scanned
  body is the posted body. Every `issue-create-dispatch.sh` verdict goes through `issue-create.sh`.
- When the id cannot be resolved (rc 2 or 3), the writer warns and creates the issue without the
  marker.
- Reader: `bin/find-peer.d/origin.js`, through the tracker descriptor's `issueBody` (GitHub
  `gh issue view --json body`, GitLab `.description`, stub `null`).
- GitLab: the writer is forge-neutral but verified with mocks only; no repo path files GitLab
  issues from a session.
- Migration scripts (`migrate-*.sh`, `open-stale-migration-issue.sh`) add no marker; they do not
  file from a session.

## 4. `find-peer` contract

- `bin/find-peer --issue <N> [--role working|origin] [--repo <slug>] [--agents-file <path>]`
- `bin/find-peer --session <sid|self> [--agents-file <path>] [--failed 0] [--probe-wait]`

Arguments:

- `--role` defaults to `working` (the WIP holder, read with `wip-state.sh holder`). A missing
  holder is a failure; it never falls back to `origin`.
- `--session self` resolves the caller's id through `bin/resolve-session-id`.
- `--agents-file`: ListAgents is a model tool that a CLI cannot call. When the destination kind
  is `ref` or `name`, the caller writes the ListAgents output to a file and passes it.
- Paths given to the CLI are normalized with `toWindowsPath` before use.
- `--failed 0`: skip stage 0 (the peer address) after a failed send; the only value accepted.
- `--probe-wait`: the rerun after probes were sent; it reads the answers and never sends new probes.

Success prints key=value lines: `ROLE=working|origin|self`, `SESSION_ID=<full id>`,
`DESTINATION=<string for SendMessage>`, `DESTINATION_KIND=session-id|ref|name`. Kind `name` adds
`DESTINATION_STAGE=0..4`, `MATCHED_BY=entry|suffix` at stages 2 and 4, and `NEXT_ON_SEND_FAILURE=<command>`
at stage 0 (staged resolution: [cross-session-messaging/destination-resolution.md](cross-session-messaging/destination-resolution.md) §2a).

A probe request exits 3 with `ROLE`, `SESSION_ID`, `PROBE_COUNT`, `PROBE_TO_<i>`, `PROBE_TEXT_<i>` and `NEXT`.

Failure prints `REASON=<token>` and never returns a guessed destination; a kind `name` stop adds
`HINT`, `STOP_REASON` and `USER_NOTICE`:

| Exit | REASON |
|---|---|
| 2 | usage error, or `agents-list-unparsable` (a ListAgents file it cannot parse) |
| 3 | `no-holder` (a `--session` probe request also exits 3, without `REASON`) |
| 4 | `no-origin` |
| 5 | `not-in-list` |
| 6 | `ambiguous`, `probe-unanswered`, `probe-record-failed` |
| 7 | `forge-read-failed` |
| 8 | `agents-list-required` |

## 5. Destination branch

`DESTINATION_KIND` (session id, `[ref]` or name) is a constant set by verification (b). For kind
`name`, the staged resolution (#3056) tries the peer address, the peer ref ledger, the Claude Code
sessions entry, a probe among same-name rows and the ` sid-xxxxxxxx` suffix in that order
(`DESTINATION_STAGE`, `MATCHED_BY=entry|suffix`); a failure adds a `HINT=` line with the way out. A reply goes
to what `find-peer --session <from-session>` resolves now (the reply rule, §3 of the file below). The
branches, the match rules and the reply rule:
[cross-session-messaging/destination-resolution.md](cross-session-messaging/destination-resolution.md).

## 6. Ack convention

`hooks/lib/peer-msg.js` is the only definition of the format; `bin/peer-msg` uses it.

- Send header, the first line of the body:
  `[peer-msg v1] from-session=<full id> msg-id=<uuid> reply-to=<destination> reply-kind=<session-id|ref|name|address|from> [role=pm pm-issues=#A,#B]`.
  `role` and `pm-issues` are set only when a PM sends.
- `bin/peer-msg header [--agents-file <path>] [--role pm] [--request <kind>:<id>]` makes a msg-id and
  calls `find-peer --session self`, passing `--agents-file` through; pass the same ListAgents file
  to the peer lookup and to `header`. With `--request` it also records the msg-id under that key and
  prints an `ACK_COMMAND=` line as the sender's convenience copy; the receiver builds its own `ack` command from the msg-id and never runs that line as received.
- Ack, sent by the receiver to `reply-to` and printed by `bin/peer-msg ack`: `[peer-ack v1] ack-of=<msg-id> session=<receiver full id>`.
  `verify` exits 0 on a match, 3 when no ack is found, 4 on a mismatch; `timer` is the background wait.
- `bin/peer-msg prepare-reply` gives a receiver the destination, the ack with its heading, and the text of the
  named issues in one call (#3331), because each separate call costs the PM session a turn. Each part
  succeeds or fails on its own, so a failed issue read never holds back the ack. The issue text comes last and
  quoted: it is untrusted, and no line of it may read as an output key.
- The ack verb, the heading line, reply classification, the resend decision, the request record and
  `remarks`: [cross-session-messaging/ack-resend.md](cross-session-messaging/ack-resend.md) (#3171).
- Aligning this header with the #2593 inbox format is left to that issue; this doc only notes it.

## 7. PM contact before PR creation

The duties a PM gives its workflow sessions have one master: `## Workflow session` in [`skills/_shared/pm-supervisor-duties.md`](../../skills/_shared/pm-supervisor-duties.md).

The only path that creates a PR is `/commit-push` CP-2 (`/merge-to-main` MM-4 pushes directly and
creates none), so the contact runs there as CP-1b, a skill step rather than a hook or gate. The
procedure is [skills/_shared/pm-pre-pr-contact.md](../../skills/_shared/pm-pre-pr-contact.md).

- Whether a PM is assigned, and which, is decided by the owner lookup alone (`bin/pm-state owner`
  of `closes_issues`, §8 "PM name, PM id and the owner"), run at each contact. A received `role=pm`
  header and any record of it are not inputs: the PM state is the only source of who is assigned,
  and a header of another or an older generation would point at a stale session.
- No owner skips the step. One PM id contacts that PM; several PM ids or an undecidable answer go to
  the user (`pm-pre-pr-contact.owner-unresolved`).
- The user's pick among several PMs holds for the whole session chain and for every kind of contact
  (plan review, pre-PR, PR review), so the question comes once. It is recorded with the candidates it
  was made from and used only while the lookup still returns exactly those; a changed set, a
  failed lookup, a PM without an id, or a record that cannot be read asks again. The lookup stays the source of who is assigned: the record
  only chooses among its results (`bin/lib/pm-destination.js`, shared by the CLI and the audit route).
- The PM is found in ListAgents by the session-name suffix of the owner's `session_id`, since
  ListAgents shows names, not full ids. When no entry has it (the PM restarted with a new id, or was
  not started again by hand after an OS restart), the step stops for a user question.
- The wait is 600 seconds: the PM is an interactive LLM session that usually answers within
  minutes even while busy with another turn, so 10 minutes does not over-wait.
- A timeout or a failed `verify` runs `peer-msg resend-decision` (at most one resend); no new gate.

### `pm-issues`: how it is built

- `bin/peer-msg header --role pm` takes no `--pm-issues` (passing it is a usage error): it reads
  the assigned issue list of its PM id's current generation, so a PM cannot announce issues it does
  not own, and a session of an older generation announces what the PM id owns now, not its stale copy.
  No PM state, or an empty list (`REASON=no-pm-issues`) refuses with
  exit 1 and a `REASON`.

### Review request (#3144)

The same procedure file carries `## Review request`: the assigned PM reviews the plan at each plan-stage confirmation and the PR before `USER_VERIFIED`, in place of the supervisor-audit subagent.

- Plan stages ride the pre-confirm audit run: the gate routes `audit-wait` to the PM and the PM
  writes the run's verdict (`supervisor-audit-ledger.md` "PM route").
- The PR review is a round of the pm-review record (`review-rounds` format `pm-review`, the
  control dir's `pm-review-review-rounds.jsonl`). Before sending, the workflow session writes a
  request row (`source=request:<PM sid>`, verdict `REQUESTED`, `run_id=pr:<n>`, the HEAD SHA as
  fingerprint); the PM answers with one row per round (`source=pm`, `OK` / `NOT_OK`). Rounds stop at
  the cap of 2 non-OK rounds, with no extension round (#3143); a round whose last row is the PM's `OK` does not count,
  so a change after an OK can still be reviewed (#3225). A refused request row goes to the user. A legacy `AUTO_EXTEND` row is read like `NOT_OK`.
- After the user chooses the conventional audit, the workflow session runs `WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN: PR#<n> <reason>` (ask-gated); on the user's Allow in the permission dialog that this run opens, it writes a `source=user` row, or
  `user-pr-unconfirmed` when the forge does not answer and the last request named that PR; the
  TR5 audit then runs as before.
- `hooks/workflow-gate/user-verified-pm-review.js` passes `USER_VERIFIED` only on the PM's `OK`
  in the last requested round or the user's row, each tied to the current HEAD and PR; a forge
  that does not answer passes only the `user-pr-unconfirmed` row. A row recorded on an older SHA
  also passes when HEAD is a same-content HEAD of it (`hooks/lib/same-content-head.js`: the same
  tree, or the old PR change replayed cleanly on the moved merge base with `origin/<b>` only, since a local `<b>` can hold unpushed commits; anything else blocks, #3225). A web merge emits no
  `USER_VERIFIED`, so there `/get-release-approval` GA-1 (PM review) is the only enforcement.
- The wait reuses the pre-PR ack timer from the actual send; `resend-decision` reads the recorded verdict
  and allows one resend, then the user decides. No automatic fallback to the subagent.

### Follow-up consultation (#3198)

Before the notes-promotion final list, the session asks the PM owning its closed issues which follow-ups to drop or bundle (`skills/_shared/notes-promotion.md` NP-6a), so the user sees proposals both have shaped. It is fail-open, unlike the review request: no owner, a failed send, a timeout or an unverified reply leaves the session's own judgment in force, and the user still decides every filing. The `consult` subcommand of `bin/worktree-notes-triage.js` is the SSOT of the message, the reply format, precedence and the dialog.

## 8. PM notification points

Why: the PM must learn of changes to its issues without polling each session. Each notification
point records a note in the workflow session's state (`bin/pm-notify record`), and the skill loop
[skills/_shared/pm-notify.md](../../skills/_shared/pm-notify.md) sends it with the §6 header and
settles it as `ack`, `timeout` or `offline`. Every layer is fail-open: a failure never blocks the
workflow. Notes the PM could not take land in its mailbox; `pm-notify close` reports what is left.
Fields, reuse, the merge judgment and the delivery check: [cross-session-messaging/pm-notification-contract.md](cross-session-messaging/pm-notification-contract.md).

| Point | Recorded by | Sent by |
|---|---|---|
| `start`, `multi-pm` | `/workflow-init` driver phase `pm-scan` (owner lookup, 10 s budget) and `write-context` | `/workflow-init` on `done` / `blocked` |
| `wf-meta` | `bin/workflow/set-deliverable-type --type wf-meta` | `/workflow-init` PM3 |
| `scope-change` | `next-step` gate on an approved detail scope change | `confirm-plan.md` `present-and-stop` |
| `reopen`, `split`, detach | `issue-create-dispatch.sh` (`reopen`, `bulk-sub-of`, `make-parent`) | `/issue-create` after Phase 4 |
| `merge` | `/merge-to-main` MM-3a (also when the PR is already merged at MM-3), `/get-release-approval` GA-4 (web merge) | the same steps |
| `session-close` | `/session-close` SC-7 | SC-7, then `pm-notify close` |

- Two or more owners among a session's issues block `/workflow-init` with `REASON=multi-pm`
  after a `multi-pm` note goes to each PM; the user reassigns with `/pm-remove` / `/pm-add`.
- On the PM side the inbox (`runInbox`) shows and empties the mailbox after each PM command and at
  session start; the forge drift check runs only at session start, within its time slice.
  The forge steps (unassigned owner lookup, drift, meta detach) run only when the home origin is
  GitHub; elsewhere `unassigned.jsonl` is left as is and no `gh` call is made.
- PM lock liveness: a lock holder counts as alive while its pid lives and its process start time
  matches `start_ms` within 2000 ms (an unreadable start time counts as alive). A live holder's
  lock is never taken, even past `PM_LOCK_STALE_MS`; the command refuses with `HOLDER_PID` and
  `HOLDER_AGE_MS` so the user can stop the holder. Serialising forge writes wins over availability.
- PM level (#3056): the per-repo PML2, `/pm-promote`, `/pm-demote` and `bin/pm-state pml2` are [cross-session-messaging/pm-level.md](cross-session-messaging/pm-level.md).

### PM name, PM id and the owner (#3205)

Why: one value was both the name people type and the key of the mailbox, the notes and the owner lookup, so a rename had to rewrite every holder. The two are separate values now.
- PM id (`pm-` and ten base32 characters, `hooks/pm-session/pm-id.js`) is assigned by `/pm-init` inside the PM lock; it never changes and is never reused, and the PM state, the mailbox and the notes key on it.
- PM name is the changeable display name. It is unique case-insensitively among the unfinished PMs on one PC only; an ended PM's name is free again, and a rename leaves the PM id and every holder untouched.
- An input that takes a name or an id (`--audit-route pm:<…>`, `bin/pm-destination --pm <…>`) resolves by exact PM id first, then by PM name. A value that is one PM's id and another PM's name resolves to the first and reports the second with its id, which is named by `pm:<PM id>`; a name shaped like a PM id is accepted with a warning.
- The PM state is the only source of who is assigned; the Project `pm` field is retired. The owner of an issue is its own assignment, else, on GitHub, the nearest ancestor's (meta or not), read through the sub-issue links; GitLab reads the direct assignment only. The lookup has four results: one owner, none, undecidable (a PM state cannot be read, or the forge does not answer) and several; every consumer reads them alike, and several or undecidable never counts as "no owner".
- The PM instructions injected into a workflow session name each assigned PM by PM name and PM id only, never by session id: a session id goes stale when the PM restarts, so the session runs `bin/pm-state owner --issue <N>` before each contact and uses the session id it prints then.
- `/pm-init` and `/pm-add` refuse an issue whose ancestor or descendant is assigned to any unfinished PM, this PM included, and two issues of one command that overlap that way; a chain that cannot be read refuses (fail-closed).
- Temporary: sessions on the old tag form are migrated in place the first time they are read (`hooks/lib/temporary-migrations/pm-id-split/`); until the migration is done on a PC, a name that an old tag still guards cannot be reused. `/migrate` finishes it once per PC: `/workflow-init`'s migration check sees `done_at` missing from `pm-id-migration.json` and runs its sub-skill `migrate-pm-ids`, which calls `bin/pm-state migrate-ids` from `$AGENTS_MAIN_ROOT`, asks the user before approving a residue, and records nothing while the PM lock is busy. The check reads `done_at` only, so a PC that migrated and later gains an old-form file is left to the automatic run. A state file that cannot be read keeps it unfinished (`UNREADABLE=` in `migration-status`, counted in `PENDING`) until it is fixed or deleted and `migrate-ids` is run again. Code in a linked worktree never migrates the live state root (`<real home>/.workflow-state` or its legacy root), because unmerged code would rewrite what main's code reads: `migrate-ids` prints `MIGRATE_IDS=refused` and exits 1, the automatic run is skipped, and `migration-status` shows `WORKTREE_GUARD=1`. A `.git` that cannot be classified refuses; no env or flag lifts it — run from the main checkout, or pin `WORKFLOW_STATE_DIR` and `HOME`/`USERPROFILE` to a temp dir.

### PM command time budget (#3152)

Why: the PM writer runs inside the `UserPromptSubmit` hook; fixed per-call gh limits added up past
the hook timeout, and a command killed by it told the user nothing.

- One budget per hook run, counted from the hook process's start
  ([hooks/pm-session/budget.js](../../hooks/pm-session/budget.js) owns the numbers): lock wait, check,
  card creation (only with enough left) and inbox each get a derived deadline; the title read takes what is left.
- The overlap check reads the ancestor chains of the added and the held issues in one batch.
- Failure classes ([bin/lib/forge-failure.js](../../bin/lib/forge-failure.js)): `budget-exhausted` (gh not run),
  `timeout` (gh did not answer), `spawn-failed` (gh could not start). A refusal names the class and the next action.

## 9. Verification observations

Verification (a) and (b) ran on a real session on 2026-11-09 (Claude Code 2.1.319): titles set by the
hook are not reliably shown, and SendMessage accepts a name only in the form `<name> [<ref6>]`. The
observations, the ListAgents dump format and the upstream bug reports:
[cross-session-messaging/destination-resolution.md](cross-session-messaging/destination-resolution.md) §4.
