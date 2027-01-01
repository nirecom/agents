# History (agents)

## Archived
- [2026](1798162692-1066195-pr3348-history-staging/2026.md) — 94 entries

### FEATURE: PR #3307 — feature/1940-tl3-tl5-rules-test-md (2026-12-20, 4dfbf869426216cbbf4078459e21d7bc724884df, #3307)

Background: docs(#1940): define test layers TL3-TL5 by the environment a check re...

Changes: #1940: TL3, TL4 and TL5 were not defined in rules/test.md, so tests that TL3 could not handle easily were pushed up to TL4; the layers are now split only by the environment the check requires (rules/test.md, rules/test/claude-e2e.md, e2e-testing.md, test-design.md, test-reviewer.md). <!-- compose-doc-append-sentinel: branch=feature/1940-tl3-tl5-rules-test-md pr=#3307 -->

### FEATURE: PR #3308 — feature/2020-llm (2026-12-20, b7306e0e15f97d474eb35cabfce6cacb9a1608d7, #3308)

Background: feat(#2020): require adoption conditions for items an LLM adds

Changes: #2020 (reopen): review concerns, test demands and work items that an LLM adds now have to meet adoption conditions (stated once in `skills/_shared/review-criteria.md` `## Reporting minimum`), applied to issue filing, work start, plan/test/code review and mid-workflow findings; Codex and the CC fallback reviewers receive the same text. Background: reviewer-added items kept growing changes and test volume with no stated bar for adoption. QCD-KPI set v2 adds C3, an observation-only test-to-code line ratio per merged PR. <!-- compose-doc-append-sentinel: branch=feature/2020-llm pr=#3308 -->

### FEATURE: PR #3304 — feature/3056-pm-hook-3056-p3 (2026-12-20, 69e6c228fc5174c8b6548c315574937911176264, #3304)

Background: feat(#3056): add PM levels PML1/PML2, /pm-promote, and stop resolving...

Changes: #3056 p3: every route that makes a session a PM or changes its level (`/pm-init`, `/resume-session --from`, `/pm-promote`, a PM losing PML2, `/clear`, once-after-compaction) now delivers the PM duties from a hook. After #3264 fixed `/pm-promote` only, `/pm-init` and `/resume-session --from` had left the duties to a CLI the model had to run, and `/clear` did not hand the PM over at all. Added a shared delivery component with a continuation queue for output past the 8192-byte budget, a PM-sid hand-over component (WIP holders, pending destinations, duties once per generation), and a route registry with a per-route write-site test. A PM session resumed other than by the typed `/resume-session --from` (`--list`, Bash, Skill tool) did not carry the PM over, with no sign to the user; it now tells the user to type the command. <!-- compose-doc-append-sentinel: branch=feature/3056-pm-hook-3056-p3 pr=#3304 -->

### FEATURE: PR #3303 — feature/3193-review-tests-stale-reset-gate (2026-12-20, f7243cb37a7e9042ee3e9d3b7c978cab92565f29, #3303)

Background: fix(#3193): keep review_tests fresh across a main merge and close sta...

Changes: #3193: merging main no longer makes an approved review_tests stale — content arriving from origin's default branch is left out of the review-scope fingerprint (manifest v3 records the head it was taken on), deleting a test now makes review_tests stale, a merge-in notice says run_tests needs a re-run, and the five reset-gate fault cases removed in PR #3187 are tested again <!-- compose-doc-append-sentinel: branch=feature/3193-review-tests-stale-reset-gate pr=#3303 -->

### FEATURE: PR #3311 — feature/3283-pm-session-title-hook-user (2026-12-21, 984a80c8d84a16c7e729b29c724f7cff65a24978, #3311)

Background: fix(#3283): keep a PM session's /rename name and skip renaming when t...

Changes: #3283 BUGFIX: the issue-title hook rewrote a PM session title on every prompt, so a name set by `/rename` did not stay, and a prompt that could not resolve the home repo switched the refs to the full `owner/repo#N` form. The custom-title guard existed only on the none-kind and resume paths. The hook now judges a PM or retired session by a per-session record (`<sid>.control/issue-title-own.json`), keeps a user's name while the PM is in office, turns it into the retired form once at retirement, and leaves the name untouched while the home repo cannot be read. <!-- compose-doc-append-sentinel: branch=feature/3283-pm-session-title-hook-user pr=#3311 -->

### FEATURE: PR #3315 — feature/2935-url-sentinel-dialog-plan-release (2026-12-21, 746762c15c152e44774364ff0ddf9d097e5144be, #3315)

Background: fix(#2935): always reach the approval sentinel after an artifact URL is shown

Changes: #2935: After a plan or PR URL is shown, the Stop hook now continues the session to the approval sentinel without the user having to ask. The presentation record, receipt and recovery mechanism was removed; the hooks compare the version of the presented artifact instead. The pull request path of the new code is still to be confirmed live at the next release approval. <!-- compose-doc-append-sentinel: branch=feature/2935-url-sentinel-dialog-plan-release pr=#3315 -->

### FEATURE: PR #3316 — feature/3113-3073-pin-main-test-pin (2026-12-21, eb389ca13cb3d18bd03924aeca2f723da024edcb, #3316)

Background: fix(#3113): repair the main tests pinned in #3073 and remove their pins

Changes: #3113: The main tests pinned as XFAIL in #3073 now pass and their pins are removed (22 case pins in 7 files and the file pin of `main-workflow-state-machine.sh`). Duplicated workflow state JSON in the test helpers was replaced by the shared fixture `tests/lib/session-state-fixture.{js,sh}`. One source defect was fixed on the way: `hooks/workflow-gate/commit-scope.js` approved a `git -C <MSYS path>` commit with an unstaged tracked change because the staged check received an MSYS path; the repo dir now goes through `toWindowsPath`. The file pin of `TL3-complexity-stage-routing-live-judge.sh` stays; its remaining test-side causes moved to #2619.;#2982: The TL3 AskUserQuestion live test keeps stdin open until a `control_request` arrives, so the Jev answer path runs live; TL3 tests decide that an edit was attempted from the recorded tool_use (`tests/lib/tl3-tool-attempts.js`), not from the model's reply.;#2423: The TL3 bash-guard envelope test reads `systemMessage` from the informational stream record and `additionalContext` from the transcript delivery record (`tl3-turn-transcript.js --hook-context`). <!-- compose-doc-append-sentinel: branch=feature/3113-3073-pin-main-test-pin pr=#3316 -->

### FEATURE: PR #3319 — feature/2442-test-fixture-sweep-worktrees-base (2026-12-21, e75202cc6e8a35f4c30c495647bb1c16c51afe56, #3319)

Background: fix(#2442, #2450): isolate the sweep-worktrees base and guard split test fragments

Changes: #2442: tests/bin/feature-sweep-worktrees now isolates WORKTREE_BASE_DIR, so the sweep tests no longer resolve the caller's real worktree base;#2450: split test fragments refuse standalone runs and guard empty `git -C` targets (they could add, commit and create refs in the caller's real repo); the isolation gate gained fixture git axes with a baseline for existing violations <!-- compose-doc-append-sentinel: branch=feature/2442-test-fixture-sweep-worktrees-base pr=#3319 -->

### FEATURE: PR #3327 — feature/2450-2450-reopen-fixture-git-guard (2026-12-21, 401790b659d53d55cd90326ea9561cfa03e26c89, #3327)

Background: fix(#2450): guard the fixture git calls that left the baseline check failing on main

Changes: #2450 (reopened): restored the fixture-git guard check that had been failing on main since e75202cc (merge skew with #3316). Guarded the unguarded `git -C` writes and `git init` calls in the review-tests-gate section G test, shrank `tests/fixture-git-baseline.tsv`, and added the seventh pre-commit gate (`check-md-contracts`) to the fail-closed fixture of the isolation-guard test, which had been failing before this change because that gate was not stubbed. <!-- compose-doc-append-sentinel: branch=feature/2450-2450-reopen-fixture-git-guard pr=#3327 -->

### FEATURE: PR #3323 — feature/3313-review-tests-high-gap-session (2026-12-21, 13020c037af8457bd51bd72e25884a262d4e03e5, #3323)

Background: fix(#3313): carry accepted review_tests HIGH gaps into the next revie...

Changes: #3313: review_tests now carries HIGH gaps the user accepted into the next review of the same session, so the same row no longer has to be accepted again. <!-- compose-doc-append-sentinel: branch=feature/3313-review-tests-high-gap-session pr=#3323 -->

### FEATURE: PR #3332 — feature/2831-issue-issue-create (2026-12-22, e34e59cef0cd0ed87e800b0413718f5fbce1dc2f, #3332)

Background: feat(#2831): file issues from the Bash tool only through /issue-create

Changes: #2831: task issues can now be filed from the Bash tool only through `/issue-create`. `issue-create-dispatch.sh` requires the reviewed final artifact, which files at most once and only into the repository it was reviewed for; this replaces the `ISSUE_CREATE_SKILL=1` marker. `/issue-create` resolves the target repository once, so filing into another repository also goes through the skill.;#2295: added the `enforce-issue-create` PreToolUse hook, which blocks `gh issue create`, `glab issue create` and `gh api` issue creation from any worktree and for any target repository. `type:incident` issues keep the direct path and `WORKFLOW_OFF` lifts the block. Raw `gh` calls inside a script body are not detected. <!-- compose-doc-append-sentinel: branch=feature/2831-issue-issue-create pr=#3332 -->

### FEATURE: PR #3335 — feature/2455-find-tests-for-source-sh (2026-12-22, dfa7aa5473bacea95e8e7ecd845abd8df5476c55, #3335)

Background: fix(#2455): make find-tests-for-source --with-time fast on Windows

Changes: #2455: `find-tests-for-source.sh --with-time` was extremely slow on Windows after the test corpus grew (535 s reported for 17 test files, close to the 570 s review-tests gate limit). Causes: `trd_time_tier` searched a large row string with a `case` glob plus prefix removal, and `run_all_dur_key_into` / `run_all_dur_append` forked `$(printf)` per path. Replaced them with a bash regex match and `$'\t'` / `$'\r'` literals. A `--with-language --with-time` call on the 17 test files of the original report now takes 37 s on Windows (single run), down from 535 s. Added performance regression cases and a subshell-counting test helper. <!-- compose-doc-append-sentinel: branch=feature/2455-find-tests-for-source-sh pr=#3335 -->

### FEATURE: PR #3330 — feature/3328-qcd-kpi-warn (2026-12-23, bff78f1a2a9b96f58eb983fadee80a27e610ac3d, #3330)

Background: feat(#3328): revise QCD-KPI thresholds and ids, add daily series, tre...

Changes: FEATURE #3328 — Reviewed QCD-KPI: broken lines were shown but nothing said what to do, some values were not measured, and no rise, fall or long-term trend was visible. Renamed SOFT to WARN and the ids to `<category>-<abbreviation>` (set v3), defined the action for WARN and for the file size limit, promoted a WARN broken for more than 7 days to HARD, added a daily series with backfill, XmR spike detection, a trend view and a PML2 daily report. The Jev parts (Changes 4) are not implemented; the issue is reopened if the measured results prove insufficient. <!-- compose-doc-append-sentinel: branch=feature/3328-qcd-kpi-warn pr=#3330 -->

### FEATURE: PR #3338 — feature/3229-3229-2-pr-pr-1 (2026-12-23, e760126e68418c716e484ca50f7f623981e49868, #3338)

Background: fix(#3229): require a passing reproduction run before release (PR 2/n)

Changes: #3229 (second PR): a bug-fix reproduction run could be recorded and the release approved even when the run failed, the approval never showed how it ended, and on GitLab a user-approved waiver could not be used. The release now requires an exit-0 run of the current code or a disclosed waiver, shows the result beside the approval dialog and on the web-merge path, and reads and edits the MR body on GitLab. The `confirm-fixed` part (untracked files and other checkouts) is left for a later PR, after #2929 is merged. <!-- compose-doc-append-sentinel: branch=feature/3229-3229-2-pr-pr-1 pr=#3338 -->

### FEATURE: PR #3336 — feature/3093-run-tests-baseline-exceeds-budget (2026-12-24, d84535f8a64bc78e64adda3fd973761d5ef419f5, #3336)

Background: feat(#3093): judge exceeds-budget from recent measurements and accept block rows by diff scope

Changes: #3093: run-tests-baseline now judges `exceeds-budget` from the recent window of completed measurements and blocks only rows the change reaches; `BASELINE_UNOBSERVED_ACCEPTED` is removed, block rows are accepted through `RUN_TESTS_UNRUNNABLE_ACCEPTED`, and the accept is bound to diff scope and digest instead of HEAD.;#3191: a file-level verdict with no case records is no longer auto-accepted when the change reaches the test (or the diff scope cannot be decided). <!-- compose-doc-append-sentinel: branch=feature/3093-run-tests-baseline-exceeds-budget pr=#3336 -->

### FEATURE: PR #3339 — feature/2935-turn-url-dialog (2026-12-24, d9d2a2ca567b9deb2f6a68cb48408e4333fa38e7, #3339)

Background: fix(#2935): open the approval dialog right after the URL, and again after a rejection

Changes: #2935: the approval dialog now follows the artifact URL directly, to cut the user's strokes per approval. Release side: `bin/pr-link` is the only place that shows the PR URL, and shows it only after the PM review and the TR5 audit settle (judgment shared with the `USER_VERIFIED` check in `hooks/workflow-gate/release-readiness.js`), so no audit runs between the URL and the dialog; `hooks/pr-created-link.js` and the PR-URL-in-text detection are removed. After a rejection with a comment, the Stop hook reopens the dialog in the same turn once the model has answered; the only backward move is `dialog-reached` to `sentinel-asked`/`present-asked`, allowed only when the transcript shows the user rejected the echo. The reason of the `USER_VERIFIED` sentinel now carries the full PR URL instead of the PR number. <!-- compose-doc-append-sentinel: branch=feature/2935-turn-url-dialog pr=#3339 -->

### FEATURE: PR #3340 — feature/2826-worktree-copy-enobufs-partial (2026-12-24, 72b93cf9155e1f4b2dd34181c8177e7cc8d7dc46, #3340)

Background: fix(#2826, #2567): avoid ENOBUFS and false partial in worktree-copy

Changes: #2826: worktree-copy failed with ENOBUFS when the ignored-file list exceeded Node's 1 MiB default, so no gitignored file (including `.env`) reached the new worktree. The listing now excludes the recursion roots, uses a 32 MiB buffer, and the worker receives a bounded (64 KiB) report with exact totals.;#2567: the worker reported `partial` for every intentional recursion-guard denial. Recursion roots are now counted in `recursionBlocked` and no longer make the copy `partial`; `.worktree-copyignore` denials and errors still do. <!-- compose-doc-append-sentinel: branch=feature/2826-worktree-copy-enobufs-partial pr=#3340 -->

### FEATURE: PR #3341 — feature/3090-glossary-check-missing-gate-test (2026-12-24, e2691cf3d2bd573e75cb14191d6a63ab4c93378a, #3341)

Background: test(#3090): give glossary-check-missing gate fixtures real evidence

Changes: #3090: Tests that completed a gated workflow step without recording evidence stopped at the glossary-check-missing gate and were listed as expected failures. Their fixtures now supply the evidence the gate asks for, through shared helpers under tests/lib/; the gate itself is unchanged. 19 of the 31 target files now pass in full, their ledger rows are removed, and the number of test files carrying expected failures drops from 326 to 307. The remaining failures have other causes and are listed in the pull request. <!-- compose-doc-append-sentinel: branch=feature/3090-glossary-check-missing-gate-test pr=#3341 -->

### FEATURE: PR #3345 — feature/2508-codes-stub-session-project-directory (2026-12-25, d33889de7322602db45ed7c70b2fcc44b9d8af54, #3345)

Background: fix(#2508): skip temp-derived project directories in the stub session...

Changes: #2508: the stub session prune no longer scans project directories derived from the OS temp directory, in the full scan and the incremental run alike; the `--launch-folder` directory is the exception. Sessions started by tests had piled up there and dominated the full scan, so a launch that hit it stayed slow. On one Windows machine a warm full-scan dry run went from 23,250 session files (6-10 s) to 316 (about 0.3 s). The full scan still finishes before VS Code starts, so that no empty stub session can be opened meanwhile. <!-- compose-doc-append-sentinel: branch=feature/2508-codes-stub-session-project-directory pr=#3345 -->

### FEATURE: PR #3348 — feature/2488-audit-pass-flaky-file (2026-12-25, f2fa97420ba5a6e824dbe8834f872ed5318136b3, #3348)

Background: fix(#2488): remove dead test debt ledger rows in the nightly audit

Changes: #2488: The nightly test debt audit now removes dead ledger rows. A `flaky` row on main is removed after its path passes in the first run on 7 consecutive nights (host-local `flaky-streak.tsv`); 7 was chosen from 7 audited nights, the longest run the measurement supports. Rows naming a missing file are removed against the base rev each publish attempt writes on. The ledger test now allows nested paths for `long` rows only and matches case names declared in split or sourced files; 3 stale rows were deleted. The cause of the 22 files that fail only in the batch first run is tracked separately in #3346. <!-- compose-doc-append-sentinel: branch=feature/2488-audit-pass-flaky-file pr=#3348 -->

### FEATURE: PR #3351 — feature/2929-codex-review-loop-2-delta (2026-12-26, 8a5aa97148e8eccf85e7a5f0af766fbe84d83d1f, #3351)
Background: feat(#2929): review only the delta from the second codex round on
Changes: #2929: second and later codex review rounds became delta reviews. The reviewed version is recorded per review format as a baseline, only the diff from it is sent next time, and paths no review has covered are kept as Dropped. The codex reviewer now reads files only through the repository's own MCP server (read, literal search, and CodeGraph when `CODEGRAPH=on`), always runs on the newest Sol model at effort high, and its review is void when a needed read failed. A full test review lists paths instead of embedding contents. `CODEX_MCP_FS` was removed. <!-- compose-doc-append-sentinel: branch=feature/2929-codex-review-loop-2-delta pr=#3351 -->

### FEATURE: PR #3356 — feature/2286-issue-close-stage-phase-1 (2026-12-26, e5d30f2149a49e6c237b57d5c5a261efb9dd7e41, #3356)
Background: fix(#2286): keep the step F API response off the stage chain's stdout
Changes: #2286: `issue-close-stage` reported `status: error` (no STATUS line) after a successful Phase 1, because the step F `gh api` PATCH response has no trailing newline and was glued onto the `STATUS=` line. Step F now discards that response; a regression test replays the real chain output and exit status into the worker.;#1589: the `gh api` response in step F of `run-stage-chain.sh` no longer reaches stdout; the path-a stdout test now runs the real `ensure-board-card.sh` and checks that `BOARD_CARD=` goes to stderr. <!-- compose-doc-append-sentinel: branch=feature/2286-issue-close-stage-phase-1 pr=#3356 -->

### FEATURE: PR #3359 — feature/3346-audit-batch-test-run-all (2026-12-26, 673ab713be2b50becaae065c4c87010cf24b9e9e, #3359)
Background: fix(#3346): keep the audit's duration ledger out of the tests run-all...
Changes: #3346: 22 test files failed in the batch first run of the nightly test debt audit and passed when re-run alone. The audit passes `RUN_ALL_DUR_DIR` to `tests/run-all.sh`, and the variable was inherited by the child tests, where it takes precedence over their own `RUN_ALL_CACHE_DIR`; the tests therefore read and wrote the audit's own duration ledger. The re-run does not set the variable. `tests/run-all.sh` now drops the export attribute and still reads the value itself. In the batch configuration all 22 files pass; `RUN_ALL_TIMEOUT_SECONDS` caused no failure, so it is still inherited. A regression test checks the environment a child test sees. <!-- compose-doc-append-sentinel: branch=feature/3346-audit-batch-test-run-all pr=#3359 -->

### FEATURE: PR #3362 — feature/3353-detect-restart-sh-installer-rerun (2026-12-26, 538fc5287e3e668f6e724245121b7a2a072e3ef7, #3362)
Background: fix(#3353): judge installer_rerun by how a file is deployed
Changes: #3353: the post-merge `installer_rerun` verdict judged files by whether they sit under `install/`, so it asked for reruns for runtime data and docs, and missed adds, deletes and renames of deployed sources elsewhere. It is now judged from `install/deployed-sources.txt`, which declares how each file is deployed (agents and dotfiles each carry their own); anything that cannot be judged asks for a rerun.;#3353: the commit-push worker gave its commit gate no top-level `cwd`, so a commit in a sibling repository was judged against the session-start repository and blocked. The payload now carries the worktree there. <!-- compose-doc-append-sentinel: branch=feature/3353-detect-restart-sh-installer-rerun pr=#3362 -->

### FEATURE: PR #3354 — feature/2708-sweep-issues-issue-issue (2026-12-26, cfc0063710d2f151e02409e00820576dc1de2801, #3354)
Background: feat(#2708): read issues in context when sweeping, and act only after approval
Changes: #2708: `/sweep-issues` judged open issues by mechanical signals only, so issues that were finished, had lost their premise, or duplicated another one stayed open. The `sweep-issues-auditor` subagent now reads the 60 issues that have gone longest without a check against the current code, and each candidate is stored in its own file. Every close or body edit, closing a finished meta parent included, waits for approval per category and needs evidence that a script checks when the candidate is stored and again just before the write. `<user>` blocks are never changed. A new hook, `block-sweep-issues-auditor-write`, keeps the auditor from writing anything but its result file, and the read-only check it shares with `bash-guard` no longer accepts an unquoted `<` or `>` inside an argument. Scheduled runs are tracked in #3344, and separating approval from the runner in #3343. <!-- compose-doc-append-sentinel: branch=feature/2708-sweep-issues-issue-issue pr=#3354 -->

### FEATURE: PR #3364 — feature/2763-glossary-term (2026-12-26, f82f237801105eb490c71097c2b2b04683f180cc, #3364)
Background: feat(#2763): rename colliding glossary terms, stop reading identifiers
Changes: #2763: Renamed the glossary terms `detail`, `intent`, `outline`, `meta` and `sentinel` to `detail plan`, `intent plan`, `outline plan`, `meta issue` and `workflow sentinel`, with the old words kept as short forms, because the one-word terms collided with everyday words. The glossary drift check no longer reads identifiers (camelCase names, kebab-case names, and single lower-case words in key, quoted, option or container-word positions) as term variants. <!-- compose-doc-append-sentinel: branch=feature/2763-glossary-term pr=#3364 -->

### FEATURE: PR #3367 — feature/3318-feature-2411-gate-integration-existing (2026-12-27, eb2bab91858f29404df0ea6e3bbfe4f257ddf68b, #3367)
Background: test(#3318): batch the existing-tests check in feature-2411-gate-inte...
Changes: #3318 (BUGFIX): The existing-tests cases of feature-2411-gate-integration put every tracked non-bash test path on one command line, which exceeds the Windows argv limit and stopped run_tests on branches that added a test file. They now live in their own entry, `tests/hooks/feature-2411-gate-integration-existing.sh`, where one Node process judges all files and only one representative per name pattern goes through the registered hook command. To share the decision with the test, the hook's choice of checks moved to `hooks/lib/block-case-markers/select-runs.js`. Test gap: no case ran the existing-tests check against the argv limit until the tracked file list had grown past it. <!-- compose-doc-append-sentinel: branch=feature/3318-feature-2411-gate-integration-existing pr=#3367 -->

### FEATURE: PR #3366 — feature/3118-companion-issue-pm-session-1 (2026-12-28, d57378c314a097fb3a4baaf65380fe227d5eb502, #3366)
Background: feat(#3118): bound the companion search and offer only related issues
Changes: #3118: The companion pre-check of `/clarify-intent` offered issues that only shared a word or a parent with the primary issue, and such candidates pushed better ones out of the five shown. Candidates whose only reasons are a shared identifier or shared title words are now dropped before the list is cut, and the model judges a sibling issue by reading both issues instead of the script matching phrases. Each question offers at most 3 candidates and its own way to decline, because the dialog sends the user back to any screen left unanswered. When several PMs are assigned, the session asks once which PM to contact and keeps the answer (`bin/pm-destination`).;#1682: The companion pre-check asked `gh` one or more times per candidate with no limit of its own; for #3228 it took about 151 seconds and 103 calls, longer than the default Bash tool limit, so the session saw no result. Issues are now read in batches, the `gh` calls and the total time are limited, and a watchdog ends the run and every process it registered; #3228 now takes 8 to 9 seconds and 8 calls. An incomplete search is reported as incomplete, never as "no companion". Design: `docs/architecture/claude-code/companion-extraction.md`. <!-- compose-doc-append-sentinel: branch=feature/3118-companion-issue-pm-session-1 pr=#3366 -->

### FEATURE: PR #3371 — feature/3337-prompt-file-shell-commands-md (2026-12-28, 1f08222f8919f9e978bb69011114f344a6c35fa2, #3371)
Background: feat(#3337): shorten prompt files and review large diffs in file groups
Changes: #3337: Every session and subagent reads the prompt files again and again, and they had grown long. The files under `rules/`, `skills/_shared/` and `agents/`, and the SKILL.md files that #3331 does not move to a CLI, were cut to their shortest form: 734,936 to 532,653 characters. Weighted by how often each file was Read from 12-18 to 12-25, that is about 29% fewer characters read. To keep them short, `rules/prompt.md` gained three criteria (one step or condition per line, at most 200 characters per line, no instruction that a CLI or hook prints at run time), and the plan and code reviewers now receive that file. Agent types measured to receive the unconditional rules at launch (`RULES_INJECTED_AGENT_TYPES`) are no longer told to Read `rules/shell-commands.md` a second time. Tests that matched prompt wording were removed, and `bin/check-md-contracts.sh` now checks the step names, step references and other names that prompts share with code.;#2006: A review of code or tests cut its diff at `CODEX_REVIEW_MAX_DIFF_LINES`, so the files past the limit were never reviewed. `bin/lib/review-groups/` now splits the changed files into groups at file boundaries, runs codex once per group, and merges the answers into one report. The reviewer reads each diff and plan file through two new MCP tools, `read_review_diff` and `read_plan_file`, and a file counts as reviewed only when the read log covers its whole diff. A file that is over the limit by itself, or was not read, is listed as Dropped and keeps the round PARTIAL. The Claude fallback still reviews the whole input without groups. <!-- compose-doc-append-sentinel: branch=feature/3337-prompt-file-shell-commands-md pr=#3371 -->

### FEATURE: PR #3375 — feature/3329-user (2026-12-29, 657711133d76bd334c0ee3dc46d4dc46045bb344, #3375)
Background: fix(#3329): record issue filing approval from what the user typed or chose
Changes: #3329: Issue filing approval was lost when a message from another session or a completion notice arrived after the user answered the dialog, and a written instruction to file did not count. Only input from the user now replaces the approval, and approval is recorded from what the user typed or chose, with written instructions judged by the `filing-instruction` Jev point. The live-session manual check was deferred to after the merge.;#3159: A filing confirmation dialog that lacked `metadata.source=issue-create.confirm-gate` left the G0 confirmation unresolved. A filing dialog asked without the tag is now denied, the dialog payload is produced by a script that already carries it, and the answer to the resubmitted dialog is recorded as approval. <!-- compose-doc-append-sentinel: branch=feature/3329-user pr=#3375 -->

### FEATURE: PR #3376 — feature/3372-clean-install-installer-node-lts (2026-12-29, 0b31f1eeff3dfd201d76edb961f0fc6ab9323ad4, #3376)
Background: feat(#3372): install Node.js LTS and bash 4+ from the installer
Changes: #3372: On a clean machine the installer set up nvm or fnm and then stopped because npm was missing, asking the user to install Node.js by hand; macOS also kept bash 3.2, on which some scripts fail. `install/linux/node.sh` and `install/win/node.ps1` now install Node.js LTS and make it the default, only when npm is missing. `install/linux/bash.sh` installs bash 4 or later (`brew` on macOS, `apt` on Linux) when the bash on PATH is older. Running the tests on macOS exposed two more defects, fixed here: the edit size hook did not recognise a repository or plans path spelled through a symlink (`/var` and `/private/var`), and the test-runner worker did not pass `USER`, without which `claude` on macOS reports "Not logged in". The installer was tested with stubbed nvm, fnm and brew; a real install on a clean machine was not run before the merge. <!-- compose-doc-append-sentinel: branch=feature/3372-clean-install-installer-node-lts pr=#3376 -->

### FEATURE: PR #3378 — feature/3373-claude-fallback-review-file-review (2026-12-29, b935e801b68c4ec743a243be2f02463b8a3bd11a, #3378)
Background: feat(#3373, #2777): review the Claude fallback in file groups and keep the ledger on partial reviews
Changes: #3373: The Claude fallback of review-code-security and review-tests reviews the same file groups as the codex review; CLIs plan, check and merge the groups, and the main conversation launches one reviewer per group (new CLI `bin/settle-fallback-review`).;#2777: A PARTIAL review with an open concern no longer exits APPROVED or deletes the concern ledger; only an exit 0 closes the ledger. <!-- compose-doc-append-sentinel: branch=feature/3373-claude-fallback-review-file-review pr=#3378 -->

### FEATURE: PR #3379 — feature/3325-rebase-fast-forward-main-branch (2026-12-29, d96b8736237fa8fefbae31252ff6dc114d5b4811, #3379)
Background: fix(#3325): do not count changes brought in from main as this branch's changes
Changes: #3325: After a rebase or a fast-forward, the review scope still started from the recorded head, so the changes of main that came in were counted as changes of this branch: they were reviewed again, the commit gate asked for reviews of work already reviewed elsewhere, and `/review-tests` could fail on the input limit (exit 21). `detectIncomingSince` in `hooks/lib/merge-incoming.js` now decides merge-incoming paths for merge, rebase and fast-forward alike, and the test, code and security reviews and the commit gate use it. The commits of this branch are read from the HEAD reflog (`hooks/lib/merge-incoming/own-commits.js`); when the origin of a change cannot be told, nothing is left out. A recorded head that a rebase left outside HEAD's history still serves as the base while its commit can be read; otherwise a full review is asked (`recorded-head-unreadable`). Accepted risk: a partly lost reflog can make a commit of this branch read as coming from main. Design: `docs/architecture/claude-code/review-baseline.md`. <!-- compose-doc-append-sentinel: branch=feature/3325-rebase-fast-forward-main-branch pr=#3379 -->

### FEATURE: PR #3381 — feature/3314-glossary-main-term-redefine-intent (2026-12-30, 50a2546498e19c218e2643bc20c1512088516171, #3381)
Background: feat(#3314, #2607, #2978): exclude main-origin glossary entries from ...
Changes: #3314: Glossary entries that come from main are excluded from inspection, a redefinition is accepted through intent approval, and the WORKFLOW_GLOSSARY_ACCEPTED sentinel is retired with its grant records; a tagged glossary-drift concern closes only when bin/check-glossary-ledger-rescan finds no drift in the current text.;#2607: During a merge, the glossary provenance check no longer judges an operation whose index entry equals the merge source's entry, on any branch.;#2978: The failing T3-5 case is removed together with the sentinel it exercised. <!-- compose-doc-append-sentinel: branch=feature/3314-glossary-main-term-redefine-intent pr=#3381 -->

### FEATURE: PR #3386 — feature/3326-title-hook-pm-rename-pm (2026-12-30, 55918a3966db59d1a2460800ebb5a2f502d59ec1, #3386)
Background: feat(#3326): show PM name and request summary in the session title
Changes: #3326: A session with no issue or PM was titled only `<repo> sid-<8>`, a session taken over with `/resume-session` fell back to the same title because the hook runs before the inherit, `claude --bg --name` lost its name, and a title set through the hook's `sessionTitle` often did not reach the Claude app. In an attended VS Code session the issue-title hook now also asks the LLM to call `renameSession`: with a short summary of the first request for a session with no issue or PM, with the same name otherwise. `/resume-session --from` hands the previous title over with this session's suffix. The hook tells its own and LLM-given titles from the user's by the `isAskedFor` value in the transcript, keeps the user's (a `--name` included), and replaces a summary that looks like a secret. `/pm-rename` already changed the hook's title; its SKILL.md said otherwise and is corrected, with a test. A `mcp_tool` hook that calls `renameSession` directly was rejected: it fails on the first prompt, so the title would arrive one prompt late. <!-- compose-doc-append-sentinel: branch=feature/3326-title-hook-pm-rename-pm pr=#3386 -->

### FEATURE: PR #3384 — feature/2929-plan-plan-test-code-1 (2026-12-30, dc84d79713db0c5ae61e2024a856d1ade89f8754, #3384)
Background: feat(#2929, #3004): judge once whether a changed plan needs downstrea...
Changes: #3004: The reported symptoms (upstream return stopping without `--plans-dir`, and the review not going back to round 1) do not reproduce on current main; PR #3247 had already fixed them. A regression test (`tests/bin/fix-3004-upstream-return-round.js`) is added with no code change. The path that calls the live codex CLI was not verified.;#2929 (partial, the issue stays open): A completed plan could change after tests and code were made from it while the downstream steps stayed complete, so work made from the old plan could reach a commit. When a completed plan is approved again with new content, a `plan-impact-judge` agent now judges once, from the plan diff, whether a downstream plan, a test or the code needs a fix. If so, the workflow returns to the most upstream affected step; if not, the answer is recorded. Nothing is judged while no downstream step is complete, and the commit gate blocks until the change is settled. Launching every downstream reviewer per upstream change was rejected: it adds review rounds and still misses a forgotten code fix, which shows no diff. Accepted: the judgment can miss a needed fix, and sessions started before this change are not judged on their first plan change. Design: `docs/architecture/claude-code/plan-impact-judgment.md`. <!-- compose-doc-append-sentinel: branch=feature/2929-plan-plan-test-code-1 pr=#3384 -->

### FEATURE: PR #3388 — feature/3109-codex (2026-12-30, b91faf97659a890e8287ca33da24d1df261b2888, #3388)
Background: fix(#3109): report why codex failed and pause codex while its usage limit lasts
Changes: BUGFIX (#3109): a failed codex run discarded stderr, so its cause could not be traced, and a spent usage limit was retried by every review. All codex launches now go through `bin/lib/codex-launch.sh`, which classifies the failure, records the usage-limit recovery time, and stops reviews from launching codex until it passes. <!-- compose-doc-append-sentinel: branch=feature/3109-codex pr=#3388 -->

### FEATURE: PR #3390 — feature/3382-final-report-gap-cli-1 (2026-12-30, db7d97777f3dadd52fa75d83fc1a777ae58fb53e, #3390)
Background: feat(#3382): show the Final Report without a nudge and share one verbatim-display mechanism
Changes: #3382: The Final Report often appeared only after the user asked for it; all four routes that lost it are closed. CLI-generated text that must be shown verbatim now goes through one shared mechanism (`hooks/lib/verbatim-display/`, `bin/verbatim-display`, `hooks/stop-verbatim-display-guard.js`), and `stop-final-report-guard` is removed with its tests. Headings and item names stay in English and prose follows CONV_LANG; a missing translation is bounced once, then the original is shown with the count of untranslated items. `hooks/stop-ranked-blockers.js` lets one Stop yield at most one block from the supervisor guard and the display guard. Accepted: the session-close done mark is judged from the tool call, so a command that did not actually run can count as done. The TL3 test against a real Claude session was skipped. <!-- compose-doc-append-sentinel: branch=feature/3382-final-report-gap-cli-1 pr=#3390 -->

### FEATURE: PR #3392 — feature/2488-audit-env-test-process (2026-12-30, 8bf87a27e7f3466c9c953265736065760a0a63c4, #3392)
Background: fix(#2488): keep .env settings out of the test children of the nightly audit
Changes: #2488 (reopen): the nightly test debt audit leaked `.env` / `.env.local` values into its test children and pinned false failures; every test child now starts from the env the audit was launched with (`bin/lib/audit-test-debt/child-env.js`), and the FAIL re-run uses the same env, bash and working directory as the suite. Test gap: no test ran the audit with a marker value in a fixture `.env` and checked the children's env. <!-- compose-doc-append-sentinel: branch=feature/2488-audit-env-test-process pr=#3392 -->

### FEATURE: PR #3393 — feature/3380-session-cli-session-workflow (2026-12-31, 10f0ef881c413cdbee1b4f3c04a6a671e988ed36, #3393)
Background: feat(#3380): start workflow and PM sessions from the CLI with wf-spawn and pm-spawn
Changes: #3380: A workflow or PM session could only be started by hand, and a session started with `claude --bg` lost its environment, model and role. `wf-spawn` / `pm-spawn` (terminal) and `/wf-spawn` / `/pm-spawn` (skills) now start one in the background, while `/wf-init` and `/pm-init` keep setting the role of the current session. Model and effort come only from `.env`; folder trust, `MAX_SESSIONS_PER_HOST` and duplicate issues or PM names are checked before each start, and a hook blocks the model from running `claude --bg` directly. The installer records `node` and `AGENTS_MAIN_ROOT` in the user environment, `hooks/session-start.js` is split so guidance arrives even when the slow part is cut off, and the old control-file location is removed. Accepted: a spawned session cannot take over an old one with `--from` (#3334 adds the entry), and the environment of a session opened from the desktop, macOS and a real local LLM gateway were not verified. Design: `docs/architecture/claude-code/session-spawn.md`. <!-- compose-doc-append-sentinel: branch=feature/3380-session-cli-session-workflow pr=#3393 -->

### FEATURE: PR #3397 — feature/2960-migrate-repo-gitlab-host-subgroup (2026-12-31, 2a83ff06532aad471c20959dd6dd9d8eb30f2265, #3397)
Background: fix(#2960): offer flat in /migrate-tests and rank layouts by fit
Changes: #2960: `/migrate-tests` chose its candidates only from whether `tests/` had a subdirectory, so a repo with most tests directly under `tests/` was offered `by-type` / `by-target` only, and its direct tests ended up unplaceable (42 of 48 in the reported repo). `skills/migrate-tests/scripts/detect.js` now also offers `flat` when direct tests exist, puts the candidate with the fewest unplaceable tests first (`by-*` wins a tie), and reports them per candidate in `uncoveredByCandidate`. A `tests/<name>/` beside a launchable `tests/<name>.<ext>` holds suite parts and goes to `supportDirs`, not `categories`; classifying it as `suite-subfile` was rejected because a `flat` repo would then demand test headers on the parts. The GitLab host and subgroup part of the issue shipped earlier in PR #2990. Repos that already recorded a tests section are not offered a new one. Not tested: whether the model shows the per-candidate lists before asking.;`tests/bin/TL3-codex-reviewer-mcp-fs.sh`: the case `a-200-kb-file-arrives-whole` depended on which tool codex picked and on what it quoted, so the same code failed 4 of 6 runs and blocked run_tests. It now checks delivery with a fake model API, and its failure lines no longer carry random values. Accepted: whether a real model follows the `@exec` line is not checked, and the case still fails when the real-codex cases before it hit a Codex usage limit. <!-- compose-doc-append-sentinel: branch=feature/2960-migrate-repo-gitlab-host-subgroup pr=#3397 -->

### FEATURE: PR #3400 — feature/3396-title-hook-vs-code-session (2026-12-31, e27ede37ea18d55e49917efd64e20f9d131cccce, #3400)
Background: feat(#3396): name sessions from the first request outside VS Code
Changes: #3396: The title hook gave a summary title only to attended VS Code sessions, because the rename means was hardwired to one tool. A table of means per `CLAUDE_CODE_ENTRYPOINT` now covers VS Code, Claude Desktop and the terminal; names that must wait for the hook go through `bin/record-session-title`, and the start name of `wf-spawn` / `pm-spawn` is no longer taken for the user's. <!-- compose-doc-append-sentinel: branch=feature/3396-title-hook-vs-code-session pr=#3400 -->

### FEATURE: PR #3395 — feature/2944-pm-session-dashboard-meta-issue (2026-12-31, 13341a528e870d96e2611a29b5fe378e46de7690, #3395)
Background: feat(#2944, #3290): PM dashboard, session watch and migration target ...
Changes: #2944: A PM session can now follow its workflow sessions. `bin/pm-watch` wakes it when a session stalls or a wait is over, `bin/pm-dashboard` shows the issue sequence with live status, and `pm-notify delivery` / `next-tasks` tell which PR delivered an issue and what is left. A merge notification names its PR and is judged by that PR's state, because judging by the issue's state lost the notification of every PR that left its issue open.;#3290: Leftover work can no longer be migrated into a meta issue, where nobody picks it up: `/issue-close-migrated` and `/sweep-issues` share one check that refuses it before any write and lists the open sub-issues. `bin/github-issues/recurrence.sh` reports a defect that was hit again on its existing issue, once per session. <!-- compose-doc-append-sentinel: branch=feature/2944-pm-session-dashboard-meta-issue pr=#3395 -->

### FEATURE: PR #3401 — feature/3383-nightly-jobs-cron-jobs-repo (2027-01-01, 44e22db87481c9c4cdaa88bc2e246f693e9d8ce8, #3401)
Background: feat(#3383): run cron jobs only on the repo primary host
Changes: #3383: Run the nightly jobs, renamed to cron jobs, on one PC per repo. The `repo primary host` is recorded in a git ref on origin, `CRON_JOBS_SCHEDULE` sets the times, `RUN_QCD_KPI` and `RUN_AUDIT_TEST_DEBT` switch each job, D-OIS is measured at every scheduled time and shown to every PM and in `/issue-create`, and `uninstall.ps1` / `uninstall.sh` remove the timer. <!-- compose-doc-append-sentinel: branch=feature/3383-nightly-jobs-cron-jobs-repo pr=#3401 -->

### FEATURE: PR #3405 — docs/2216-docs-review-tests-mark-step (2027-01-01, 218f5c918947a9ee8dcfca5f53d404ca5585926b, #3405)
Background: docs(#2216): align step-owner table with accepted completion paths
Changes: #2216: Corrected the "Steps and owners" table in `docs/architecture/claude-code/workflow.md` where it listed completion paths the implementation refuses or never uses (`review_tests`, `docs`, `run_tests`, `review_docs`, and the paragraph after the table). Why: a reader following the old rows would emit a `MARK_STEP` marker that is rejected. <!-- compose-doc-append-sentinel: branch=docs/2216-docs-review-tests-mark-step pr=#3405 -->
