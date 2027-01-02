## Archived
- [2026](docs/changelog/2026.md) — 223 entries

### FEATURE: PR #2815 (2026-10-27)
Background: fix(#2808): update codex through npm directly after claude and codex exit
Changes: Windows install no longer prints an npm cleanup EPERM warning when updating Codex CLI; it waits for running Claude Code and Codex to exit, then updates through npm directly.

### FEATURE: PR #2821 (2026-10-28)
Background: fix(#2811,#2813): continue confirm-plan presentation under stop_hook_active once per receipt, and point feature-2013 B20 at the current skill dispatch
Changes: The plan approval dialog now follows a plan presentation even when that turn came after a Stop hook block, or when the transcript flush lagged but completed before the turn settled (#2811); a flush that lags past that point is tracked in #2822.

### FEATURE: PR #2823 (2026-10-28)
Background: feat(#2327): scope review-tests re-reviews after implementation changes to the delta
Changes: review-tests re-reviews after an implementation change now read only the changed and covering tests, falling back to a full review when coverage cannot be determined (#2327)

### FEATURE: PR #2751 (2026-10-29)
Background: feat(#2672, #2725): add four CPR entries and the new rules/architecture-principles.md
Changes: Core principles gained four entries (Release Is the Goal; Quality, Cost, Delivery; Evidence First; Root Cause Analysis), and a new on-demand design-principles rule (exit before gate, shift left) is now read when outlining, detailing and writing code.

### FEATURE: PR #2830 (2026-10-29)
Background: feat(#2768): plan-sync makes one commit per user prompt
Changes: plan-sync now publishes one commit per user prompt instead of one per plan write, so the plan repository keeps the versions you saw, not every intermediate draft. When the remote forbids force pushes, a turn-diff link shows that prompt's changes.

### FEATURE: PR #2756 (2026-10-29)
Background: test(#2723): split the slowest test files into parallel entrypoints
Changes: Slow test files are split into smaller entrypoints that run in parallel, so a full test run spends less time stuck behind a single long file.

### FEATURE: PR #2840 (2026-10-31)
Background: feat(#2507): run the pre-commit checks in one Node.js process
Changes: Commits are faster: the pre-commit hook now runs all of its checks in a single Node.js process instead of spawning bash, grep and git per staged file. Node.js is now required to commit; without it the hook stops the commit and says why.;The pre-commit secret scan now stops the commit on a malformed `--manifest` frame, and detects zero-width and bidi-override characters regardless of the hook's locale.;In blocklist and allowlist patterns, `\w` now includes `_` on every OS (GNU semantics).

### FEATURE: PR #2845 (2026-10-31)
Background: feat(#2814): state the intent > outline > detail priority in codex pl...
Changes: Plan reviews now hold the detail to the approved outline and the outline to the intent. When a reviewer finds that the problem sits in an upstream plan, the review pauses and asks you to choose how to proceed (keep, return upstream, accept, or stop) instead of silently patching the downstream plan.

### FEATURE: PR #2844 (2026-10-31)
Background: feat(#2652,#2446,#2578): merge machine handoff records into the state...
Changes: Session handoff records are now stored in the workflow state file; handoff.md is no longer written (existing files are still read during a migration window).

### FEATURE: PR #2848 (2026-10-31)
Background: feat(#2692): scale test parallelism automatically from external load,...
Changes: Test runs now pick their parallelism automatically: they leave room for other apps by watching external CPU load and free memory, ramp up gradually when several runs start at once, and share lanes fairly between concurrent runs. The lane status display shows why each run got its width.

### FEATURE: PR #2854 (2026-10-31)
Background: fix(#2842,#2636): exclude merge-incoming paths from the review-tests ...
Changes: review-tests: files that a merge brings in are excluded from the header map, so a review during a merge no longer times out, and exit 8 now says how to recover.

### FEATURE: PR #2857 (2026-10-31)
Background: fix(#2456): install CodeGraph @latest again instead of the 1.6.0 pin
Changes: CodeGraph installs track the latest release again (`@latest`) instead of the temporary 1.6.0 pin; 1.6.2 carries the upstream fix for the Windows console flicker.

### FEATURE: PR #2861 (2026-10-31)
Background: feat(#2770,#2796): scan only changed lines, carry glossary grants over unrelated edits, read the glossary from the branch worktree
Changes: Glossary check asks for confirmation less often: it scans only changed lines of staged files, keeps an accepted grant across unrelated edits, and reads the glossary from the branch's own worktree (#2770, #2796).

### FEATURE: PR #2864 (2026-11-01)
Background: feat(#2862): upgrade an already-installed RTK in the installers when RTK=on
Changes: With `RTK=on`, the installer now upgrades an already-installed RTK instead of leaving it as is. If the upgrade fails, the installed version is kept and setup continues.

### FEATURE: PR #2866 (2026-11-01)
Background: fix(#2828): grant WORKFLOW_GLOSSARY_ACCEPTED in resumed sessions and ...
Changes: Fixed: `WORKFLOW_GLOSSARY_ACCEPTED` is no longer rejected as "nothing pending" in a resumed session, and one sentinel now covers findings of every stage that has one; when it grants nothing it says why.

### FEATURE: PR #2867 (2026-11-01)
Background: feat(#299,#1127): title workflow-init sessions with the issue title v...
Changes: Sessions started with `/workflow-init #N` are now titled `#N <issue title>` in the VS Code session list and the Claude app, fetched from GitHub or GitLab. The old title markers (⏳, PR #M, ✓) and `bin/cc-session-title` are removed.

### FEATURE: PR #2869 (2026-11-01)
Background: feat(#2863): require node:test in new JS test entrypoints
Changes: New JavaScript test files must use node:test: the edit-time and commit-time test gates now block a new `tests/<category>/*.js` entrypoint that does not load node:test (`MISSING_TEST_RUNNER`), with a hint pointing to node:test plus `tests/lib/harness.js`. Existing plain-script tests are unaffected.

### FEATURE: PR #2870 (2026-11-01)
Background: feat(#2853,#2448,#2515,#2795): run the supervisor audit before plan a...
Changes: The EM Supervisor audit now reviews each plan (intent / outline / detail) before you approve it, not after, so a fix it asks for no longer forces you to approve the same plan twice.;The audit stops after 2+1 rounds per stage and hands the decision to you, instead of looping.;Closing a session no longer skips a supervisor audit that was re-armed.

### FEATURE: PR #2876 (2026-11-01)
Background: feat(#2865): migrate the remaining non-node:test JS tests to node:tes...
Changes: Every JavaScript test file must now use node:test, not only new ones. The edit-time and commit-time test gates block any `tests/<category>/*.js` entrypoint that does not load node:test (`MISSING_TEST_RUNNER`). All existing plain-script tests in this repository were migrated, so nothing is blocked today.

### FEATURE: PR #2872 (2026-11-01)
Background: feat(#2763): cut glossary drift false positives with an Identifier field (recorded late)
Changes: The glossary drift check reports fewer false positives: an identifier written in code spans or declared in a glossary entry's new Identifier field is no longer flagged, and neither are inflected forms. A second new field for excluding a different word spelled like a term had no effect and was later replaced by `Short forms`.

### FEATURE: PR #2880 (2026-11-02)
Background: feat(#2873): one CONFIRM Allow accepts a WARN or CONTINUE pre-confirm...
Changes: Fixed: once the pre-confirm audit cap is reached, a single CONFIRM approval now accepts a WARN or CONTINUE audit finding instead of requiring a second approval or blocking approval.

### FEATURE: PR #2882 (2026-11-02)
Background: feat(#2875,#2337,#2696,#1192,#322): reset per-cycle state on re-init and reclaim finished worktree leftovers
Changes: Fixed stale previous-cycle worktree references surviving a same-session re-init, and a guard block when the Final Report appears only in a tool result.;Worktree directories left behind by a partial Windows removal can now be reclaimed safely when their ownership is confirmed.

### FEATURE: PR #2884 (2026-11-02)
Background: fix(#2646): refuse RUN_TESTS_UNRUNNABLE_ACCEPTED when UNRUNNABLE incl...
Changes: Fixed: a run that named nonexistent test files could be accepted as "unrunnable" and mark the test step complete. Fix the test path and re-run; unrunnable runs caused only by missing runtimes can still be accepted as before.

### FEATURE: PR #2881 (2026-11-02)
Background: docs(#2461,#2764): describe Jev continuation judgments and the AskUse...
Changes: Jev can now advise next-step to pause before invoking the next skill, and can let the Stop guard continue a turn it would otherwise stop (#2461).;Jev can answer AskUserQuestion dialogs that Claude explicitly marks as already settled by the conversation; dialogs raised by a skill always reach the user (#2764). Turn it off alone with `JEV_AUTO_SKIP_ASKUSER=off`.

### FEATURE: PR #2897 (2026-11-02)
Background: fix(#2892): show "already up to date" for winget exit code -197833518...
Changes: The RTK and glab installers now say "already up to date" when nothing needs upgrading, instead of the ambiguous "up to date or upgrade failed".

### FEATURE: PR #2898 (2026-11-02)
Background: fix(#2849,#2781): widen the commit-push gate decision limit and fail ...
Changes: Committing a large change no longer fails because the documentation checks run out of time; the commit-push gate now waits up to 110 s for them.

### FEATURE: PR #2887 (2026-11-02)
Background: feat(#2814): share review criteria and severity across reviewers, rec...
Changes: Reviewers (plan, code, security, tests) now share one set of review criteria and one severity definition, so findings below the reporting bar and inconsistent severities are cut.;When you correct the direction of an approved plan in conversation, the correction is recorded and honored by reviewers instead of being asked again as an upstream inconsistency.;Reviewers now flag a lower plan that copies or narrows a decision already settled in an upper plan.

### FEATURE: PR #2905 (2026-11-02)
Background: refactor(#2896): move shared md files from agents/lib/ to skills/_sha...
Changes: Shared on-demand md files now live in skills/_shared/ only; agents/lib/ is removed.

### FEATURE: PR #2906 (2026-11-03)
Background: feat(#2763): replace the glossary per-entry exclusion field with Shor...
Changes: Glossary entries can declare a `Short forms` field (a shorter form of a multi-word term, e.g. `step` for `workflow step`); it replaces the exclusion field added in PR #2872, which had no effect.

### FEATURE: PR #2913 (2026-11-03)
Background: feat(#2903, #2904, #1926, #2225, #2303, #1076): fix the Final Report follow-up and Post-Merge sections
Changes: Final Report: follow-up lines start with their issue number, entries the user already knows about are filed without a second question, and Post-Merge restart judgment reads the installers' declared deploy list (#2903, #2904, #1926, #2225, #2303, #1076).

### FEATURE: PR #2914 (2026-11-03)
Background: feat(#2824): show why a refused workflow sentinel or grant was not applied
Changes: A workflow sentinel or grant that is rejected now shows why and what to do next, and a Stop-time notice lists any sentinel that was never applied.

### FEATURE: PR #2921 (2026-11-04)
Background: fix(#2514, #2919, #1981, #1169): make session-close SC-7 show alert f...
Changes: Session close now shows alert findings to the user at SC-7; findings the Stop hook only handed to the model no longer count as shown.;A workflow sentinel inside a multi-line shell script now produces a clear "not applied" message instead of being ignored silently.;The Final Report guard asks only for the corrected report and no longer triggers a duplicate full report.;Session close no longer emits a step sentinel that the workflow rejects, and a paused alert can now be closed at session end.

### FEATURE: PR #2922 (2026-11-04)
Background: fix(#2909): keep glossary grants across rules digest changes and show...
Changes: A main merge or a rule module update alone no longer expires an accepted glossary grant; when a grant does lapse, the output names the cause and the re-accept command.

### FEATURE: PR #2933 (2026-11-05)
Background: feat(#2925, #2161): record the raw session id as the WIP holder and r...
Changes: WIP markers on issues now show the raw Claude Code session id (board field `session-id`, GitLab label `wip-fp:<session-id>`), so you can see in the web UI which session holds an issue. Old 8-hex markers are ignored; a session that spans the switch sees its own issue as held by another session and continues via the wip_conflict choice.;`wip-state.sh set` repairs a project whose WIP field is missing or still has the old name, and recovers from a cached field that was deleted on the board, instead of failing until `/issue-setup` is re-run.

### FEATURE: PR #2934 (2026-11-08)
Background: feat(#2658, #2291, #2293, #1770, #2415): replace session-sync's rebas...
Changes: session-sync no longer gets stuck needing `session-sync reset`: a leftover rebase state heals on the next push or pull, and two machines' transcripts are merged line by line.;The shell-startup fetch deadline is configurable with `SESSION_SYNC_STARTUP_DEADLINE_MS` in `.env` (default 3000 ms, max 60000).

### FEATURE: PR #2950 (2026-11-08)
Background: feat(#2473): run the test workflow in any repo through .agents.json a...
Changes: The test workflow works in any repo through .agents.json, and /migrate sets a repo up by running the tracker, issues and tests migrations it still needs.

### FEATURE: PR #2954 (2026-11-09)
Background: fix(#2951): detect staged test renames in run-tests-baseline rename s...
Changes: Fixed `run-tests-baseline` missing a test rename that was only staged, which left run_tests unable to complete.

### FEATURE: PR #2964 (2026-11-09)
Background: feat(#2759): unify session-inheritance terms on session-upstream / session-downstream
Changes: Session-inheritance terms are now session-upstream / session-downstream everywhere; donor / heir are retired.

### FEATURE: PR #2965 (2026-11-09)
Background: feat(#2764): route AskUserQuestion dialogs to Jev only by a fixed dia...
Changes: Jev auto-answers only clarification dialogs whose dialog ID is listed as `low` in `hooks/lib/askuser-dialog-levels.json`; approval and publishing dialogs always reach you.;Renamed `JEV_AUTO_SKIP_ASKUSER` to `JEV_AUTO_CLARIFICATIONS` (migrated automatically).;Added `bin/check-askuser-dialog-ids` and per-dialog routing counts in `jev-report`.

### FEATURE: PR #2963 (2026-11-09)
Background: feat(#2668): resolve a peer session's SendMessage destination from an...
Changes: Added `find-peer`, which resolves the SendMessage destination of the session working on an issue (or of the session that filed it), and an ack convention so a sender can confirm a message arrived.;Issues created through any issue-create path now record the originating session, and session names carry the first 8 characters of the session id so peers can be addressed by name.

### FEATURE: PR #2977 (2026-11-10)
Background: test(#2968): fix 8 run-tests / workflow tests failing on main
Changes: The 8 run-tests / workflow tests that were failing on main pass again (test-side fixes only; no behavior change).

### FEATURE: PR #2980 (2026-11-10)
Background: feat(#2962): carry glossary grants across glossary-only edits
Changes: Editing a glossary Definition or Related no longer asks you to re-approve `WORKFLOW_GLOSSARY_ACCEPTED` at every workflow step; one `term=* batch=definition-only` grant covers all definition-only redefines (#2962).;`/update-docs` now passes each new glossary term's Related link to `glossary-promote` with `--related`, instead of leaving `Related: TODO` (#2962).

### FEATURE: PR #2981 (2026-11-10)
Background: fix(#2668): accept the unquoted own-session line of ListAgents in find-peer
Changes: Fixed `find-peer --session self` failing with "not-in-list" when given a real ListAgents output; the session's own line is now recognized with or without quotes around its name, and an unreadable own line is now reported as an error instead of being ignored.

### FEATURE: PR #2979 (2026-11-10)
Background: fix(#2936): keep the Stop confirm-plan guard within its time budget a...
Changes: Fixed: a plan confirmation could be refused with "no-receipt" after the Stop hook timed out on a long conversation; the hook now stays within its time budget, the confirmation recovers the missing receipt when the previous turn did present the plan, and the refusal message explains the possible timeout.

### FEATURE: PR #2990 (2026-11-10)
Background: feat(#2960): generalize how migrate judges its target repo (GitLab host, subgroup, test layout)
Changes: /migrate now handles GitLab repos under subgroups (group/sub/project) and gitlab.* hosts without GITLAB_HOSTNAME set, and reports test layouts it cannot cover.

### FEATURE: PR #2996 (2026-11-11)
Background: fix(#1694): require a Claude Code restart only when a rule expanded a...
Changes: Worktree end no longer asks for a Claude Code restart when a PR only changes conditionally loaded rules; it asks only when a rule loaded at session start changes.

### FEATURE: PR #2999 (2026-11-11)
Background: fix(#2955): make repo-has-no-residue pass on main; refactor(#2735): m...
Changes: Fixed the test-language registry residue check so it passes on main; language vocabulary now comes from the registry.;Table-driven test detection for pytest and Pester now parses the test file with the language's own parser instead of matching text, so it no longer reports a false "clean"; a file it cannot parse or a missing runtime now exits 2 instead of passing.;Child-process launch settings for the Pester and pytest test gates moved into the test-language registry (`childLaunch`).

### FEATURE: PR #3011 (2026-11-12)
Background: fix(#2997): carry RUN_TL3 / RUN_TL4 to the baseline re-run; fix(#3007...
Changes: `bin/run-tests-baseline` now carries `RUN_TL3` / `RUN_TL4` to the base re-run, so a TL3 failure that already failed on main is classified as preexisting instead of blocking run_tests as undetermined (#2997).

### FEATURE: PR #3014 (2026-11-13)
Background: fix(#2956): compare normalized FAIL lines in run-tests-baseline so ne...
Changes: run-tests-baseline no longer lets a branch hide new failures inside a test that already fails on the base: failures are compared line by line, and a new failing line keeps the test pending with the first lines shown and the full list saved to a file.;Test selection now matches by file-name stem more reliably, and the recorded merge base follows merges of main into your branch.

### FEATURE: PR #3017 (2026-11-13)
Background: feat(#3013): pass the bulk-sub-of manifest path, warn on title fallba...
Changes: `/issue-create` bulk-sub-of now takes the manifest path from the caller and warns when a row's title cannot be read instead of silently using the shared title. The manifest is removed after recording, and kept when a row needs follow-up.;Final Report merges Related Tasks, Bugs Found and Next Tasks entries with identical text into one line that lists all their issue numbers.

### FEATURE: PR #3018 (2026-11-13)
Background: feat(#2994 #2970): keep intent dialogs with the user and catch lines with fewer dialog IDs than AskUserQuestion mentions
Changes: Dialogs that ask for your own intent (the clarify-intent interview, the outline intent choice, the meta sub-issue choice) are no longer auto-answered by Jev; they always come back to you.;The dialog ID checker now catches a line that names `AskUserQuestion` more often than it carries dialog IDs, so a second dialog on the same line can no longer slip through without its own level.

### FEATURE: PR #3023 (2026-11-14)
Background: fix(#2993): keep a session name set by a manual /rename before the title hook existed
Changes: Fixed: a session you named by hand with /rename before the title hook existed is no longer renamed by the hook.

### FEATURE: PR #3028 (2026-11-14)
Background: fix(#3021): fall back to winget when the pwsh release ships no MSI
Changes: `install.ps1` updates PowerShell Core again for releases that ship no MSI (7.7.0 and later): it falls back to `winget upgrade`, and without winget it shows the download page URL.

### FEATURE: PR #3034 (2026-11-14)
Background: feat(#2937 #2952 #2938): fix codex review loop terminal handling, han...
Changes: Codex review loop: the printed verdict now always matches the exit code, and a review that ended with unresolved HIGH findings asks for your acceptance before it can be re-run, unless those findings were closed.;Codex review loop: each review round is now recorded per step, so the total review count survives loop resets.

### FEATURE: PR #3032 (2026-11-14)
Background: fix(#3015): cache run-tests-baseline timeouts so re-runs converge
Changes: `run-tests-baseline` no longer loops on exit 8 when a test file times out: timeouts are cached per test file and reused on the next run, and a timeout that cannot be recorded says why on stderr.

### FEATURE: PR #3039 (2026-11-14)
Background: fix(#3037): cache root-decoy hit at base in the run-tests-baseline ledger
Changes: Fixed `run-tests-baseline` re-running tests that hit a root decoy at the base on every re-run; the result is now cached and the re-run converges.

### FEATURE: PR #3046 (2026-11-15)
Background: fix(#3027): approve standalone sentinel echoes in scan-outbound before the gh check
Changes: Workflow sentinel echoes (`echo "<<WORKFLOW_...>>"`) no longer trigger a slow outbound check that ends in a permission prompt.

### FEATURE: PR #3048 (2026-11-15)
Background: test(#3033): split main-enforce-worktree-guard.sh into five independent entrypoints
Changes: (none) — test-only restructuring with no user-visible change.

### FEATURE: PR #3050 (2026-11-15)
Background: fix(#3021): warn with manual migration guidance when winget cannot upgrade an MSI-installed pwsh
Changes: `install.ps1` on Windows now shows clear manual-migration guidance when PowerShell was installed from an MSI and winget cannot upgrade it, instead of asking you to re-run the installer.

### FEATURE: PR #3053 (2026-11-15)
Background: fix(#3047): classify a budget-exceeding baseline test as exceeds-budget only on a completed ledger measurement
Changes: run-tests-baseline no longer reports `budget-exhausted` forever for a test that is measurably longer than its time budget: such a test is now auto-accepted as `exceeds-budget` and listed on the `Unverified tests:` line.;run-tests-baseline exit 5 now prints the steps to recover when a branch has no commits of its own.

### FEATURE: PR #3061 (2026-11-16)
Background: fix(#3055): classify a branch-side root decoy hit as undetermined whe...
Changes: run-tests-baseline: a test you did not change that hits a root decoy on the branch while failing the same way at the base is now auto-accepted as `root-decoy-hit-on-branch` and listed on the `Unverified tests:` line, instead of being reported as `new-case-failure-on-branch`. A passing base, or a test whose change status cannot be determined, still keeps run_tests pending.

### FEATURE: PR #3075 (2026-11-16)
Background: feat(#2957): let JS, PowerShell and Python tests load the shared test...
Changes: Tests in a target repo written in JavaScript, PowerShell or Python can load the shared agents test harness through `AGENTS_TEST_HARNESS_DIR` instead of a copied harness, and still pass the pre-commit harness check.

### FEATURE: PR #3081 (2026-11-16)
Background: feat(#2890,#2908): exempt append-only records from the glossary drift...
Changes: Past changelog archives now live under `docs/changelog/` (moved from `changelog/`), and archived history and changelog files are no longer reported by the glossary drift check.

### FEATURE: PR #3078 (2026-11-16)
Background: feat(#2852): allow RESET_FROM sentinels without a prompt within a per...
Changes: Workflow step resets (`RESET_FROM`) now run without a permission prompt up to twice per session; the prompt returns after that, for resets to a later step, and after a profile change, and lists the earlier resets.

### FEATURE: PR #3100 (2026-11-17)
Background: feat(#3067): restore user-approval path for run-tests-baseline outcomes not observable at base
Changes: When the baseline rerun cannot observe a failing test at the merge base (unrunnable, timeout-ambiguous, or a rerun that did not finish), you can now approve those tests with one sentinel instead of the run staying blocked. The approval covers only the listed tests and the commit it was given on, and the PR body lists them as unverified.

### FEATURE: PR #3107 (2026-11-18)
Background: feat(#3083): count sentinel approval and meta-resume idle as wait in step-durations
Changes: step-durations report: time spent waiting for workflow-sentinel approval and for a meta-message resume is now counted as wait, so net time no longer includes that idle.

### FEATURE: PR #3110 (2026-11-18)
Background: fix(#3094): retry win32 EPERM on the workflow-state rename; rebuild invalid command-guard cache entry (#2966)
Changes: Fixed workflow sentinels not being applied on Windows when the state file was briefly held open by another reader; the state write now retries the rename for up to 750 ms.;Fixed a command-guard test cache entry with an empty `bin/` never being rebuilt on Windows.

### FEATURE: PR #3117 (2026-11-20)
Background: feat(#3068 #3069 #3070): add comparison side result parser, data-tabl...
Changes: `bin/run-tests-baseline` now prints one extra stderr line per run, `run-tests-baseline: decide shadow: compared=N unrecorded=N no_comparison=N log=<path>`, from a shadow check of the upcoming classification table; it never changes the classification, exit code or recorded state, and `RUN_TESTS_BASELINE_DECIDE_SHADOW=off` turns it off.

### FEATURE: PR #3120 (2026-11-21)
Background: fix(#3063, #3073): keep split-dispatch failures from vanishing; fix o...
Changes: run_tests no longer reports green when a split test run had a failing part: every dispatch is now counted, and a run whose test selection cannot be verified keeps the step pending until a full run passes.

### FEATURE: PR #3122 (2026-11-21)
Background: feat(#3019): PM duties SSOT injected by role x timing
Changes: PM sessions and the workflow sessions they oversee now receive their PM duties automatically at session start, after compaction, on resume and at each workflow checkpoint, from a single duties file (#3019).

### FEATURE: PR #3128 (2026-11-22)
Background: fix(#3127): hide console window for gh/git/bash spawns built by spawn...
Changes: Fixed a black console window that flashed on Windows each time a PM hook ran.

### FEATURE: PR #3129 (2026-11-22)
Background: fix(#2168): end extract_field capture only at known labels
Changes: Issue-to-history entries no longer lose most of an issue body when the Background or Changes section contains `###` sub-headings; only known section labels end a field now (#2168).

### FEATURE: PR #3130 (2026-11-22)
Background: feat(#2942): link issues to a PM and notify the PM from workflow sess...
Changes: Workflow sessions now find the PM that owns their issues and notify it automatically; PM sessions see pending notifications at start, and `/pm-rename` renames a PM tag across its issues (#2942).

### FEATURE: PR #3131 (2026-11-22)
Background: feat(#2478, #3123): run CC fallback review rounds through the codex review-loop path
Changes: Review loops that fall back to the Claude reviewer when codex is unavailable now count those rounds against the same 2+1 cap, keep rejected concerns rejected, and no longer get stuck after a codex failure.

### FEATURE: PR #3134 (2026-11-22)
Background: fix(#3127): hide console window for hook/bin child spawns and scan th...
Changes: Fixed: hooks and bin scripts that spawn git, gh, or bash no longer flash a console window on Windows. A static test now scans every `hooks/**` and `bin/**` spawn so new gaps are caught.

### FEATURE: PR #3137 (2026-11-23)
Background: feat(#1610, #1849): default the worktree base to <repo>/.claude/workt...
Changes: New worktrees are now created under `<repo>/.claude/worktrees` by default, so entering a worktree no longer shows a confirmation dialog. Set `WORKTREE_BASE_DIR` to keep a custom location; existing worktrees under the old base keep working until their sessions close them.

### FEATURE: PR #3140 (2026-11-23)
Background: fix(#3135): treat a Project without the pm field as undecidable, not as no-owner, and repair it through migrate-tracker
Changes: Fixed: PM owner lookup no longer fails with gh_exec_failed when the Project has no pm field; run /migrate once to create the field and backfill existing owners.

### BUGFIX: PR #3141 (2026-11-24)
Background: fix(#3138): detect the in-repo worktree base by realpath and fold let...
Changes: Hardened the in-repo worktree base check: a symlinked or junctioned `.claude/worktrees` no longer gets the create exemption, and Windows/macOS letter-case differences no longer defeat the base checks. The global-gitignore installers now ignore `.claude/worktrees/`.

### FEATURE: PR #3148 (2026-11-24)
Background: feat(#2020): declare the threat-model boundary to codex reviews and measure its effect
Changes: Security reviews now follow an explicit threat boundary: threats outside it, or with no input path, are reported as `[NOT-CONCERN]` markers rather than blocking concerns. New `bin/review-threat-metrics` compares review results before and after each boundary version.

### FEATURE: PR #3153 (2026-11-25)
Background: feat(#3144): route the plan-stage pre-confirm audit to the assigned PM
Changes: Plan-stage pre-confirm audit and the pre-release review are routed to the assigned PM, with a user choice when the PM does not answer (#3144, #2991).

### FEATURE: PR #3154 (2026-11-25)
Background: fix(#3151): refuse the diverged-main merge shortcut when the remote h...
Changes: Recovery of a diverged main worktree now refuses the merge shortcut when the remote history was force-updated, and points to rebase --onto instead.

### FEATURE: PR #3156 (2026-11-25)
Background: fix(#3147): judge a git write redirected by --git-dir/--work-tree/GIT...
Changes: Fixed: enforce-worktree no longer lets a linked worktree write to the main repo by redirecting git with `--git-dir`, `--work-tree`, `-c core.worktree`, `--config-env`, or `GIT_DIR` / `GIT_WORK_TREE`; unresolvable redirects are blocked.

### FEATURE: PR #3155 (2026-11-25)
Background: feat(#3142): resolve the Projects v2 board from the repo's open links...
Changes: Projects v2 board lookup no longer depends on the board title: a repo's board is its single open linked board, and two or more open boards are reported with the commands to fix them instead of being guessed.;`backfill-board-cards.sh --list-missing` lists open issues that have no card on the resolved board, ready for `--from-file`; each issue reports OK, SKIP or FAIL and any FAIL exits 1.

### FEATURE: PR #3161 (2026-11-25)
Background: feat(#3145): block PR creation while a this-pr finding is unfixed
Changes: A PR can no longer be created while a this-pr finding is unfixed; `/issue-create` now treats the session's own closed issues as survey candidates and returns `fix-in-session` on a match.

### FEATURE: PR #3160 (2026-11-25)
Background: fix(#3150): match user-profile paths case-insensitively for every sep...
Changes: The outbound scan now catches absolute user-profile paths such as `C:\Users\<name>` regardless of letter case or separator style (`\`, `/`, yen sign, msys form).;plan-sync scans a plan before pushing it, and a plan holding private information is no longer pushed. If the scanner cannot run, `bin/plan-sync-scan-skip` approves one push.

### FEATURE: PR #3164 (2026-11-25)
Background: fix(#3149): resolve the Store pwsh App Execution Alias so windowsHide...
Changes: Fixed a console window flashing when the test gates launched a Microsoft Store PowerShell through its App Execution Alias on Windows.

### FEATURE: PR #3167 (2026-11-26)
Background: fix(#3152): keep /pm-add and the other PM commands inside the hook time budget
Changes: Fixed: `/pm-add` and the other PM commands are no longer rejected with a timeout when several issues are checked at once; the forge check is one batched request within a shared time budget, and a refusal says which kind of failure it was and what to do next.

### FEATURE: PR #3173 (2026-11-28)
Background: fix(#3043, #1889, #2843): make Final Report reflect recorded closes
Changes: The Final Report now lists only issues recorded as closed, and says when issue outcomes are not recorded yet. (#3043);Closing a session's issues with --from-session now acts only on issues GitHub reports as closed. Open or unverifiable issues are listed so each can be closed separately. (#3043);Issues from other repositories keep their owner/repo prefix in the Final Report, and malformed outcome records are skipped with a count instead of being shown. (#1889);Stop-time checks now find the session transcript after leaving a worktree moves it, so a check that used to pass silently can now block. (#2843)

### FEATURE: PR #3174 (2026-11-28)
Background: fix(#3168): batch PM audit route owner lookup, rename its sentinel
Changes: PM audit route: asking issue owners is far less likely to time out when a session closes several issues, the ask hint now says who runs the command, and the conventional-audit sentinel is now `WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN` and works at the intent stage.

### FEATURE: PR #3185 (2026-11-29)
Background: feat(#3172): Jev question-on-stop for plain-text-question stops
Changes: When a workflow turn ends on a question written as plain text instead of a dialog, Jev now catches it. The assistant then either proceeds when the answer is obvious and low-risk, or asks again in a dialog with a recommended option. Set `JEV_AUTO_CONTINUE=off` to turn off these resume checks.;`jev-report --point <p>` now shows a step x key breakdown with the intervened records, filtered by `--direction`, `--key` and `--days` (default 14).

### FEATURE: PR #3181 (2026-11-29)
Background: fix(#3169): skip issue-title copies and identifier tokens in drift scan
Changes: Glossary drift check: fewer false findings from copied issue titles and from identifier-like words in prose, and an accepted finding stays accepted when an artifact edit coincides with an unrelated glossary update.

### FEATURE: PR #3187 (2026-11-29)
Background: feat(#3143): abolish loop_cycle, cap review rounds at 2 total, limit step reentry
Changes: Workflows now ask before a step is run again for the third time, so a review or reset loop can no longer repeat without you noticing.;A review that was already approved is no longer reopened after code changes unless a test file or the detail plan actually changed.;Review loops now stop after 2 rounds in total; the extra extension round is gone.

### FEATURE: PR #3190 (2026-11-29)
Background: fix(#2685, #2622, #2851, #2325, #2987): decide test language and dest...
Changes: The commit gate now blocks staged code that has covering tests when none of them is written in the code's language (`TEST_LANGUAGE_UNCOVERED`). In this repository about 610 of 1668 tracked code files meet that condition and are blocked the next time they are staged. To pass, add a test in the code's language, or declare `test-lang-exception:<value>` in a covering test's `Tags:`; `WORKFLOW_OFF` is the last resort.;Choosing a test destination now stops and asks when the sources include a language no supported test runner covers.;A test file at or near the size HARD limit is split and appended to, instead of getting a separate new test file.

### FEATURE: PR #3184 (2026-11-30)
Background: feat(#3071): classify run-tests-baseline results with decide, by layer
Changes: run-tests-baseline now classifies failing tests with a single decision table. One reading changes: a merge base failure whose only hits are command guard hits is compared as that test's own failure. `RUN_TESTS_BASELINE_DECIDE_LIVE=off` restores the previous classification.;New command `bin/run-tests-baseline-divergence` reports where the new and previous classification disagree.;`WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED` approves only failures whose merge base run did not complete or did not finish classifying; a classification recorded before this change must be re-run first.

### FEATURE: PR #3199 (2026-11-30)
Background: fix(#3166): keep the in-repo worktree base ignored in every repo and ...
Changes: `git add -A` no longer stages a worktree under `<repo>/.claude/worktrees/` once the repo has been through a session start, a Bash command run by Claude Code, or `/worktree-start`; the limits are listed in `docs/parallel-sessions.md`.;A stale agents-managed global ignore block is re-applied at session start and by `/worktree-start`, and each changed file is announced in one line.;Session start unstages a leftover worktree gitlink under `<repo>/.claude/worktrees/` that was never committed; worktree files and committed gitlinks are left untouched.;The Linux global-gitignore installer now needs `node` and skips with a warning when it is missing. Restart Claude Code and re-run the installer after updating.

### FEATURE: PR #3200 (2026-11-30)
Background: docs(#3178): drop wording that hard-codes PROJECT_NFR values for the ...
Changes: Plan and code reviews now report text that assumes one `PROJECT_NFR` value in a repository whose code or prompts serve other projects (#3178).

### FEATURE: PR #3206 (2026-12-01)
Background: feat(#3170, #2859, #3074): stop re-asking the same decision across th...
Changes: The supervisor audit no longer re-runs after you accept a WARN or make a formatting-only plan edit, and past the audit run cap you can accept a plan stage by name (`WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED: <stage> <reason>`) whatever the CONFIRM_* setting.;After you answer B (fix upstream) in the upstream-inconsistency pause, the reset to the earliest return step no longer asks you to confirm the same decision again.

### FEATURE: PR #3204 (2026-12-01)
Background: fix(#2969): stop grant bursts for translated glossary definitions
Changes: Glossary definitions approved in the plan language can now be written to the glossary in the docs language without a separate `WORKFLOW_GLOSSARY_ACCEPTED` grant for each translated entry (#2969).

### FEATURE: PR #3214 (2026-12-01)
Background: fix(#2734): restore the test file when git add fails in orphan removal
Changes: When `git add` fails while `/sweep-tests --apply` removes orphan test cases, the test file is now restored to its original content; if it cannot be restored safely, a warning shows where the saved copy is so you can recover it by hand (#2734).

### FEATURE: PR #3215 (2026-12-03)
Background: feat(#3077, #2985): cut straw alternatives, upstream asks, wasted rounds
Changes: Outline now lists rejected alternatives only when a viable one exists, and an outline with a single approach also goes through review and the `CONFIRM_OUTLINE` approval.;New light detail: when there is one approach but decisions are still open, detail records only those decisions and their reasons, with review and `CONFIRM_DETAIL`.;Upstream inconsistencies that the downstream plan can fix are now revised automatically and listed at approval; you are asked only when going back upstream may be needed or the planner objects.;Text copied from an upstream plan is now detected before a review round starts; you are asked only if the same copied line is detected twice in a row.;A session that skips outline now also judges whether detail can be skipped.;New command `bin/plan-review-metrics --since YYYY-MM-DD` reports how plan review performs.

### FEATURE: PR #3221 (2026-12-03)
Background: feat(#1993, #1371): feed the approved intent/outline/detail plan to t...
Changes: Code and test reviews now receive the approved intent, outline and detail plan, so they stop re-raising decisions the plan already settled.

### FEATURE: PR #3223 (2026-12-03)
Background: feat(#2488): add the test debt audit with the test abstract node and a local test compute node
Changes: Tests that fail, run heavy, or run long on main are now tracked in one test debt ledger instead of one issue per failure; an opt-in nightly test debt audit finds them, links each to the PR that caused it, and proposes ledger updates as a pull request.

### FEATURE: PR #3224 (2026-12-04)
Background: fix(#3207): do not block moved or split tests for findings the original already had
Changes: Moving or splitting an existing test is no longer blocked for problems the original test already had. Trim or `git mv` the original before writing the new file, and commit both together.

### FEATURE: PR #3230 (2026-12-04)
Background: fix(#3166): unstage leftover worktree gitlinks at commit and report g...
Changes: A nested worktree under `.claude/worktrees/` is no longer committed by accident: the pre-commit hook unstages its gitlink and continues, or stops when nothing else is staged. `git commit -a` / `-i` / `-- <path>` can leave the entry in the index; the hook prints the command that removes it.;When the global ignore file belongs to another repository (for example a dotfiles checkout) and differs from its HEAD, SessionStart and the ignore commands now tell you to commit it there.

### FEATURE: PR #3235 (2026-12-04)
Background: fix(#3196): keep cleanup pending when a session is inherited
Changes: Fixed: a session that takes over another session's work no longer skips worktree cleanup; the `cleanup` step now stays pending until you run it.

### FEATURE: PR #3234 (2026-12-04)
Background: fix(#3183): say who runs the acceptance sentinels and when the dialog...
Changes: Fixed: acceptance and re-approval guidance no longer reads as if you must run a workflow sentinel yourself; Claude runs it after you agree, and you approve it in the permission dialog.

### FEATURE: PR #3232 (2026-12-04)
Background: feat(#3205, #3180): split the PM name from the PM id and refuse an an...
Changes: PM sessions now have a fixed PM id separate from their display name, so `/pm-rename` no longer rewrites the mailbox or notes. Run `/workflow-init` or `/migrate` once on each PC to migrate existing PM state.;`/pm-add` refuses an issue already covered by an assigned ancestor or descendant issue, so one issue tree never has two PMs.

### FEATURE: PR #3237 (2026-12-05)
Background: fix(#3205): keep non-session JSON records in the SessionStart sweep
Changes: Starting a session no longer deletes the records of finished migrations and saved choices, so `/migrate` stops asking for a migration you already ran. If your record was already deleted, run `/migrate` once more.

### FEATURE: PR #3238 (2026-12-05)
Background: fix(#3236, #1637, #1840): stop spawning one git per subdirectory in enforce-worktree and unify MSYS path handling
Changes: Edits and writes are much faster when ENFORCE_WORKTREE_ADDITIONAL_REPOS lists a plain folder with many subfolders.;On Windows, write targets spelled as MSYS mount paths such as /tmp/... are now blocked with a hint to use the drive-letter path instead.

### FEATURE: PR #3239 (2026-12-06)
Background: fix(#3119): settle dead test-runner dispatches and keep older results from covering a newer red
Changes: A test run that died no longer blocks the workflow until a full suite run: it is settled automatically once its owner process is gone, or by your approval when that cannot be determined. An older passing result can no longer replace a newer failure.

### FEATURE: PR #3244 (2026-12-06)
Background: feat(#3026, #3203): keep session names within 200 chars and resolve peers through the sessions entry
Changes: Session names no longer exceed 200 characters and always keep their ` sid-` suffix; cross-session messages now reach a peer by its Claude Code session entry even after a manual `/rename`, and `/resume-session --from` moves your in-progress issue markers to the new session.

### FEATURE: PR #3245 (2026-12-06)
Background: feat(#2488): run the test debt audit as a maintenance class, in batches, registered by the installer
Changes: The installer now registers the daily test debt audit by default; set `AUDIT_TEST_DEBT_SCHEDULE=off` to unregister it.;The test debt audit finishes the suite across runs: batched with a deadline, not-run paths first next time, and a skip when the HEAD is already audited.;A test debt audit run takes a dedicated lane and yields the shared lanes to your own test runs (`TEST_MAX_JOBS_MAINTENANCE` caps it).

### FEATURE: PR #3247 (2026-12-06)
Background: fix(#3038): let a confirmed RESET_FROM exit instead of refusing for good
Changes: Fixed: a `RESET_FROM` you confirm is no longer refused for good when an earlier step was skipped, when a CONFIRM prompt and the reentry cap apply together, or when a review resumes after going back upstream.

### FEATURE: PR #3242 (2026-12-07)
Background: feat(#3056): hold the PM level per repo; add /pm-promote and /pm-demote
Changes: PM supervisors now hold PML2 per repo: use `/pm-promote` and `/pm-demote` to change the level. Only commands you type can change PM state.

### FEATURE: PR #3250 (2026-12-07)
Background: feat(#3228): measure QCD-KPIs nightly, tell PM sessions about breache...
Changes: QCD-KPI are now measured nightly: `bin/nightly-jobs` (installed by `install/*/nightly-jobs-schedule.*`, replacing the audit-test-debt schedule) runs `bin/qcd-kpi measure`, and PM sessions see broken SOFT/HARD lines and unmeasured QCD-KPI in their injected context.

### FEATURE: PR #3251 (2026-12-07)
Background: fix(#3243): pin the model of every TL3 claude -p launch instead of inheriting the launching session's
Changes: TL3 tests that start real `claude -p` sessions now always use a fixed model (`TL3_MODEL`, default `haiku`) instead of whatever model your current Claude Code session runs on, so their results are reproducible. Set `TL3_MODEL` in your agents `.env` to run them on another model.

### FEATURE: PR #3252 (2026-12-08)
Background: feat(#2985): carry the judgment target in the Jev input header and add bin/jev-replay
Changes: Jev judgments now carry their judgment target in the input itself, so the backup subagent always answers the checklist Jev was asked about. New `bin/jev-replay` replays recorded judgments to measure a rubric or input change before it ships.

### FEATURE: PR #3248 (2026-12-08)
Background: fix(#3229): require a user grant for a HIGH reject; add reproduction evidence and ledger confirm-fixed (PR 1/n)
Changes: Rejecting a HIGH review concern now needs the user's grant (`WORKFLOW_HIGH_REJECT_ACCEPTED`, an ask rule); `concern-ledger confirm-fixed` asks codex whether a HIGH is fixed, with the diff or plan wrapped in a nonce-delimited data frame (#3229).;Bugfix sessions record a reproduction run (`reproduction-evidence`); release preflight shows the last run's exit code and output tail as `PREFLIGHT_NOTE=` lines (#3229).;The sentinel for releasing without a reproduction run is named `WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED` (the earlier `WORKFLOW_REPRODUCTION_WAIVED` was never merged and is not accepted). The internal `waive` wording (state key, dialog source, file names) is kept on purpose (#3229).

### FEATURE: PR #3253 (2026-12-08)
Background: fix(#2942): let a PM session receive harness <task-notification> prom...
Changes: PM sessions now receive background-task completion notices (`<task-notification>`) instead of refusing them; a `/pm-*` line inside such a notice still starts nothing. A prompt that opens with an unrecognised tag is refused only when it contains a PM command at the start of a line.

### FEATURE: PR #3256 (2026-12-08)
Background: feat(#2720): add a complexity replay mode to bin/jev-replay to measur...
Changes: `bin/jev-replay complexity` replays past complexity-judge inputs against a changed S2-architecture criterion and reports missed S2-needed inputs, so a criterion change can be measured before it ships.

### FEATURE: PR #3255 (2026-12-08)
Background: feat(#3249): close the bypass routes around the step reentry limit
Changes: Accept and reentry-approval sentinels must now name the human dialog answer that approved them (`answer=<seq>`); run `bin/accept-approval-dialog` to get the question to ask and the answer number. The old form without `answer=` is refused.

### FEATURE: PR #3257 (2026-12-08)
Background: fix(#3225): count only non-OK pm-review rounds toward the cap and carry an approval over a same-content HEAD
Changes: PM-review OK rounds no longer use up the 2-round cap; only non-OK rounds count. A PM approval now carries over to a later HEAD with the same content (same commit, same tree, or the same change rebased cleanly onto `origin/<branch>`); anything else still needs a new review. Needs git 2.40 or later; an older git asks for a new review round.

### FEATURE: PR #3254 (2026-12-08)
Background: feat(#3228): resolve node for the nightly task at install time and te...
Changes: The nightly jobs task now finds `node` reliably on Windows and POSIX (set `NIGHTLY_JOBS_NODE` to override), and the QCD-KPI block says whether a missing ledger means "not installed" or "installed but never ran".

### FEATURE: PR #3259 (2026-12-08)
Background: feat(#1301): give artifact-writing agents a working report path
Changes: `/review-code-security` now completes its fallback review when codex is unavailable: the security scanner's report is saved by the skill instead of being lost, and `/deep-research` researchers can write their reports.

### FEATURE: PR #3260 (2026-12-09)
Background: fix(#1669): delete the merged remote head through the GitHub API in /merge-to-main
Changes: `/merge-to-main` no longer reports a failure when the PR merged but the local branch could not be deleted from a linked worktree; the remote head branch is now deleted through the GitHub API after a verified merge (GitLab: delete the remote branch manually).

### FEATURE: PR #3261 (2026-12-10)
Background: feat(#3258): name /wf-init sessions from a bare issue number
Changes: `/wf-init 1234` (a bare issue number, without `#`) now works like `/wf-init #1234`: the session is named after the issue title and the workflow starts normally. A bare number counts as an issue only when every argument is an issue reference, so free text such as `bash 3.2` is still not read as an issue.

### FEATURE: PR #3264 (2026-12-10)
Background: feat(#3056): deliver PML2 duties at promote and show PM level in session name
Changes: PM sessions at level 2 are now named `[PML2]`, and promoting or demoting a PM session tells it right away which duties apply. PM duties are delivered once per session start, compaction or level change instead of periodically.

### FEATURE: PR #3263 (2026-12-12)
Background: feat(#2488): make the nightly audit-test-debt run complete on a real ...
Changes: The nightly test debt audit now runs under Git Bash instead of WSL bash on Windows, and reaches a GitHub / GitLab origin over HTTPS on macOS / Linux, so it no longer needs an ssh-agent. The installer picks the bash itself (set `NIGHTLY_JOBS_BASH` to choose one). Set `AUDIT_TEST_DEBT_FORGE_HTTPS=off` to keep origin on SSH.

### FEATURE: PR #3265 (2026-12-12)
Background: fix(#2007): keep install.sh going after an optional step fails and re...
Changes: The installers now keep going when an optional step fails and list the failed steps at the end. A failed PowerShell install on Linux/macOS keeps its log and shows the last lines.

### FEATURE: PR #3269 (2026-12-12)
Background: fix(#3228): close the 12 p3 gaps in QCD-KPI measurement, PM delivery and nightly jobs
Changes: The nightly QCD-KPI measurement now reports "empty" instead of a wrong number when a source has no data, and the PML2 session start lists the KPIs of the newest set.;The nightly job installers reject a relative node path and the audit-test-debt run reports why a plan failed.

### FEATURE: PR #3270 (2026-12-13)
Background: fix(#3088): make run-tests-baseline progress on every re-run instead ...
Changes: `run-tests-baseline` now makes progress on every re-run: already-classified failures are kept instead of re-run, untried tests run first, and when a re-run classifies nothing new it stops with exit 10 and tells you what to do, instead of asking for the same re-run (exit 8) indefinitely.

### FEATURE: PR #3273 (2026-12-13)
Background: feat(#2508): speed up codes launch with incremental stub prune and one-start config read
Changes: `codes` starts faster: stub session cleanup now scans only what changed since the last launch (full scan every 24 hours, tunable with `VSCODE_CC_PRUNE_FULL_SCAN_HOURS`), and launcher settings are read in a single Node.js start instead of one per setting.;`get-config-var` now warns when a setting silently fell back to its default because the linked worktree has no config `.env`.

### FEATURE: PR #3277 (2026-12-13)
Background: fix(#3272): keep install.sh on the default Node after npm raises it
Changes: When the installer moves you to a newer Node, Codex and CodeGraph are now installed for that version too. Re-running the installer repairs a setup already broken this way, and a failed Codex update or install now shows a warning.

### FEATURE: PR #3279 (2026-12-13)
Background: test(#3262): expect the whole chain to be rejected in WS-AND-H2
Changes: Accept approvals now appear as the ordinary permission prompt on the sentinel command instead of a separate dialog;Fixed: protected workflow sentinels can no longer be applied without the permission prompt, through other shell tools or through a hook's automatic approval

### FEATURE: PR #3281 (2026-12-14)
Background: fix(#2488): run mutation-probe on a temp copy so the nightly audit no longer rewrites the checkout
Changes: The mutation probe now works on a temporary copy and never modifies your checkout; a custom test command reads the copy through MUTATION_PROBE_ROOT and MUTATION_PROBE_TARGET.;Nightly job logs now include the end of each job's standard output, with secrets redacted.

### FEATURE: PR #3278 (2026-12-14)
Background: refactor(#3276): fix prompt-audit findings in rules, agents and skills
Changes: Prompt files no longer point to a nonexistent `skills/<name>/lib/` directory, and their instructions drop emphasis words and migration history.

### FEATURE: PR #3285 (2026-12-15)
Background: fix(#3280): reinject CONV_LANG by tool-call count and correct English replies
Changes: The language directive is now repeated far less often: once every 10 tool calls instead of on several hooks per call. With CONV_LANG=japanese, a reply written in English is followed by a single correction on the next tool call.

### FEATURE: PR #3286 (2026-12-15)
Background: feat(#3228): reserve QCD fixer sessions from a computed per-host limit
Changes: `QCD_MAX_SESSIONS` is removed; set `MAX_SESSIONS_PER_HOST` (default 7) in `.env` to limit how many Claude Code sessions the host runs at once. The PM injection now shows how many more QCD fixer sessions may be assigned, computed from the sessions actually running.;New `bin/qcd-kpi reserve-fixer` / `release-fixer` reserve a QCD fixer session so two PM sessions cannot assign the same free session.;The injected QCD-KPI block and `bin/qcd-kpi show` now agree on the line class and the rounded values, and judge a QCD-KPI that has a value even when its Jev part is unmeasured.

### FEATURE: PR #3282 (2026-12-16)
Background: fix(#2935): share the presentation-to-approval flow between plan and ...
Changes: Release approval now requires that the PR was shown to you at its current head; if the PR changed or could not be read, you are asked to view it again. During a forge outage a release cannot be approved.;The pull request link is shown in the conversation instead of opening a browser.;Fixed cases where an approval dialog was refused because the presented link had not been recorded.;Receipts written by the previous version are no longer accepted; the plan or PR is presented once more.

### FEATURE: PR #3292 (2026-12-16)
Background: fix(#3280): stop attaching the language directive to other hook messages in the main session
Changes: The conversation-language directive is no longer attached to other hook messages after every tool call in the main session, so it is repeated far less often.

### FEATURE: PR #3293 (2026-12-17)
Background: feat(#3291): run the nightly test debt audit on changed tests only, with a weekly full run
Changes: The nightly test debt audit now runs only the tests affected by recent changes, with a full run once a week.

### FEATURE: PR #3289 (2026-12-17)
Background: feat(#3275): move SKILL.md branching into deterministic CLIs and trim...
Changes: Workflow skills and the always-loaded rules take up less context: step branching is now decided by commands instead of long prompt text. The workflow steps themselves are unchanged.;When a review stops because its round limit is reached, the message now says so and names the ways to continue, instead of reporting an unfinished ledger.

### FEATURE: PR #3296 (2026-12-18)
Background: feat(#3295): support path and allow lines in the retired-tokens checker
Changes: The retired-tokens checker now accepts path and allow lines in its registry

### FEATURE: PR #3299 (2026-12-18)
Background: fix(#2662): isolate tests that write the real checkout or home, and normalize hit ids
Changes: Parallel `/run-tests` runs no longer fail on unrelated tests because one test rewrote your real `settings.json`, and a partial re-run can now clear a `worktree-change` hit that was recorded with an absolute path.

### FEATURE: PR #3284 (2026-12-19)
Background: feat(#2687): rename test jobs to lanes and unify the parallelism settings
Changes: Test "jobs" are now "lanes": `TEST_MAX_JOBS_PER_HOST` is renamed `TEST_MAX_LANES_PER_HOST`, the CLI option is only `--lanes`, and `AUTO_CONFIG_TEST_MAX_JOBS`, `TEST_MAX_JOBS_PER_RUN` and `TEST_MAX_JOBS_MAINTENANCE` are retired (a leftover entry in `.env` warns once; update it). Leave `TEST_MAX_LANES_PER_HOST` empty for automatic test parallelism, or set a number to use exactly that number (up to the logical CPU count) with no calibration offer. Running fewer tests under heavy outside load or low memory now always applies, including when a number is set.

### FEATURE: PR #3302 (2026-12-19)
Background: feat(#1452): reject tests that match prompt/docs prose, and retire the existing ones
Changes: Commits that add a test matching the wording or line count of a prompt or docs `.md` are now rejected, and a new commit-time check (`bin/check-md-contracts.sh`) verifies the machine-readable contracts those tests used to cover. Prompt files over 100 lines are now a warning only; the 200-line limit is still enforced.

### FEATURE: PR #3307 (2026-12-20)
Background: docs(#1940): define test layers TL3-TL5 by the environment a check re...
Changes: Test layers TL1–TL5 are now defined in rules/test.md: TL3–TL5 are chosen only by the environment a check needs.

### FEATURE: PR #3308 (2026-12-20)
Background: feat(#2020): require adoption conditions for items an LLM adds
Changes: Reviews and issue filing now drop items an LLM adds on its own unless they guard requested or working behaviour, have actually occurred, or reproduce with ordinary input. QCD-KPI reports the test-to-code line ratio of merged PRs.

### FEATURE: PR #3304 (2026-12-20)
Background: feat(#3056): add PM levels PML1/PML2, /pm-promote, and stop resolving...
Changes: A PM session now receives its full duties automatically after `/pm-init`, `/resume-session --from`, `/pm-promote`, losing PML2, `/clear` and compaction, with no command to run; `/clear` now carries the PM role and its pending messages over to the new session.;Resuming a PM session some other way than typing `/resume-session --from <session id>` now shows a note to type that command, so the PM role is not silently left behind.

### FEATURE: PR #3303 (2026-12-20)
Background: fix(#3193): keep review_tests fresh across a main merge and close sta...
Changes: Merging main into a branch no longer invalidates an already approved test review; only your own and hand-resolved changes count.;Deleting a test now requires the test review to be run again.;Sessions holding an older test-review record need to run /review-tests once before their next commit.

### FEATURE: PR #3311 (2026-12-21)
Background: fix(#3283): keep a PM session's /rename name and skip renaming when t...
Changes: A name you give a PM session with `/rename` now stays; when the PM retires, it is marked retired once and then left alone.;A temporary failure to read the home repo no longer changes session titles to the long `owner/repo#N` form.

### FEATURE: PR #3315 (2026-12-21)
Background: fix(#2935): always reach the approval sentinel after an artifact URL is shown
Changes: Fixed: after a plan or PR URL is shown, the approval dialog now follows without having to remind the session.

### FEATURE: PR #3316 (2026-12-21)
Background: fix(#3113): repair the main tests pinned in #3073 and remove their pins
Changes: Fixed: a commit run as `git -C` with an MSYS-style drive path is no longer approved while a tracked file has unstaged changes.

### FEATURE: PR #3323 (2026-12-21)
Background: fix(#3313): carry accepted review_tests HIGH gaps into the next revie...
Changes: review_tests no longer asks you to accept the same HIGH test gap again within one session.

### FEATURE: PR #3332 (2026-12-22)
Background: feat(#2831): file issues from the Bash tool only through /issue-create
Changes: Changed: Claude Code can no longer file task issues with a direct `gh issue create`, `glab issue create` or `gh api` call; it files them through `/issue-create`, which checks for duplicates and reviews the proposal first. Commands you run in your own terminal are not affected.

### FEATURE: PR #3335 (2026-12-22)
Background: fix(#2455): make find-tests-for-source --with-time fast on Windows
Changes: Fixed: `find-tests-for-source.sh --with-time` no longer takes minutes on Windows with a large test corpus, so it stops tying up the machine across parallel sessions and stays within the review-tests time limit.

### FEATURE: PR #3330 (2026-12-23)
Background: feat(#3328): revise QCD-KPI thresholds and ids, add daily series, tre...
Changes: QCD-KPI: SOFT is now WARN, ids are renamed (for example Q1 is now D-OIS), and a WARN left broken for more than 7 days is shown as HARD. `.env` override names change accordingly, and unknown old names are warned.;QCD-KPI: new `bin/qcd-kpi backfill`, `trend` and `report` commands, spike detection, and a daily `/qcd-kpi-report` for PML2 (time: `QCD_KPI_REPORT_TIME`).

### FEATURE: PR #3338 (2026-12-23)
Background: fix(#3229): require a passing reproduction run before release (PR 2/n)
Changes: A bug fix can be released only after its reproduction script exits 0 on the current code, or after you approve a waiver.;The release approval now shows how the reproduction run ended, including when you merge on the web.;On GitLab, an approved waiver is now written into the merge request description and accepted.

### FEATURE: PR #3336 (2026-12-24)
Background: feat(#3093): judge exceeds-budget from recent measurements and accept block rows by diff scope
Changes: A failing test that cannot be compared with the merge base is now auto-accepted only when your change does not reach it; otherwise you accept it with `WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED`, and the accept stays valid until the related diff changes. `WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED` is removed.

### FEATURE: PR #3339 (2026-12-24)
Background: fix(#2935): open the approval dialog right after the URL, and again after a rejection
Changes: Fixed: the release approval dialog no longer opens without the PR URL above it; the URL is shown only once the PM review and the audit have finished, and the dialog follows directly.;Changed: when you reject an approval dialog with a comment, the dialog opens again right after the answer, so you no longer have to type a reply first.;Changed: the release approval dialog shows the full PR URL instead of only the PR number.

### FEATURE: PR #3340 (2026-12-24)
Background: fix(#2826, #2567): avoid ENOBUFS and false partial in worktree-copy
Changes: Fixed: creating a worktree in a repository with many ignored files now copies `.env` and other included files instead of failing with ENOBUFS.;Fixed: the worktree copy no longer reports `partial` just because `.worktree-backup/` or nested worktrees were skipped.

### FEATURE: PR #3345 (2026-12-25)
Background: fix(#2508): skip temp-derived project directories in the stub session...
Changes: `codes` no longer slows down when many sessions run under the OS temp directory (for example by tests) have piled up: stub session cleanup skips their project directories, except the one of the folder being opened.

### FEATURE: PR #3348 (2026-12-25)
Background: fix(#2488): remove dead test debt ledger rows in the nightly audit
Changes: The test debt audit now removes ledger rows that no longer apply: `flaky` rows that passed 7 nights in a row, and rows whose test file no longer exists.

### FEATURE: PR #3351 (2026-12-26)
Background: feat(#2929): review only the delta from the second codex round on
Changes: #2929: from the second round on, codex reviews only what changed since the last reviewed version.;#2929: the codex reviewer can read and search the repository under review for context, and follows the newest Sol model at high effort automatically. A review that could not read what it needed falls back to the Claude reviewer instead of passing.;#2929: the `CODEX_MCP_FS` setting is gone; remove it from your `.env` if you set it.

### FEATURE: PR #3356 (2026-12-26)
Background: fix(#2286): keep the step F API response off the stage chain's stdout
Changes: Fixed: closing an issue no longer reports an error after Phase 1 has actually succeeded.

### FEATURE: PR #3359 (2026-12-26)
Background: fix(#3346): keep the audit's duration ledger out of the tests run-all...
Changes: Fixed: the test debt audit no longer reports false first-run failures for tests that measure durations themselves, and those tests no longer write into the audit's own duration records.

### FEATURE: PR #3362 (2026-12-26)
Background: fix(#3353): judge installer_rerun by how a file is deployed
Changes: Changed: after a merge, the "re-run the installer" notice now follows how each file is deployed instead of whether it sits under `install/`. Edits to docs, runtime data and already-symlinked files no longer ask for a rerun, adding or removing a deployed file elsewhere now does, and a change that cannot be judged asks for one.;Fixed: committing in a second repository during a multi-repository session is no longer blocked by checks belonging to the repository the session started in.

### FEATURE: PR #3354 (2026-12-26)
Background: feat(#2708): read issues in context when sweeping, and act only after approval
Changes: #2708: `/sweep-issues` now reads open issues against the current code, 60 per run by default (`--deep-count N`), and finds finished, obsolete, duplicate and slightly outdated ones. `--light` skips the reading, `--survey-only` stores candidates without asking, and `--dry-run` writes nothing.;#2708: `/sweep-issues` closes or edits an issue only after you approve it, once per category. This now includes meta parents whose sub-issues are all closed.;#2708: `/sweep-issues --deep` was removed and is now a usage error, and `/sweep` runs `sweep-issues` last.;#2708: `bash-guard` no longer allows a command automatically when an argument contains an unquoted `<` or `>`, such as `git log -1>x`.

### FEATURE: PR #3364 (2026-12-26)
Background: feat(#2763): rename colliding glossary terms, stop reading identifiers
Changes: Glossary terms `detail`, `intent`, `outline`, `meta` and `sentinel` are now `detail plan`, `intent plan`, `outline plan`, `meta issue` and `workflow sentinel`; the old words remain as short forms.;The glossary drift check no longer reports identifiers such as `sameContentHead` or `review-rounds` as misspelled terms.

### FEATURE: PR #3366 (2026-12-28)
Background: feat(#3118): bound the companion search and offer only related issues
Changes: #3118: `/clarify-intent` no longer offers companion issues that only share a word with your issue. Each question shows at most 3 candidates and has its own option to take none of them.;#3118: When several PMs are assigned to the issues of a session, you are asked only once which PM to contact.;#1682: The companion search of `/clarify-intent` now stops within about 95 seconds at worst, and says so when it could not check everything instead of showing no result.

### FEATURE: PR #3371 (2026-12-28)
Background: feat(#3337): shorten prompt files and review large diffs in file groups
Changes: Prompt files (`rules/`, `skills/`, `agents/`) are about 28% shorter, so sessions and subagents read less text for the same instructions.;Code and test reviews no longer skip the files past `CODEX_REVIEW_MAX_DIFF_LINES`: a large change is split into groups, and the limit now applies to one group. A single file above the limit is reported as not reviewed.;`rules/prompt.md` now limits a prompt line to 200 characters and one step or condition, and plan and code reviews check changed prompt files against it.

### FEATURE: PR #3375 (2026-12-29)
Background: fix(#3329): record issue filing approval from what the user typed or chose
Changes: Issue filing approval now survives messages from other sessions and background completion notices, and a written instruction to file an issue counts as approval.

### FEATURE: PR #3376 (2026-12-29)
Background: feat(#3372): install Node.js LTS and bash 4+ from the installer
Changes: The installer now installs Node.js LTS and makes it the default when npm is missing, instead of stopping and asking you to install it. If nvm or fnm was only just installed, restart the terminal and re-run the installer once. (#3372);On macOS and Linux the installer now installs bash 4 or later when the bash on PATH is older. (#3372)

### FEATURE: PR #3378 (2026-12-29)
Background: feat(#3373, #2777): review the Claude fallback in file groups and keep the ledger on partial reviews
Changes: #3373: When Codex is unavailable, the Claude fallback for code security and test reviews now reviews large changes in the same file groups as Codex.;#2777: A partial review with open concerns is no longer reported as approved, and its concerns are kept.

### FEATURE: PR #3379 (2026-12-29)
Background: fix(#3325): do not count changes brought in from main as this branch's changes
Changes: After you rebase or fast-forward a branch, the test, code and security reviews and the commit gate no longer treat the changes that came in from main as changes of your branch. When it cannot tell where a change came from, the change is still reviewed.

### FEATURE: PR #3381 (2026-12-30)
Background: feat(#3314, #2607, #2978): exclude main-origin glossary entries from ...
Changes: Glossary entries that come in from main are no longer inspected as changes of your branch, including during a merge.;A redefinition of a glossary term is now accepted when you approve the intent.;The WORKFLOW_GLOSSARY_ACCEPTED sentinel is removed. A grant held by a session in progress no longer takes effect: declare the term in the Glossary section of intent.md and approve the intent again.

### FEATURE: PR #3386 (2026-12-30)
Background: feat(#3326): show PM name and request summary in the session title
Changes: #3326: In VS Code, a session with no issue or PM now gets a short summary of your first request as its title, and session titles now also reach the Claude app. This relies on the model following an instruction, so a title can occasionally stay as it was.;#3326: `/resume-session --from` now carries over the title of the session it resumes.;#3326: A name given with `claude --bg --name` is no longer overwritten.

### FEATURE: PR #3384 (2026-12-30)
Background: feat(#2929, #3004): judge once whether a changed plan needs downstrea...
Changes: #2929: When a plan you already completed changes and is approved again, the workflow now checks once whether later plans, tests or code need a fix, and goes back to the right step if they do. Commits are blocked until this is settled.;#2929: You can settle or overrule that check with the `WORKFLOW_PLAN_IMPACT_USER_VERDICT` sentinel, which always asks for your permission.

### FEATURE: PR #3388 (2026-12-30)
Background: fix(#3109): report why codex failed and pause codex while its usage limit lasts
Changes: Codex reviews now report why codex failed. When the Codex usage limit is reached, reviews show the recovery time, fall back without launching codex, and return to it on their own (`bin/codex-usage-limit-clear` lifts the record early).

### FEATURE: PR #3390 (2026-12-30)
Background: feat(#3382): show the Final Report without a nudge and share one verbatim-display mechanism
Changes: #3382: The Final Report now appears without you having to ask for it.;#3382: Its headings stay in English while its text follows your conversation language.;#3382: Restart Claude Code and re-run the installer to apply this change.

### FEATURE: PR #3392 (2026-12-30)
Background: fix(#2488): keep .env settings out of the test children of the nightly audit
Changes: The nightly test debt audit no longer passes `.env` settings to the tests it runs, so it stops recording failures that happen only under the audit.

### FEATURE: PR #3393 (2026-12-31)
Background: feat(#3380): start workflow and PM sessions from the CLI with wf-spawn and pm-spawn
Changes: #3380: Start a workflow or PM session in the background with `wf-spawn 12` or `pm-spawn ops 12` in a terminal, or `/wf-spawn` and `/pm-spawn` inside a session.;#3380: Set the model and effort of these sessions in `.env` with `WORKFLOW_SESSION_MODEL`, `WORKFLOW_SESSION_EFFORT`, `PM_SESSION_MODEL` and `PM_SESSION_EFFORT`.;#3380: Re-run the installer to get the new commands. See `docs/session-spawn.md`.

### FEATURE: PR #3397 (2026-12-31)
Background: fix(#2960): offer flat in /migrate-tests and rank layouts by fit
Changes: #2960: `/migrate-tests` now also offers the `flat` layout when tests sit directly under `tests/`, recommends the layout that leaves the fewest tests unplaced, and shows the unplaced tests for each choice. Folders that hold only the parts of a test suite are no longer proposed as categories.

### FEATURE: PR #3400 (2026-12-31)
Background: feat(#3396): name sessions from the first request outside VS Code
Changes: Sessions in Claude Desktop and in a terminal are now named after a summary of your first request, as in VS Code; in a terminal the name appears one prompt later.;A session started by `wf-spawn` or `pm-spawn` is renamed once work begins: find it by the issue number or PM name.

### FEATURE: PR #3395 (2026-12-31)
Background: feat(#2944, #3290): PM dashboard, session watch and migration target ...
Changes: A PM session can show a dashboard of its issues: one table per wave with the live status of each issue.;A PM session is told when one of its workflow sessions has had no activity for an hour, or when the issues a session waits on are closed.;A PM session now also hears about a merged PR whose issue stays open, and can check which PR delivered an issue and which tasks are left.;`/issue-close-migrated` and `/sweep-issues` refuse to move ordinary work into a meta issue and list the open sub-issues to choose from.;A defect that was hit again can be reported on its existing issue and counted, instead of being filed twice.

### FEATURE: PR #3401 (2027-01-01)
Background: feat(#3383): run cron jobs only on the repo primary host
Changes: The nightly jobs are now called cron jobs and run on only one PC per repo, the `repo primary host`. Run `/pm-promote` on another PC to move them.;`CRON_JOBS_SCHEDULE` sets one or two times a day (default `3:00; 15:00`).;`RUN_QCD_KPI` and `RUN_AUDIT_TEST_DEBT` take `auto`, `on` or `off`. `AUDIT_TEST_DEBT_SCHEDULE` is no longer read: set the new keys in `.env` and re-run the installer.;`uninstall.ps1` and `uninstall.sh` remove the timer of the cron jobs from a PC.;Every PM session and `/issue-create` now show the latest D-OIS, the number of open issues.;`NIGHTLY_JOBS_NODE` and `NIGHTLY_JOBS_BASH` are renamed `CRON_JOBS_NODE` and `CRON_JOBS_BASH`; the former names are no longer read.

### FEATURE: PR #3411 (2027-01-02)
Background: feat(#3085): report commit-blocking violations when a step ends
Changes: #3085: What would block a commit is now reported earlier: when writing tests or code ends, and before the docs review. All violations are listed at once, so finished reviews and tests are redone less often.;#3085: When such a report stops the work, you can approve going on in a permission dialog. The commit itself still stops until the violation is fixed.;#3085: When a check fails on a branch that is behind the default branch, the message now says so.

### FEATURE: PR #3413 (2027-01-02)
Background: fix(#3326): refresh session titles composed by the hook
Changes: #3326: The session title now follows a later change of the PM name or issue even when the model had set the same title again. To go back to an earlier automatic title and keep it, type it with `/rename`; a title equal to the current automatic one always stays automatic.

### FEATURE: PR #3412 (2027-01-02)
Background: feat(#2101): measure worker loops and shorten the writers' reading
Changes: The test-writing and code-writing subagents now read only the parts of files they need and are told the edit limits when they start, to keep their loops shorter.;New command `bin/measure-worker-loop` reports how long subagent loops are, why, and the token consumption per merged PR.

### FEATURE: PR #3415 (2027-01-02)
Background: feat(#3342): review issue filings by a PM or another Anthropic model
Changes: #3342: `/issue-create` works without codex. Your PM reviews the filing (it waits up to 10 minutes for the answer); otherwise a Claude model different from the one filing does.;#3342: When no review can be completed, `/issue-create` asks whether to file without a review instead of stopping.;#3342: The `ISSUE_VERDICT_WEB_SEARCH` setting is removed; a leftover line in `.env` is ignored.
