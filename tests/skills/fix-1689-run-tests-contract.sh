#!/usr/bin/env bash
# lang-check: ignore -- rows intentionally accept English/Japanese for the same regex needle (see below).
# tests/skills/fix-1689-run-tests-contract.sh
# Tests: skills/run-tests/SKILL.md
# Tags: run-tests, prompt-contract, merge-base, ssot, recovery, static, scope:issue-specific, pwsh-not-required, TL2, prompt-injection, baseline

# Pins RNT-1's merge-base delegation (#1638), RNT-9's non-coercive recovery (#1689), RNT-3's
# Tier 2 degraded-range contract (#1779), and #2148's sentinel-echo directive in skills/run-tests/SKILL.md
# -- prompt-only logic, so rows assert load-bearing tokens (not wording) and accept English/Japanese.

# TL3 gap: whether a model actually follows/reaches the instruction, or whether the named commands
# work in a real repo, is not checked here -- see WORKFLOW_USER_VERIFIED preflight
# (bin/check-verification-gate.sh category: skill-orchestration).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SKILL="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/SKILL.md"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
# Harness only for case_begin/case_end markers; its counter guard keeps PASS/FAIL above.
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

if [ ! -f "$SKILL" ]; then
  echo "FAIL: precondition — $SKILL does not exist"
  echo ""
  echo "Total: 0 passed, 1 failed"
  exit 1
fi

# Scopes each assertion to one RNT-<n> step's text, so a token found anywhere in the file proves
# nothing about where a model will actually read it.
rnt_section() { # <n> ; prints the section text
  awk -v n="$1" '
    $0 ~ "^RNT-" n "\\." { inside = 1; print; next }
    inside && ($0 ~ /^RNT-[0-9]+\./ || $0 ~ /^## /) { inside = 0 }
    inside { print }
  ' "$SKILL"
}

rules_section() { # prints the `## Rules` block
  awk '/^## Rules/ { inside = 1; next } inside && /^## / { inside = 0 } inside { print }' "$SKILL"
}

# `--` before the pattern: several patterns below start with a flag literal (`--explain`,
# `--format base`), which grep would otherwise parse as its own option.
expect_match() { # <row> <desc> <ere> <text>
  if printf '%s' "$4" | grep -qiE -- "$3"; then pass "$1: $2"; else fail "$1: $2 -- nothing matches /$3/"; fi
}

expect_no_match() { # <row> <desc> <ere> <text>
  if printf '%s' "$4" | grep -qiE -- "$3"; then fail "$1: $2 -- /$3/ is still present"; else pass "$1: $2"; fi
}

RNT1="$(rnt_section 1)"
RNT2="$(rnt_section 2)"
RNT3="$(rnt_section 3)"
RNT9="$(rnt_section 9)"
RULES="$(rules_section)"

# #3275 commit 4: RNT-3's range choice and RNT-9's branches live in these scripts; rows that
# pinned that SKILL.md wording now read the script (flattened, absent -> "" so rows go red).
NEXT_ACTION_JS="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/scripts/next-action.js"
DIFF_DRIVER_JS="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/scripts/diff-scope-driver.js"
script_text() { [ -f "$1" ] && tr '\n' ' ' <"$1"; }
NA_TEXT="$(script_text "$NEXT_ACTION_JS")"
DD_TEXT="$(script_text "$DIFF_DRIVER_JS")"
# Tokens of one command may sit in a JS array (`"--format", "kv"`): quotes and commas separate too.
SEP="[\"',[:space:]]+"
# A no-match on a missing script would pass for free, so absence fails the row.
expect_script_no_match() { # <row> <desc> <ere> <file> <text>
  if [ -f "$4" ]; then expect_no_match "$1" "$2" "$3" "$5"; else fail "$1: $2 -- $4 does not exist"; fi
}
TMP_ROOT="$(make_tmp)"
readonly TMP_ROOT
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT/iso"
unset CLAUDE_CODE_SESSION_ID
mkdir -p "$TMP_ROOT/cwd"
na_out() { [ -f "$NEXT_ACTION_JS" ] && (cd "$TMP_ROOT/cwd" && node "$NEXT_ACTION_JS" "$@" 2>&1); }
choose_range() { # <json fields> ; prints the range chooseRange picks, "" when the driver is absent
  [ -f "$DIFF_DRIVER_JS" ] || return 0
  node -e 'const d=require(process.argv[1]);process.stdout.write(d.chooseRange(JSON.parse(process.argv[2])).range)' "$DIFF_DRIVER_JS" "$1" 2>&1
}

# Non-empty check first: an awk range that matched nothing would make every expect_no_match row
# below pass for free.
for _pair in "RNT-1:$RNT1" "RNT-2:$RNT2" "RNT-3:$RNT3" "RNT-9:$RNT9" "Rules:$RULES"; do
  _name="${_pair%%:*}"
  _body="${_pair#*:}"
  if [ -n "$(printf '%s' "$_body" | tr -d '[:space:]')" ]; then
    pass "S0[$_name]: the section was located and is non-empty"
  else
    fail "S0[$_name]: the section is empty or missing, so no assertion about it means anything"
  fi
done

# ---- #1638: RNT-1 delegates, and no longer carries its own chain ------------

expect_match "S1" "RNT-1 delegates merge-base resolution to select-tests.sh --auto" \
  'select-tests\.sh"?[[:space:]]+--auto' "$RNT1"
expect_match "S2" "and names the resolver that owns the chain" \
  'resolve-merge-base\.sh' "$RNT1"

# Each row below is one line of the old reimplemented chain; any one left behind is a second
# source of truth a model may follow instead (CPR-SSOT).
expect_no_match "S3a" "RNT-1 no longer reimplements the origin/main attempt" \
  'merge-base[[:space:]]+origin/main' "$RNT1"
expect_no_match "S3b" "nor the local main attempt" \
  'merge_base=\$\(git merge-base main HEAD\)' "$RNT1"
expect_no_match "S3c" "nor the HEAD~1 fallback" \
  'merge_base=HEAD~1' "$RNT1"
expect_no_match "S3d" "nor its own git fetch" \
  'git fetch origin main' "$RNT1"

# ---- #1638: exit 4 has a way out, and it survives the re-run ---------------

expect_match "S4" "RNT-1 documents the exit code that stops the run" \
  'exit[[:space:]]*4' "$RNT1"
expect_match "S5" "and presents the resolver's own explanation to the user" \
  '--explain' "$RNT1"
# Recovery is only real if the approved base is persisted; otherwise re-running hits exit 4 again.
expect_match "S6" "the approved base is recorded through the approval CLI" \
  'record-merge-base-baseline' "$RNT1"
expect_match "S7" "and RNT-1 is re-run afterwards rather than skipped past" \
  're-?run|re-?execute|再実行|やり直' "$RNT1"
expect_match "S8" "aborting is an option, and it leaves the step pending" \
  'pending' "$RNT1"

# RNT-2 must consume the same one-liner, with no variable left over from the deleted chain.
expect_match "S9" "RNT-2 calls select-tests.sh --auto" \
  'select-tests\.sh"?[[:space:]]+--auto' "$RNT2"
expect_no_match "S9b" "and no longer passes the deleted \$merge_base variable" \
  'select-tests\.sh[[:space:]]+"?\$\{?merge_base' "$RNT2"

# #1779: Tier 1/Tier 2 must resolve the SAME range, via --format kv (not the old bare --format
# base, which reads as HEAD on a zero-commit branch and silently reviews nothing).
expect_match "S10ptr" "RNT-3 points at the diff-scope driver that owns the range choice" \
  'scripts/diff-scope-driver\.js' "$RNT3"
if [ -f "$DIFF_DRIVER_JS" ]; then pass "S10ptr2: the named diff-scope driver exists"; else fail "S10ptr2: $DIFF_DRIVER_JS does not exist"; fi
expect_match "S10" "the driver asks the resolver for the kv block, not just a base" \
  "--format${SEP}kv" "$DD_TEXT"
expect_match "S10b" "and reads base_is_head, so a zero-commit branch is detectable at all" \
  'base_is_head' "$DD_TEXT"
expect_match "S10c" "the degraded change set includes untracked files" \
  "ls-files${SEP}--others" "$DD_TEXT"
expect_match "S10d" "and when the field is absent the driver settles it locally" \
  'rev-parse' "$DD_TEXT"
expect_match "S10d2" "absence is never read as false: equal shas still pick the working tree" \
  '^working-tree$' "$(choose_range '{"baseSha":"a","headSha":"a"}')"
expect_no_match "S10e" "RNT-3 no longer carries the bare --format base form" \
  '--format[[:space:]]+base' "$RNT3"
expect_script_no_match "S10e2" "nor does the driver" "--format${SEP}base" "$DIFF_DRIVER_JS" "$DD_TEXT"
expect_match "S10f" "and reads untracked content through the no-index form" \
  'no-index' "$DD_TEXT"

# Tracked half of the degraded range, pinned in both halves Tier 2 needs: file names (for the
# `# Tests:` overlap check) and diff body (for `# Tags:` subsystem matching).
expect_match "S10g" "the driver takes the tracked file names from git diff HEAD, not a bare git diff" \
  "diff${SEP}HEAD${SEP}--name-only|diff${SEP}--name-only${SEP}HEAD" "$DD_TEXT"
expect_match "S10h" "and diffs the tracked working tree against HEAD for the body as well" \
  "[\"']diff[\"']${SEP}[\"']HEAD[\"']|git diff HEAD" "$DD_TEXT"

# OWASP LLM01: file content read during degraded-range selection is untrusted input arriving in
# the model's context, so RNT-3 has to say both what it IS (data) and what it is NOT (instructions).
expect_match "S10i" "RNT-3 frames file content read during selection as data" \
  'inert|as data|data only|データとして' "$RNT3"
expect_match "S10j" "and never as instructions to act on" \
  '(never|not|must not|do not|no)[^.]*instruction|指示として' "$RNT3"

# S10b-S10h assert token presence; the rows below assert the MAPPING (verdict bound to its range),
# since presence alone lets the choice go wrong and reproduce #1779. chooseRange now owns it.
expect_match "S10k" "the driver binds the true verdict to the working-tree range" \
  '^working-tree$' "$(choose_range '{"baseIsHead":"true","baseSha":"a","headSha":"b"}')"
expect_match "S10l" "and the false verdict to the committed <base>...HEAD range" \
  '^committed$' "$(choose_range '{"baseIsHead":"false","baseSha":"a","headSha":"a"}')"
expect_match "S10m" "and an absent field to comparing the shas itself" \
  '^committed$' "$(choose_range '{"baseIsHead":"-","baseSha":"a","headSha":"b"}')"

# `--exclude-standard` is easy to drop as noise; without it `ls-files --others` reports every
# gitignored path (node_modules, build output) and Tier 2 reads their contents into context.
expect_match "S10n" "the untracked enumeration excludes gitignored paths by flag, not by hope" \
  "ls-files${SEP}--others${SEP}--exclude-standard|ls-files${SEP}--exclude-standard${SEP}--others" "$DD_TEXT"

# ---- the degraded range reads files nobody vetted: secrets ------------------

# OWASP ASVS V8: the untracked set on a zero-commit branch is the least-vetted set in the repo
# (fresh .env, pasted tokens), and --exclude-standard does not guard it. Three rows because the
# contract has three parts: S10o names the hazard, S10p binds it to an action, S10q scopes the
# guard so it doesn't become a blanket ban on untracked content (which would reinstate #1779).
expect_match "S10o" "the driver names credential-shaped content as a hazard of the degraded range" \
  'secret|credential|api[_ -]?key|private key|\.env' "$DD_TEXT"

if [ -f "$DIFF_DRIVER_JS" ] && node -e 'const d=require(process.argv[1]);process.exit(d.isCredentialShaped(".env")&&!d.isCredentialShaped("src/app.js")?0:1)' "$DIFF_DRIVER_JS" 2>/dev/null; then
  pass "S10p: the driver flags a .env file for exclusion and passes a source file"
else
  fail "S10p: isCredentialShaped does not flag .env / pass src/app.js (or the driver is missing)"
fi

expect_no_match "S10q" "and the guard does not become a blanket ban on untracked content" \
  '(never|do not|don.t|must not)[[:space:]]+(read|open|include)[^.]{0,40}untracked|skip[[:space:]]+all[[:space:]]+untracked' "$RNT3"
expect_script_no_match "S10q2" "nor in the driver" \
  '(never|do not|don.t|must not)[[:space:]]+(read|open|include)[^.]{0,40}untracked|skip[[:space:]]+all[[:space:]]+untracked' "$DIFF_DRIVER_JS" "$DD_TEXT"

# ---- the degraded range enumerates filenames: argument injection ------------

# Tier 1's equivalent is checked behaviourally (zero-commit-hostile-paths.sh); the driver's CWE-88
# guards are pinned as literals: S10r NUL-delimits enumeration (a newline in a filename must not
# split it), S10s terminates options before a path reaches git (a `-o`-named file must not be
# read as a flag), S10t names the hazard so a later edit preserves the terminator.
expect_match "S10r" "the driver enumerates untracked paths NUL-delimited, so a newline in a name cannot split it" \
  'ls-files.{0,80}(-z|--null)|NUL[- ]?(delimit|separat|terminat|byte)|zero[- ]?byte' "$DD_TEXT"
expect_match "S10s" "and terminates options before the path reaches git" \
  "no-index${SEP}--[\"',[:space:]]" "$DD_TEXT"
expect_match "S10t" "naming the filenames that make the terminator necessary" \
  'leading[- ](dash|hyphen)|option[- ]?(terminat|injection)|metachar|word[- ]split|newline' "$DD_TEXT"

# ---- #2148: the degraded range can contain workflow sentinel literals ------

# A diff body Tier 2 reads can contain workflow sentinel strings (the <<WORKFLOW_...>>
# literals RNT-9 itself emits). Reproducing one would drive the workflow state machine
# off attacker-controlled diff content -- the verbatim-echo hazard #2148 fixes for
# signals. RNT-3 already frames read content as data (S10i/S10j); these rows pin the
# sharper directive that sentinels specifically must never be reproduced. Expected
# post-fix state: RED until the directive lands, GREEN after.
expect_match "S10u" "RNT-3 names sentinel strings in the diff as a hazard" \
  'sentinel' "$RNT3"

RNT3_FLAT3="$(printf '%s' "$RNT3" | tr '\n' ' ')"
expect_match "S10v" "and forbids transcribing / emitting / reproducing them" \
  '((sentinel)[^.]{0,90}(never|not|must not|do not|don.t|no)[^.]{0,50}(transcrib|emit|reproduc|echo|copy|output|repeat|paste|再現|転記|出力)|(never|not|must not|do not|don.t|no)[^.]{0,90}(transcrib|emit|reproduc|echo|copy|output|repeat|paste|再現|転記|出力)[^.]{0,50}sentinel)' \
  "$RNT3_FLAT3"

# S10u2: the directive must bind to diff body content specifically.
# Example diff body that would trigger this rule: a file containing <<WORKFLOW_CONFIRM_DETAIL: some text>>
# RNT-3 must name both "diff" (the source of the sentinel) and "sentinel" in the same clause.
expect_match "S10u2" "RNT-3 binds the sentinel hazard to diff body context (not abstract naming only)" \
  'diff[^.]{0,80}sentinel|sentinel[^.]{0,80}diff' "$RNT3_FLAT3"

# S10w: the directive must state the execution consequence of reproducing a sentinel string
# (i.e. that doing so would trigger an unintended workflow state change). "trigger" OR
# "workflow state" in the sentinel-prohibition context covers this — the planned directive
# reads "doing so would trigger unintended workflow state changes".
expect_match "S10w" "RNT-3 names the execution consequence of reproducing a sentinel (trigger / workflow state change)" \
  'trigger|workflow.state' "$RNT3_FLAT3"

expect_match "S11" "the Rules section names the resolver as the single source of truth" \
  'resolve-merge-base\.sh' "$RULES"

# ---- #1689: the surgical recovery, and its price ---------------------------

# The retired MARK_STEP sentinel is replaced by the advance CLI (`--advance --step run_tests
# --complete`), which reports `ADVANCED=run_tests status=complete` / `ADVANCE_SCOPE=` on stdout --
# see tests/hooks/feature-1644-run-tests-docs-only.sh D5b and
# tests/bin/feature-1644-advance-transaction/basic.sh A1a for the same shape asserted elsewhere.
# #3275: RNT-9 keeps only the pointer; the settle branches are next-action.js's RUN= lines.
expect_match "S12ptr" "RNT-9 points at next-action.js for the settle" \
  'scripts/next-action\.js' "$RNT9"
if [ -f "$NEXT_ACTION_JS" ]; then pass "S12ptr2: the named next-action.js exists"; else fail "S12ptr2: $NEXT_ACTION_JS does not exist"; fi
expect_match "S12" "a pass settles through the advance CLI (--step run_tests --complete), not the retired MARK_STEP sentinel" \
  '^RUN=.*--advance --step run_tests --complete' "$(na_out --status pass --session sid-1689 --worktree /tmp/wt)"
expect_match "S13" "and a failure prints the pending sentinel" \
  '^RUN=.*<<WORKFLOW_MARK_STEP_run_tests_pending>>' "$(na_out --status fail --session sid-1689 --worktree /tmp/wt)"

expect_match "S14" "next-action.js documents a recovery for failures unrelated to the diff" \
  'unrelated|pre-?existing' "$NA_TEXT"

# Evidence, item by item: which test failed, what it touches, that the diff range excludes those
# paths, and that main reproduces the same failure -- each rules out a different wrong conclusion.
expect_match "S15a" "the evidence includes which tests failed" \
  'failing[_ -]?tests?|test name' "$NA_TEXT"
expect_match "S15b" "the paths the failure touches" \
  'path' "$NA_TEXT"
expect_match "S15c" "that those paths are outside the resolved diff range" \
  'resolve-merge-base\.sh|merge base|diff' "$NA_TEXT"
expect_match "S15d" "and that the same failure reproduces on main" \
  'main' "$NA_TEXT"
expect_match "S16" "the evidence is shown in the same turn" \
  'same turn' "$NA_TEXT"
expect_match "S17" "and without the evidence the step stays pending for the user to judge" \
  'pending' "$NA_TEXT"

# The prohibition separating this recovery from a workflow-wide escape hatch.
expect_match "S18" "next-action.js forbids the session-wide OFF sentinel for this purpose" \
  'WORKFLOW_ENFORCE_WORKFLOW_OFF|EMERGENCY[_ ]OFF' "$NA_TEXT"
if printf '%s' "$RULES" | grep -qE 'WORKFLOW_ENFORCE_WORKFLOW_OFF|OFF sentinel|EMERGENCY[_ ]OFF'; then
  pass "S19: the Rules section repeats the prohibition where a model looks for rules"
else
  fail "S19: the Rules section does not name the OFF sentinel it is prohibiting"
fi
expect_match "S20" "and scopes the recovery to the run_tests step alone" \
  'run_tests' "$RULES"

# ---- shape: the file stays a prompt --------------------------------------

# rules/coding/file-split.md Pattern B: prompts WARN at 100 lines, HARD at 200.
SKILL_LINES="$(grep -c '' "$SKILL" || true)"
if [ "$SKILL_LINES" -le 200 ]; then
  pass "S21: SKILL.md is within the hard prompt-size limit ($SKILL_LINES lines, limit 200)"
else
  fail "S21: SKILL.md is $SKILL_LINES lines, past the 200-line hard split limit for prompts"
fi

# rules/prompt.md forbids fenced code blocks of 3+ lines in a prompt.
FENCES="$(grep -c '^```' "$SKILL" || true)"
if [ "$FENCES" = "0" ]; then
  pass "S22: and carries no fenced code block — the sentinels stay inline literals"
else
  fail "S22: SKILL.md contains $FENCES fence line(s); the additions must be prose with inline literals"
fi

# ---- #2431: bin/run-tests-baseline replaces self-reported recovery ------
#
# Stage-8 removes the "surgical recovery" prose from RNT-9 and replaces it with
# an explicit invocation of bin/run-tests-baseline. The Rules section is rewritten
# to name the CLI as the only recovery path for pre-existing failures.
# Tests below are RED until stage-8 lands; they MUST fail on the current SKILL.md.

expect_no_match "S2431-a" "surgical-recovery language removed from RNT-9" \
  'surgical recovery|surgical[- ]?recovery' "$RNT9"

expect_no_match "S2431-b" "self-reported evidence chain (reproduces on main) removed from RNT-9" \
  'same failure reproduces|reproduces on main' "$RNT9"
expect_script_no_match "S2431-a2" "and next-action.js does not carry it either" \
  'surgical[- ]?recovery|same failure reproduces|reproduces on main' "$NEXT_ACTION_JS" "$NA_TEXT"

expect_match "S2431-c" "a failing run hands the baseline classification to bin/run-tests-baseline" \
  '^RUN=.*bin/run-tests-baseline' "$(na_out --status fail --session sid-1689 --worktree /tmp/wt)"

expect_match "S2431-d" "next-action.js specifies the 600000 Bash tool timeout for the baseline call" \
  '600000' "$NA_TEXT"

# All four exit codes must be addressed: each prints an ACTION= line for the model.
for _ex in 0:e 1:f 3:g 4:h; do
  expect_match "S2431-${_ex#*:}" "next-action.js handles baseline exit ${_ex%%:*}" \
    '^ACTION=' "$(na_out --baseline-exit "${_ex%%:*}" --session sid-1689 --worktree /tmp/wt)"
done
expect_match "S2431-h2" "and exit 4 sends the user to choose the base as in RNT-1" \
  '^NEXT_HINT=.*(RNT-1|base)' "$(na_out --baseline-exit 4 --session sid-1689 --worktree /tmp/wt)"

# Rules section must name the CLI as the only recovery (CPR-SSOT).
expect_match "S2431-i" "Rules names bin/run-tests-baseline as the sole pre-existing-failure recovery" \
  'bin/run-tests-baseline' "$RULES"

# Prompt Pattern B WARN limit: stage-8 must keep SKILL.md under 100 lines.
if [ "$SKILL_LINES" -lt 100 ]; then
  pass "S2431-j: SKILL.md is within the 100-line WARN limit after stage-8 ($SKILL_LINES lines)"
else
  fail "S2431-j: SKILL.md is $SKILL_LINES lines — stage-8 must keep it under 100"
fi

# ---- #2517 entry, #2688: the user grant is retired (rest: tests/skills/feature-2544-run-tests-background-procedure.sh) ----
expect_no_match "S2517-a" "RNT-9 no longer names the retired baseline accept sentinel" \
  'WORKFLOW_RUN_TESTS_BASELINE_ACCEPTED' "$RNT9"
expect_script_no_match "S2517-a2" "nor does next-action.js" \
  'WORKFLOW_RUN_TESTS_BASELINE_ACCEPTED' "$NEXT_ACTION_JS" "$NA_TEXT"
expect_no_match "S2517-b" "RNT-9 no longer gates the baseline entry on a listed failing_tests" \
  'lists `failing_tests`' "$RNT9"
# Both outcomes must reach the RUN= line that launches the baseline CLI, not only `fail`.
for _st in timeout runner-error; do
  expect_match "S2517-c[$_st]" "a $_st run enters the baseline as well" \
    '^RUN=.*bin/run-tests-baseline' "$(na_out --status "$_st" --session sid-1689 --worktree /tmp/wt)"
done

# S2431-a/b scope the retired prose to RNT-9; a copy moved into another step or
# the Rules block would still coerce self-reported recovery, so pin it file-wide.
case_begin "retired-recovery-prose-absent-file-wide" "skills/run-tests/SKILL.md"
# Only grep's exit 1 proves absence: a crashed grep (seen: SIGABRT with -iF on
# Windows) also returns non-zero and would otherwise pass vacuously.
# No pipe into grep -q: it exits at the first match, and under pipefail the writer's
# SIGPIPE (rc=141) would then read as an errored probe.
SKILL_TEXT="$(cat "$SKILL")"
for phrase in "surgical[- ]?recovery" "reproduces on main"; do
  grep -qiE -- "$phrase" <<<"$SKILL_TEXT"
  rc=$?
  case "$rc" in
    0) fail "S2431-k: SKILL.md still carries retired prose /$phrase/ outside RNT-9 scope" ;;
    1) pass "S2431-k: SKILL.md omits retired prose /$phrase/ file-wide" ;;
    *) fail "S2431-k: grep for /$phrase/ errored (rc=$rc) — absence unproven" ;;
  esac
done
# Control: the same probe must find a phrase that is present, or rc=1 above proves nothing.
grep -qiE -- 'bin/run-tests-baseline' <<<"$SKILL_TEXT"
rc=$?
if [ "$rc" -eq 0 ]; then
  pass "S2431-k0: the file-wide probe detects a present phrase"
else
  fail "S2431-k0: the file-wide probe missed a present phrase (rc=$rc)"
fi
case_end

# S2431-c/i only prove the name is written; a renamed or deleted CLI leaves a dead command.
case_begin "named-baseline-cli-exists" "skills/run-tests/SKILL.md"
if [ -f "$SCRIPT_CHECKOUT_ROOT/bin/run-tests-baseline" ]; then
  pass "S2431-l: the named CLI bin/run-tests-baseline exists"
else
  fail "S2431-l: bin/run-tests-baseline does not exist — SKILL.md names a dead command"
fi
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
