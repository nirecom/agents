# Worker dispatch — the commit-push worker

What/Why for `bin/worker-dispatch/workers/commit-push.js` and its
entrypoint-private modules under `bin/worker-dispatch/workers/commit-push/`.
The Stage 3 worker that replaced `agents/commit-push-worker.md` (#1673).

Operational procedure lives in `skills/commit-push/SKILL.md`. Field types and
defaults live in `hooks/lib/worker-dispatch-registry.js` (SSOT). The generic
child-process contract (`envScope`, `input`, anchors) lives in
[spawn.md](spawn.md). This file explains the worker's own shape and reasons.

## Module map

| module | owns |
|---|---|
| `commit-push.js` | dispatch + re-export only |
| `commit-push/procedure.js` | steps 0-6 and 8, the run() spine, the artifact log |
| `commit-push/gate.js` | the D1 gate seam, gate env resolution, child-process helpers |
| `commit-push/push.js` | step 7 — push attempts and the rebase ladder |
| `commit-push/pr.js` | step 9 — the idempotent PR step and the outbound scan |
| `commit-push/pr/body.js` | the issue lines and markers of the PR body, and the `refs_issues` conflict check |
| `commit-push/commit-timeout.js` | step 4 — the commit timeout limit and the `commit_timeout` report |
| `commit-push/this-pr-gate.js` | before step 5 — the `this_pr_open` hold on push and PR |

## The ten steps

The step numbers are kept from the agent prompt this worker replaces, so a
reader of either document is looking at the same procedure:

| # | action | why it is here |
|---|---|---|
| 0 | `git rev-parse --abbrev-ref HEAD` | `payload.branch` IS the checked-out branch |
| 1 | `git diff --cached --stat` | staged changes exist at all |
| 2 | `bin/check-unstaged-tracked.sh` | Gate 3 staging verification (skipped in `wip_mode`) |
| 3 | D1-a: workflow-gate before commit | see D1 below |
| 4 | `git commit` | `--no-verify` is prohibited; `hooks/pre-commit` still runs, under [the commit timeout limit](#the-commit-timeout-limit-and-the-pre-commit-section-marker) |
| 5 | `bin/probe-remote-bootstrap.sh` | empty remote → `bootstrap_pending`, deferred to `/merge-to-main` (MM-3b) |
| 6 | D1-b: workflow-gate before push | see D1 below |
| 7 | `git push`, 3 attempts, rebase ladder | never a force flag |
| 8 | `enforce_worktree=off` / non-GitHub remote | → no PR |
| 9 | `gh pr view` (reuse) or `gh pr create` | idempotent PR step |
| 10 | write the combined child output to the artifact log | best-effort |

Step 0 fails closed. Nothing downstream re-derives the branch: the upstream
probe, the push refspec, the protected-branch test and `gh pr create --head` all
take the payload's word for it. A stale or crafted payload would otherwise
commit and push THIS worktree's staged changes under another branch's name, or
claim a safe name while the checkout is on `main` and walk past
`isProtectedBranch()` entirely. A probe that cannot answer is a mismatch, not a
pass — this runs before the first mutation, so failing closed costs nothing.

Right after step 0 the worker checks `refs_issues`, the issues this PR works on
but must leave open because a later PR continues them. Each gets a `Refs` line
and the `issue-close-pr-of` marker, never `Closes`, so
`find-pr-by-marker.sh --all` can later list every PR of the issue. An issue that
is also in `closes_issues`, or that the PR body or commit message closes with a
closing keyword, would be closed by the merge against the caller's intent: the
worker reports `staging_check_failed` naming the issue, before any commit.

Between steps 4 and 5 the worker holds the push, and so the PR, while
`WORKTREE_NOTES.md` at `worktree_path` carries an unsettled this-pr finding
(#3145): it reports `this_pr_open` and the commit stays local. A this-pr finding
belongs to this PR, so a reviewer must never see the PR without its fix. The
empty-stage resume with nothing left to push meets the same hold before the PR
step. The hold fails closed: an unusable `worktree_path` or unreadable notes
also hold, because an unread notes file cannot prove there is nothing open.

Step 10 is best-effort in the other direction: a refused log write must not turn
a completed push into a reported failure. `fsguard` routes the bytes through
`redactSentinels`.

## D1 — why the gate runs inside the worker

Moving `git commit` / `git push` out of the Bash tool also moves them out of
PreToolUse, where `hooks/workflow-gate.js` used to see them. Two guards go with
it: the commit-completion gate (`run_tests` / `review_security` / docs /
`user_verification`) and the MERGE GATE, which blocks a push to a protected
branch until `user_verification` completes regardless of `ENFORCE_WORKTREE`.
`hooks/pre-commit` replaces neither.

So the real gate binary is driven as a child process twice, with a synthetic
PreToolUse payload on stdin, and the `command` string it is asked about is the
argv this worker is about to spawn — joined from that exact array, never a
hand-written approximation. The push argv is therefore decided BEFORE the gate
runs. A bare `git push` is never issued: `merge-detect.js` decides on explicit
refspecs, so the bare form can slip past the classifier.

The payload carries the worktree as its top-level `cwd`, as a real PreToolUse
payload does. The gate picks the repository it judges from that field, so
without it a sibling-repo commit is judged against the session-start repo.

No payload free text is ever part of that argv. The commit message reaches git
on stdin (`git commit -F -`) because the gate resolves the repository it judges
by scanning the command string — `hooks/workflow-gate/repo-resolution.js` looks
for a `git -C <path>` anywhere in it — and author-controlled text inside `-m`
could name a different repository than the one being committed to, one whose
state resolves to "approve". Keeping the message off the command line closes
that, and keeps it out of the process table.

`-c workflow.wip=1` must precede the subcommand: git ignores it afterwards, and
`workflow-gate.js` only recognizes the pre-subcommand form.

**FAIL-CLOSED.** A gate child that crashes, times out, or answers with something
that is not JSON is NOT permission. Every such degradation stops the run with
`gate_blocked`; when the push target is a protected branch the summary says so,
because that is the case where continuing would have been irreversible.
`workflow-gate.js` prints its verdict and always exits 0, so a non-zero exit
means it died before deciding — silence, not permission. Permission is exactly
one token, `approve`: `deny`, `ask`, a typo, or a decision this worker predates
are all refusals, because an allowlist of one cannot be widened by anything the
gate learns to say later. (The gate's `allow` spelling is also accepted; an
`ask` verdict is reported as a refusal that says the gate asked.) When the legacy
`decision` and `hookSpecificOutput.permissionDecision` disagree, the non-allow
one wins.

## Gate env resolution

The seven names of `GATE_ENV_SCOPE` in `gate.js` are the six workflow env vars
below plus `WORKFLOW_DECISION_TIME_LIMIT_MS`, a fixed value (`GATE_TIMEOUT_MS`
minus 10 s) that widens the gate child's decision time limit from the hook
path's 10 s so a large staged set is not cut off
([hook-timeout.md](../settings/hook-timeout.md#decision-time-limit)). The six are resolved to
concrete values and passed EXPLICITLY through `extraEnv` — never read from
`process.env`. They are also in the entry's `envPassthrough`, which permits
silent inheritance, and an inherited `WORKFLOW_STATE_DIR` points the gate
child at a different session's state, where every step reads "missing" and the
gate approves everything. That is the quiet failure this resolution exists to
prevent (Risk 3).

**Which side wins.** The four vars that name a session, a checkout, or the
worktree-enforcement mode (`WORKFLOW_PLANS_DIR`, `WORKFLOW_SESSION_ID`,
`CLAUDE_PROJECT_DIR`, `ENFORCE_WORKTREE`) come from the validated payload and
the resolved anchors ONLY — the same rule `spawn.js` applies to
`AGENTS_MAIN_ROOT`. An inherited `WORKFLOW_SESSION_ID` or `CLAUDE_PROJECT_DIR`
from a stale or poisoned parent env would otherwise out-rank the payload and
point the gate at another session's step statuses or another checkout's staged
changes — i.e. redirect the verdict away from the work actually being
committed; an inherited `ENFORCE_WORKTREE` would let a poisoned parent env
silently downgrade the gate's own enforcement mode.

The other two have no payload or anchor counterpart, so they are read from the
`.env` at the `SCRIPT_CHECKOUT_ROOT` anchor via `readEnvFile()`, which is pure and never consults
`process.env`. That file lives in the reviewed main checkout resolved from the
module's own realpath (`anchor.js` `resolveScriptCheckoutRootAnchor` has no env candidate for the
same reason), so neither value is forgeable by an inline `VAR=x node bin/...`
prefix or by a poisoned parent env. Both are decisions a gate depends on:

- `WORKFLOW_STATE_DIR` names the state root the gate reads step statuses from —
  a planted directory holding a fabricated state file makes it approve.
- `DEFAULT_BRANCHES` is the protected-branch set arming both
  `isProtectedBranch()` and `merge-detect.js`'s own `getProtectedBranches()` in
  the gate child, so a list omitting main/master disarms the merge gate.

`readEnvFile` returns null when the file is missing or unreadable; that is
treated exactly like an empty map and the documented defaults apply.
Without a `.env` value the dir is `getSessionStateDir(sid, { pin: null, envFallback: false })`:
it never reads `process.env.WORKFLOW_STATE_DIR`, and routes from `<HOME>` exactly
as the gate child would for that session (`~/.workflow-state/`, or the legacy
root for a pre-move session — [state-dirs.md](../state-dirs.md#state-root-migration-temporary)).

## The commit timeout limit and the pre-commit section marker

The worker's commit runs `hooks/pre-commit`, whose run time grows with the staged set. A
fixed 300 s git timeout killed a legitimate 696 s commit (#2762), so the commit
alone runs under the commit timeout limit; every other git call keeps the 300 s default.

**Decision order.** `COMMIT_TIMEOUT_SECS` in the script checkout `.env` (read via
`readEnvFile()`, never `process.env`, like the gate env above) is used as-is when
it is an integer 1-86400 without a leading zero (at most 5 characters), with
neither floor nor cap, and the staged files are not counted. Any other non-empty
value is logged as ignored. Otherwise the limit is
`min(3600 s, max(300 s, staged files × 5 s))`; when the staged files cannot be
counted it is the 300 s floor. `.env.local` cannot override it
(`ENV_ENTRY_BLOCKLIST_EXACT`), since an override the reader never sees would only
mislead.

**Coefficients.** The measured cost was 3.35 s per staged file; 5 s per file
leaves headroom. The 300 s floor is the old fixed timeout, so a small commit is
never given less than before; the 3600 s cap bounds a run nobody is watching.
Revisit them once #2507 changes the pre-commit cost.

**Scope.** Only `git commit` uses the limit. Push, fetch, rebase and the PR step
are network- or replay-bound, not bound by the staged set.

**What `commit_timeout` reports.** `commit_timeout` needs both a kill and an
elapsed time that reached the commit timeout limit: the shared spawner flags any
signal kill as timed out, so an earlier kill (an external kill, an output
overflow) is a plain commit failure naming the signal, without the after-stop
probes. The summary (≤ 300 characters) gives the elapsed time, the commit
timeout limit and where it came from, the name in the last pre-commit section
marker, and the state found after the stop, and says to raise
`COMMIT_TIMEOUT_SECS` in `.env`.

**After the stop.** A stopped commit may still have landed, so the worker never
says "nothing was committed". It compares HEAD before and after (`unchanged`,
`advanced`, or `unknown` when either probe failed) and checks whether
`index.lock` remains. It never deletes the lock: on POSIX git removes it when
killed by SIGTERM, but a forced kill on Windows can leave it behind, and only the
user can tell whether another git process still owns it. The caller's re-run
pushes a landed commit through the empty-stage resume.

**Pre-commit section marker contract.** At the start of each check, before that check's
own guard, `hooks/pre-commit` prints one stderr line `pre-commit-section: <name>`
(`<name>` matches `[a-z0-9][a-z0-9-]*`); the agents-repo gate runner prints
`agents-repo-gate-<checker name without .sh>` before each checker. The line format is
unchanged by the Node rewrite (#2507): the helper is `hooks/pre-commit.d/output.js`, and the
section names and their order come from the registry `hooks/pre-commit.d/registry.js`
([pre-commit-runner.md](../pre-commit-runner.md)). The worker reads only the last pre-commit
section marker, truncated to 48 characters, and reports `unknown` when there is none.

**Always in the background.** The limit can exceed the 600 s cap of a foreground
Bash call, and only the worker knows it before the run. Copying that computation
into each caller would break the single source, so callers always dispatch
commit-push in the background (`skills/_shared/worker-dispatch.md` WD-CP).

## Step 7 — the push retry and the rebase ladder

Three attempts, with waits before attempts 2 and 3 only. No force flag is ever
assembled — not `--force`, not `--force-with-lease`.

A non-fast-forward rejection triggers the ladder: fetch, replay this branch on
top, retry the SAME explicit push. `--autostash` keeps an unrelated dirty
worktree out of it.

**Why fetch and rebase are two calls, not one `git pull --rebase`.** The single
`pull` fused two very different operations under one env scope. The fetch half
is a network operation and genuinely needs `SSH_AUTH_SOCK`. The rebase half is a
local replay that runs repo-configured hooks (`pre-rebase`, `post-rewrite`) and
merge/smudge drivers — a code-execution surface, and one that has no use for the
signing socket. Splitting them lets the rebase run with `envScope: []`, so
branch-supplied hook code cannot reach the agent. The rebase targets
`origin/<branch>`, the same ref `pull --rebase origin <branch>` resolved to.
