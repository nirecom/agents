#!/usr/bin/env bash
# tests/bin/refactor-1581-run-tl3.sh
# Tests: bin/select-tests.sh, .env.example, tests/hooks/TL3-hook-clearance-token-write.sh, tests/hooks/TL3-hook-forge-target-ownership.sh, tests/hooks/TL3-hook-post-compact.sh, tests/hooks/TL3-hook-session-start.sh, tests/hooks/TL3-hook-stop-confirm-plan-guard.sh, tests/hooks/TL3-hook-stop-verbatim-display-guard.sh, tests/hooks/TL3-hook-subagent-start.sh, tests/hooks/TL3-hook-workflow-mark.sh
# Tags: test-selection, tl3-toggle, run-tl3, scope:issue-specific
#
# TL3 gap: actual get-config-var/.env invocation and AGENTS_MAIN_ROOT≠SCRIPT_CHECKOUT_ROOT
# behavior only testable in a real run-tests session. Mitigation: pwsh-required gate.
# Issue #1581: RUN_E2E→RUN_TL3 rename; #1689: TL3 skipped for empty/docs-only diffs;
# #3333: a code diff adds only the TL3 tests it can break.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SELECT_SH="${SCRIPT_CHECKOUT_ROOT}/bin/select-tests.sh"
ENV_EXAMPLE="${SCRIPT_CHECKOUT_ROOT}/.env.example"

# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPDIR_BASE="$(make_tmp)"
readonly TMPDIR_BASE
mkdir -p "$TMPDIR_BASE/no-env"
trap 'rm -rf "$TMPDIR_BASE"' EXIT
harness_isolate "$TMPDIR_BASE/iso"

SETTINGS='{"tests":{"dir":"tests","categorization":"by-target","categories":[{"dir":"bin","covers":["bin"]},{"dir":"hooks","covers":["hooks"]}],"supportDirs":["lib"],"testHarness":"off","caseMarker":"off"}}'

# tl3_fixture <repo> <test-rel> <declared-target> — an empty TL3 test declaring one target.
tl3_fixture() {
    mkdir -p "$1/$(dirname "$2")"
    printf '#!/usr/bin/env bash\n# Tests: %s\n# Tags: TL3\n' "$3" > "$1/$2"
}

# Build a temp git repo: base commit + HEAD commit touching given paths. The base holds three TL3 tests
# and an archived one, so what a case reads back depends on the diff alone, never on this repo's tests.
make_repo() {
    local repo="$1"; shift
    mkdir -p "$repo/bin" "$repo/docs" "$repo/hooks"
    git -C "$repo" init -q
    git -C "$repo" config user.email "test@example.com"
    git -C "$repo" config user.name  "Test"
    printf '%s\n' "$SETTINGS" > "$repo/.agents.json"
    : > "$repo/docs/history.md"
    : > "$repo/bin/unrelated.sh"
    : > "$repo/bin/somefile.sh"
    : > "$repo/hooks/workflow-mark.js"
    : > "$repo/hooks/other.js"
    tl3_fixture "$repo" tests/bin/TL3-first.sh bin/somefile.sh
    tl3_fixture "$repo" tests/bin/TL3-second.sh hooks/other.js
    tl3_fixture "$repo" tests/hooks/TL3-hook-workflow-mark.sh hooks/workflow-mark.js
    tl3_fixture "$repo" tests/_archive/TL3-archived.sh bin/somefile.sh
    git -C "$repo" add -A
    git -C "$repo" -c core.hooksPath= commit -q -m "base"
    git -C "$repo" branch -f base HEAD
    for f in "$@"; do
        mkdir -p "$repo/$(dirname "$f")"
        echo "# change" >> "$repo/$f"
    done
    git -C "$repo" add -A
    git -C "$repo" -c core.hooksPath= commit -q -m "head" --allow-empty
}

# expect_tl3 <case> <RUN_TL3|unset> <changed-path> <want> — the selector exits 0 and lists exactly the
# TL3 files in <want> (sorted names, each followed by a space; a repeated line shows up twice).
# The exit code matters: a selector that stops early also lists nothing.
expect_tl3() {
    local name="$1" toggle="$2" want="$4" repo="$TMPDIR_BASE/$1" out rc=0 got
    make_repo "$repo" "$3"
    # run_with_timeout is a shell function: RUN_TL3 is set or unset in the subshell, not via `env`.
    # The empty main root keeps the developer's own .env out of the default.
    out="$(
        cd "$repo" && export AGENTS_MAIN_ROOT="$TMPDIR_BASE/no-env" || exit 1
        if [ "$toggle" = unset ]; then unset RUN_TL3; else export RUN_TL3="$toggle"; fi
        run_with_timeout 120 bash "$SELECT_SH" base 2>/dev/null
    )" || rc=$?
    got="$(printf '%s\n' "$out" | sed -n 's|.*/\(TL3-[^/]*\)$|\1|p' | LC_ALL=C sort | tr '\n' ' ')"
    if [ "$rc" -eq 0 ] && [ "$got" = "$want" ]; then
        pass "$name: RUN_TL3=$toggle, $3 changed -> TL3 [$want]"
    else
        fail "$name: RUN_TL3=$toggle, $3 changed -> want TL3 [$want], got [$got] (exit $rc)
--- output ---
$out"
    fi
}

# C1a (#1689): a docs-only diff breaks no hook, shell or installer, so it pays for no TL3.
test_C1a_tl3_on_docs_only_absent() {
    expect_tl3 C1a_tl3_on_docs_only_absent on docs/history.md ""
}

# C1b: the other half — a code diff gets the TL3 that declares the changed file, and no other.
test_C1b_tl3_on_code_diff_adds_the_related_tl3() {
    expect_tl3 C1b_tl3_on_code_diff_adds_the_related_tl3 on bin/somefile.sh "TL3-first.sh "
}

# C2, C3: the diff is one C1b selects for, so only the toggle can keep the TL3 out.
test_C2_tl3_off_absent() {
    expect_tl3 C2_tl3_off_absent off bin/somefile.sh ""
}

test_C3_tl3_unset_absent() {
    expect_tl3 C3_tl3_unset_absent unset bin/somefile.sh ""
}

# C_new (#3333): a code diff no TL3 depends on adds none. Before #3333 it added every TL3.
test_Cnew_tl3_on_unrelated_code_diff_absent() {
    expect_tl3 Cnew_tl3_on_unrelated_code_diff_absent on bin/unrelated.sh ""
}

# C4: RUN_TL3=1 (numeric on) is treated as ON.
# Note: true/off normalization is delegated to get-config-var; this test exercises
# the numeric alias only. Other truthy variants (true, yes) are out of scope here.
test_C4_tl3_numeric_on() {
    expect_tl3 C4_tl3_numeric_on 1 bin/somefile.sh "TL3-first.sh "
}

# C5: hooks/workflow-mark.js is both the stem of TL3-hook-workflow-mark.sh and its declared target, so
# the stem step and the TL3 step each produce the file. The shared `seen` set must list it once.
test_C5_no_duplicate_lines() {
    expect_tl3 C5_no_duplicate_lines on hooks/workflow-mark.js "TL3-hook-workflow-mark.sh "
}

# C6 (static): .env.example has RUN_TL3=off and no RUN_E2E entry.
test_C6_env_example_renamed() {
    if [ ! -f "$ENV_EXAMPLE" ]; then
        fail "C6_env_example_renamed: .env.example not found at $ENV_EXAMPLE"
        return
    fi
    local has_tl3 has_e2e
    has_tl3="$(grep -cE '^[[:space:]]*RUN_TL3=off' "$ENV_EXAMPLE")"
    has_e2e="$(grep -cE '^[[:space:]]*RUN_E2E=' "$ENV_EXAMPLE")"
    if [ "$has_tl3" -ge 1 ] && [ "$has_e2e" -eq 0 ]; then
        pass "C6_env_example_renamed: RUN_TL3=off present, RUN_E2E entry absent"
    else
        fail "C6_env_example_renamed: expected RUN_TL3=off and no RUN_E2E (tl3=$has_tl3 e2e=$has_e2e)"
    fi
}

# C7 (static): every tests/<category>/TL3-hook-*.sh dispatcher file uses
# --is-off RUN_TL3, not RUN_E2E. Only the dispatchers have skip-gates;
# TL3-hook-*/main.sh and helpers.sh are sourced bodies with no independent gate.
test_C7_tl3_hooks_use_run_tl3() {
    local bad=""
    local found=0
    local f
    while IFS= read -r f; do
        [ -f "$f" ] || continue
        found=$((found + 1))
        local rel="${f#"$SCRIPT_CHECKOUT_ROOT"/}"
        if ! grep -qE -- '--is-off RUN_TL3' "$f"; then
            bad="${bad}\n  missing --is-off RUN_TL3: $rel"
        fi
        if grep -qE -- '--is-off RUN_E2E' "$f"; then
            bad="${bad}\n  still uses --is-off RUN_E2E: $rel"
        fi
    done < <(find "$SCRIPT_CHECKOUT_ROOT/tests" -mindepth 2 -maxdepth 2 -name "TL3-hook-*.sh" -not -path "*/_archive/*" | sort)
    if [ "$found" -eq 0 ]; then
        fail "C7_tl3_hooks_use_run_tl3: no TL3-hook-* shell files found under tests/<category>/"
    elif [ -z "$bad" ]; then
        pass "C7_tl3_hooks_use_run_tl3: all $found TL3-hook-* shell files use --is-off RUN_TL3 (no RUN_E2E)"
    else
        fail "C7_tl3_hooks_use_run_tl3: violations:$(echo -e "$bad")"
    fi
}

if [ ! -f "$SELECT_SH" ]; then
    echo "FAIL: bin/select-tests.sh not found at $SELECT_SH"
    echo "Results: PASS=0 FAIL=1"
    exit 1
fi

# C8: tests/_archive/TL3-archived.sh is changed itself, the strongest reason to select a TL3, and must
# still never be listed. TL3-first.sh, changed in the same way in C8b, shows such a change does select.
test_C8_tl3_archive_excluded() {
    expect_tl3 C8_tl3_archive_excluded on tests/_archive/TL3-archived.sh ""
    expect_tl3 C8b_changed_tl3_outside_archive_selected on tests/bin/TL3-first.sh "TL3-first.sh "
}

case_begin "tl3-on-adds-only-the-tl3-the-diff-can-break" "bin/select-tests.sh"
test_C1a_tl3_on_docs_only_absent
test_C1b_tl3_on_code_diff_adds_the_related_tl3
test_Cnew_tl3_on_unrelated_code_diff_absent
test_C4_tl3_numeric_on
case_end

case_begin "tl3-off-or-unset-adds-none" "bin/select-tests.sh"
test_C2_tl3_off_absent
test_C3_tl3_unset_absent
case_end

case_begin "tl3-listed-once-and-never-from-the-archive" "bin/select-tests.sh"
test_C5_no_duplicate_lines
test_C8_tl3_archive_excluded
case_end

case_begin "env-example-names-run-tl3" ".env.example"
test_C6_env_example_renamed
case_end

case_begin "tl3-hook-files-gate-on-run-tl3" "tests/hooks/TL3-hook-workflow-mark.sh"
test_C7_tl3_hooks_use_run_tl3
case_end

echo ""
echo "Results: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
