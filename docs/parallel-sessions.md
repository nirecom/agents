# Parallel Sessions: Worktree Workflow

How to run multiple Claude Code sessions on the same repository simultaneously
without stepping on each other.

## Why Worktrees

Without worktrees, parallel sessions on the same repository share one working tree.
Three failure modes occur:

1. **Race on default branch.** Session A commits to main; session B's rebase/push
   conflicts. One session's work is silently overwritten or rebased away.
2. **Unclear ownership.** Partial edits from two sessions appear mixed in `git status`.
   Attribution and rollback become ambiguous.
3. **Gitignored state collision.** Both sessions share one `.env`, one `data/`, one
   `node_modules`. A long-running process in session A is killed by session B's `npm install`.

Git linked worktrees give each session an independent working tree with a shared object
store. Sessions can work concurrently with full isolation.

## Path Layout

All worktrees follow a two-level layout:

```
<base>/<task-name>/<repo-name>
```

| Variable | Default | Description |
|---|---|---|
| base | `<repo>/.claude/worktrees` | Each repo keeps its worktrees inside itself, so `EnterWorktree` raises no confirmation dialog. Setting `WORKTREE_BASE_DIR` in agents config (`.env`) replaces it with one base shared by every repo. `bin/worktree-base` prints the resolved base. |
| `task-name` | derived automatically | Short task identifier, shared across repos (`[a-zA-Z0-9][a-zA-Z0-9_-]*`). Derived by `/worktree-start` from the session intent — never asked for. |
| `repo-name` | git repo directory name | Set automatically by `/worktree-start`. |

**`additionalDirectories` under the in-repo default:** the `../dotfiles` entry in `settings.json` resolves against the directory Claude Code was launched from (the main repo), not the worktree. With the in-repo default it therefore names the sibling **main repo** — including that repo's `.claude/worktrees/` — rather than a sibling worktree under a shared base. Address a sibling repo's worktree by its full path (`<sibling>/.claude/worktrees/<task-name>/<repo-name>`), not by `../<repo>` from inside your own worktree.

**Explicit base inside a repo:** the main-worktree create exemption covers only `<repo>/.claude/worktrees/`. A `WORKTREE_BASE_DIR` pointing at another path inside the repo falls outside it, so creating a worktree there from the main worktree is blocked by `enforce-worktree` and needs your explicit approval (or `ENFORCE_WORKTREE=off`). Point an explicit base outside the repo.

**In-repo base detection:** whether a path is inside `<repo>/.claude/worktrees/` is judged on real paths, so a symlinked or junctioned `.claude/worktrees` is treated as redirected and gets no create exemption (fail-closed; a path that cannot be resolved is refused). Letter case is folded on Windows and macOS only (`bin/worktree-base` prints `WORKTREE_BASE_FOLD_CASE=on|off`); Linux stays case-sensitive. The `.git/info/exclude` registration of the base is idempotent, and both global-gitignore installers apply the agents-managed block (which lists `.claude/worktrees/`) through `bin/global-ignore-apply`.

**Ignore registration before the first `git add -A`:** the base is registered in the main repo's `.git/info/exclude` at three points — the start of every SessionStart (the cwd repo), a PreToolUse backstop on every Bash command (the cwd and each `git -C` / `--work-tree` target; it never blocks a command), and `/worktree-start` WS-6 just before `git worktree add` (`bin/worktree-ignore-ensure`). An in-repo base is (a) the default `<repo>/.claude/worktrees/`, or (b) an explicit `WORKTREE_BASE_DIR` that really lies inside the repo; worktrees created by hand under either are picked up from `.git/worktrees/*/gitdir`. The default `.claude/worktrees/` line is registered in advance even when an explicit base is set (in-repo or not), so a worktree made by hand under the default base is covered in a repo whose own `core.excludesFile` hides the global layer; only a redirected default base is skipped.
SessionStart and WS-6 both re-apply the agents-managed block to the global layer: the default `~/.config/git/ignore` (or `$XDG_CONFIG_HOME/git/ignore`) and the file a system/global `core.excludesFile` names (the last resolved target is recorded under the workflow state root, so it is re-applied even when git cannot run in time). Each changed file is announced in one line (`repo-ignore:` at SessionStart, `worktree-ignore-ensure:` at WS-6); a corrupt marker pair or an unwritable file is left as it is and reported in one line, and WS-6 never stops on it.
When a written global-ignore file (any of the three roles, followed through links) lies in a git work tree such as a dotfiles checkout and differs from that repo's `HEAD`, each caller adds one separate line naming the file and the repo; SessionStart repeats it on every start until the change is committed there:
```
repo-ignore: git/ignore in the repo at <repo> differs from HEAD (agents-managed block of the global ignore); commit it in that repo
worktree-ignore-ensure: git/ignore in the repo at <repo> differs from HEAD (...); commit it in that repo
global-ignore-apply: default git/ignore in the repo at <repo> differs from HEAD (...); commit it in that repo
```
The line compares the whole file with `HEAD`, so it also appears when the only uncommitted change is your own edit outside the agents-managed block.
When git cannot answer in time (SessionStart gives it 800 ms) or fails, the line says `<file> lies in the repo at <repo>; it may need a commit there (tracked state not confirmed: <reason>)`. An untracked or ignored file, or one outside any repo, gets no line; the exit code of `bin/global-ignore-apply` never changes.

**Leftover gitlinks:** a gitlink under the fixed `<repo>/.claude/worktrees/` (never under an explicit base) is a leftover when HEAD does not hold that path and the `.gitmodules` in the index (read by git's own config parser, never the working-tree copy) does not name it as a submodule path. Two places remove leftovers; both keep the worktree's files.
- The global pre-commit check `worktree-gitlink-unstage` runs in every repo and removes leftovers from the index being committed, whether or not the ignore rules cover them. With other staged changes the commit goes on (`pre-commit: auto-unstaged worktree gitlink(s) under .claude/worktrees/: <paths>`); when the leftovers were all it held, the commit stops after removing them and names `git commit --no-verify` as the way to commit them anyway. A plain `git commit` works on the real index, so a retry goes through. `commit -a`, `-i` and `commit -- <paths>` hand the hook a temporary index, so the hook prints `pre-commit: the real index still holds <paths>; remove it there with: git rm --cached -q -- <paths>` (paths quoted for a POSIX shell). Run that command when the commit was stopped, or after `commit -- <paths>`; a `commit -a` or `-i` that goes through replaces the real index, so the gitlink is already gone. An unreadable or unmerged `.gitmodules` removes nothing and says so in one line (`pre-commit: kept worktree gitlink(s) ... because .gitmodules could not be read`); the commit goes on.
- SessionStart removes leftovers from the main worktree's index only when the ignore rules already cover them; an index lock, an unreadable `.gitmodules` or a git failure removes nothing.

**Known limitation (registration):** the residual limits of the guarantee are stated in issue #3166. In addition: a worktree inside the repo but outside an in-repo base, and worktrees under a former explicit base after `WORKTREE_BASE_DIR` changed, are never registered. The global layer is not applied to a `core.excludesFile` target that is a relative path or cannot be written, nor by the Linux installer on a host without node (SessionStart or WS-6 applies it later). An existing worktree reused by `/worktree-start` WS-2 skips WS-6, so its global-layer re-apply waits for the next WS-6 or session start. On a machine where every session start runs out of time, leftover gitlinks are not cleaned up (WS-6 does not clean up; the ignore rule still prevents new ones). A gitlink at a path HEAD holds as a regular file is kept, since removing it would stage that file's deletion. git does not run pre-commit for a conflict-free `merge --no-ff`, a conflict-free `cherry-pick`, a `rebase` pick or `rebase --continue`, so a gitlink an incoming commit already carries lands in HEAD on those paths; `merge --no-commit` followed by `git commit`, a commit after resolving a merge conflict, and `cherry-pick --continue` do run the check. `git commit --no-verify` skips it.

**Known limitation:** macOS is folded by platform, not by probing the filesystem, so on a case-sensitive APFS volume two directories differing only in case are treated as one. Likewise, when `bin/worktree-base` fails, the Linux prune of `review-* --all` scans uses a case-insensitive clause and may skip a same-named directory that differs only in case (a stderr warning is printed). Both are accepted trade-offs of the single platform rule. On Windows and macOS, a parent directory that can be traversed but not listed (for example POSIX mode 0311, execute without read permission) makes the in-repo check fail closed: the base is refused and its `.git/info/exclude` entry is not registered, because the on-disk spelling cannot be read.

**Shared-base example on Windows** (set in `.env`; `EnterWorktree` then asks once per entry):
```
WORKTREE_BASE_DIR=C:\src\worktrees
```

With two repos sharing one task:
```
C:\src\worktrees\
  auth-refactor\
    agents\          ← worktree for agents repo
    dotfiles\        ← worktree for dotfiles repo
```

## Lifecycle

```
/worktree-start
│  Derives task-name + branch type → path
│  mkdir -p <base>/<task>
│  git worktree add <path> -b <type>/<task>
│  Copies gitignored state via .worktreeinclude (automated)
│  Writes WORKTREE_NOTES.md
│
│  ← work happens here (multiple sessions OK) →
│
/commit-push              (push_branch; from inside the worktree)
│  git add / commit / push
│  gh pr create --fill (if no open PR); never merges
│
/get-release-approval     (user_verification)
│  preflight (PR mergeable, verification gate)
│  USER_VERIFIED dialog — the one user confirmation
│
/merge-to-main            (merge_to_main)
│  gh pr merge <PR number> --squash
│  remote head delete (GitHub; merged, non-fork, worktree branch + SHA match; fail-open)
│
/worktree-end             (cleanup; never merges)
   gh pr view → PR number, bootstrap check
   cleanup:
     git worktree remove <path>
     git worktree prune
     rmdir <base>/<task> (if empty)
     git branch -D <branch>
     git fetch --prune
```

## Gitignored State: `.worktreeinclude`

`/worktree-start` automatically copies gitignored files from the main worktree to the
new linked worktree. Two files in the repo root control what is copied:

| File | Purpose |
|---|---|
| `.worktreeinclude` | Allowlist — gitignore-syntax patterns for files to copy |
| `.worktree-copyignore` | Denylist — overrides `.worktreeinclude`; entries here are never copied |

**Copy conditions:** a file must match `.worktreeinclude` **and** be gitignored (`git ls-files --others --ignored`). Tracked files are never copied.

**Default `.worktreeinclude`** (agents repo):
```
.env
.env.local
.env.development
.env.test
.private-info-allowlist
```

**Default `.worktree-copyignore`** (always denied):
```
.env.production
.env.staging
*.pem / *.p12
*deploy*key* / *credential*.json / *service-account*.json
.worktree-backup/
.worktree-backup
```

**Recursion roots** — `.worktree-backup/` and any worktree base inside the repo are left out of the file listing, so they are neither copied nor reported as denied. Paths that git lists anyway (a nested repository, or a root differing only in letter case) are stopped by a guard and counted in `recursionBlocked`; they do not make the copy `partial`.

The copy is **blackbox** — Claude never reads file contents, only paths. The mechanism (`bin/worktree-copy-include.js`) returns a JSON report: `{ copied[], skipped[], denied[], errors[], recursionBlocked }`, where `denied` holds only `.worktree-copyignore` denials.

With `--bounded-output` (used by the copy worker) the report stays within 64 KiB: `{ copied[], denied[], errors[], recursionBlocked, totals }`. The lists may be shortened; `totals` (`copied`, `skipped`, `denied`, `errors`) holds the exact counts.

If the file listing exceeds its 32 MiB limit, nothing is copied and the report carries an error.

Negation patterns (`!foo`) in `.worktree-copyignore` are stripped and warned — the denylist cannot be opt-out overridden.

## Defense Layers

Three enforcement layers prevent accidental writes to the main worktree:

| Layer | Mechanism | Trigger |
|---|---|---|
| PreToolUse hook | `enforce-worktree.js` (Node.js) | Every Edit / Write / MultiEdit / Bash write tool call |
| Pre-commit hook | `pre-commit` (bash) | Every `git commit` |
| Skill guidance | `/worktree-start` procedure | Session setup |

The hook blocks when:
- The tool targets the **main worktree** (`--git-common-dir == --git-dir`), regardless of branch.
- The tool targets a **protected branch** (main/master) even inside a linked worktree.

## `ENFORCE_WORKTREE=on` vs `off`

| Behavior | `on` (default) | `off` |
|---|---|---|
| Writes from main worktree | Blocked — `enforce-worktree.js` (PreToolUse) + `pre-commit` | Allowed |
| Protected-branch commits | Blocked — `pre-commit` | Allowed |
| Merge gate (`gh pr merge` / `git push origin main`) | Blocks until `user_verification` complete — **unconditional** in both modes | Same — unconditional |
| Delivery path | `pull_request`: `/commit-push` opens the PR (`push_branch`), `/merge-to-main` merges it | `direct`: `push_branch` and `cleanup` are skipped; `/merge-to-main` commits and pushes to main |
| Worktree setup required | Yes — `/worktree-start` before work begins | No |
| Intended use | Parallel features, multi-session work | Single trivial commits (typo, lockfile-only) |

Set in agents config (`.env`):
```
ENFORCE_WORKTREE=off   # trivial one-liner; re-enable immediately after
```

**Path exclusion (path-coverage)** — `ENFORCE_WORKTREE_EXCLUDE` exempts the given paths from
enforcement. An entry with a glob metachar (`*` / `**`) matches file paths via glob; a plain
path entry matches via path-boundary prefix (covering that path and its whole subtree). Both
`enforce-worktree.js` and `pre-commit` honor it. Glob and plain entries may be mixed:
```
ENFORCE_WORKTREE_EXCLUDE=C:\src\repo-a;C:\src\**\todo.md   # POSIX: /home/<user>/repo-a;/home/<user>/agents/docs/**/*.md
```

> **Migration:** `ENFORCE_WORKTREE_EXCLUDE_REPOS` is deprecated. Move the same entries to
> `ENFORCE_WORKTREE_EXCLUDE` (a one-time deprecation warning is printed until you do).

**Additional session-scope repos** — `ENFORCE_WORKTREE_ADDITIONAL_REPOS` (formerly
`ENFORCE_WORKTREE_EXTRA_REPOS`) lists extra repo roots recognized as targets for `gh` write
commands. The CWD repo is always included.

> **Note:** The merge gate (`user_verification` block on `gh pr merge` and protected-branch push)
> fires in **both** modes. It is enforced by `workflow-gate.js` independently of the worktree guard.

## New Repo Bootstrap (first commit on empty remote)

**When it fires:** the GitHub remote exists (was just created via `gh repo create` or the web UI) but has no default branch yet — `git ls-remote --symref origin HEAD` returns no `ref:` line.

**How it is detected:** `hooks/lib/bootstrap-state.js` exports `isRemoteInPreBootstrap(repoRoot)`. The probe runs `git ls-remote --symref origin HEAD` with `GIT_TERMINAL_PROMPT=0` / `GIT_ASKPASS=/bin/true` and a 5-second timeout, then classifies the result:
- `empty-repo` — exit 0 with empty stdout → bootstrap mode activates.
- `ok` — symref present → normal flow.
- `network` / `auth` / `not-found` / `timeout` / `spawn-error` / `unknown` → bootstrap mode does NOT activate; the error surfaces in the normal push/PR step.

**What happens automatically:**
- `/commit-push` runs the probe before pushing. On `empty-repo` it returns `status: bootstrap_pending` and completes `push_branch` with no push and no PR; the next steps carry the session on.
- `/get-release-approval` runs next and is the only place the `<<WORKFLOW_USER_VERIFIED: ...>>` sentinel is issued — the one user confirmation, exactly as on a normal delivery.
- `/merge-to-main` finds no PR (`bin/workflow/pr-state` prints `PR_STATE=NONE`), re-runs the probe (the remote may have been bootstrapped externally in between), and on `empty-repo` routes to Step MM-3b, which calls `skills/merge-to-main/scripts/bootstrap-complete.sh <worktree> <branch> <owner/repo> <session-id>`. The fourth argument lets the script check that `user_verification` is complete (exit 4 otherwise). The script:
  1. Re-probes once more (refuses to push if the remote is no longer empty).
  2. `git push -u origin <branch>:main`.
  3. `gh repo edit --default-branch main` (warn-only).
  4. Prints JSON with the bootstrap commit SHA, `default_branch_set` flag, and pushed ref.
- `/worktree-end` Step WE-4 sees `PR_STATE=NONE`, sets `BOOTSTRAP_MODE=1` with the commit SHA from `git rev-parse HEAD`, and carries on with inventory and cleanup. It never pushes or creates a PR.
- `capture-env.sh` (Step WE-8) takes the `BOOTSTRAP_MODE=1` shortcut: it skips the `gh pr view` / `mergeCommit` retry and synthesizes `PR_STATE="BOOTSTRAP"`, `MERGE_SHA=<bootstrap commit SHA>`, empty `PR_NUMBER`/`PR_URL`.
- The history/changelog append (`compose-doc-append-entry`) reads `BOOTSTRAP_MODE` from the env JSON and dispatches `--bootstrap --merge-commit <sha>` instead of `--pr <N>`. The resulting `docs/history.md` and `CHANGELOG.md` entries use `bootstrap initial commit, <sha-short>` instead of `(PR #N)`.

**What the user sees:**
- In `/commit-push`: "Remote has no default branch yet (new repo) — `/merge-to-main` pushes the first commit as `main`."
- At `/get-release-approval`: the single USER_VERIFIED dialog. `/merge-to-main` and `/worktree-end` then run without further prompts. The Final Report shows `BOOTSTRAP` as the PR state and lists the bootstrap commit SHA in place of a PR number.

**Troubleshooting:**
- **Probe misfires due to network/auth issues:** the probe classifies these as `network` / `auth` / `not-found` and lets the normal push path surface the error. The bootstrap routing only activates on `empty-repo`. If you genuinely have an empty remote but the probe keeps returning `auth`, fix credentials first.
- **`gh repo edit --default-branch main` fails:** treated as warn-only — the push still completes. Manual recovery: `gh repo edit --default-branch main` (or set it via the GitHub web UI under Settings → General → Default branch).
- **Bootstrap push fails (exit 1 or 3 from `bootstrap-complete.sh`):** `merge_to_main` stays incomplete and no cleanup runs; investigate the push error (auth, branch protection, etc.), fix, and re-run `/merge-to-main`. Exit 2 means the remote is no longer empty — re-run `/commit-push`. Exit 4 means approval is missing — run `/get-release-approval`.

## Migration Code Block Format

See `rules/coding.md` (Migration Code Blocks section) for the required format of temporary migration code blocks, including the `added YYYY-MM-DD` date field and `deletion-condition:` field that must accompany each block.

## Troubleshooting

**Bash write blocked on main worktree:**
```
ENFORCE_WORKTREE: write blocked. Reason: main worktree (branch 'main').
```
→ Run `/worktree-start` and continue from the worktree.

**Stale worktree entry after manual deletion:**
```
git worktree prune
git worktree list     # verify
```

**Hook blocks a read-only command incorrectly:**
The Bash classifier uses pattern matching and has false positives (e.g. `echo "x > y"`).
Use `ENFORCE_WORKTREE=off` temporarily, or restructure the command to avoid the matched pattern.

**Worktree sessions missing from the VS Code extension's session list:**
The extension hides sessions started from a linked worktree. See
[vscode-worktree-repair.md](vscode-worktree-repair.md).

**`gh pr create` fails — PR already exists:**
`/commit-push` is idempotent: it calls `gh pr view` first and reuses an open PR.
If the PR was closed manually, re-open it on GitHub before running `/merge-to-main`.

**`git worktree remove` fails with dirty working tree:**
Do not use `--force`. Review uncommitted changes first:
```
git -C <path> status
git -C <path> stash   # if changes should be preserved
git worktree remove <path>
```
