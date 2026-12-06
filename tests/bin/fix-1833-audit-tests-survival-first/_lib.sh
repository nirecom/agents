#!/usr/bin/env bash
# Tests: bin/audit-tests.sh
# Tags: TL2, audit-tests, retire, scope:issue-specific
# Shared scaffolding of the fix-1833-audit-tests-survival-first-*.sh entrypoints, sourced
# after tests/lib/harness.sh (not standalone). Pins the dirs; its only check is the P1 precondition.
#
# #1833 contract: the retire primary filter is "every `# Tests:` target is gone"; issue state
# only holds a deletion. Cases use throwaway git fixtures with a `gh` stub. The TL3 gap is
# checked at USER_VERIFIED preflight via bin/check-verification-gate.sh.

# isolation (#2512): pin state and plans dirs once, before anything below can run.
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"

AUDIT="${AUDIT_TESTS_BIN:-$AGENTS_ROOT/bin/audit-tests.sh}"
AUDIT_COMMON="${AUDIT_TESTS_COMMON_BIN:-$AGENTS_ROOT/bin/audit-tests-common.sh}"
SWEEP_YML="$AGENTS_ROOT/.github/workflows/sweep.yml"
RETIRE_LIB="$AGENTS_ROOT/bin/lib/test-retire-predicate.sh"
# Worktree copy (the state under test), never the deployed $HOME/.claude/ copy.
LOCAL_SKILL_MD="$AGENTS_ROOT/skills/sweep-tests/SKILL.md"

PASS=0
FAIL=0
pass() { PASS=$((PASS + 1)); echo "PASS: $1"; }
fail() { FAIL=$((FAIL + 1)); echo "FAIL: $1"; }
# at_require <file> — a missing sourced file ends the entrypoint non-zero (no `set -e` here).
at_require() { [[ -f "$1" ]] || { fail "sourced file missing: $1"; exit 1; }; }

# assert_eq — table-driven assertion helper (skills/_shared/test-design/parser-regex-tests.md).
assert_eq() {
    local name="$1" want="$2" got="$3"
    if [[ "$want" == "$got" ]]; then
        pass "$name"
    else
        fail "$name — want=$(printf '%q' "$want") got=$(printf '%q' "$got")"
    fi
}

TMPDIR_BASE="$(mktemp -d)"
trap 'chmod -R u+rwX "$TMPDIR_BASE" 2>/dev/null; rm -rf "$TMPDIR_BASE" "$_ISOLATION_TMP_ROOT"' EXIT

# Neutral CWD used by the repo-outside cases (never a git repo).
NEUTRAL_DIR="$TMPDIR_BASE/neutral"
mkdir -p "$NEUTRAL_DIR"

run_with_timeout() { bash "$AGENTS_ROOT/bin/run-with-timeout.sh" 120 "$@"; }

# ── Fixture builders ────────────────────────────────────────────────────────

# make_repo — throwaway git repo with tests/ and bin/. Echoes its root.
make_repo() {
    local root
    root="$(mktemp -d -p "$TMPDIR_BASE")"
    git -C "$root" init -q
    git -C "$root" config core.hooksPath /dev/null
    git -C "$root" config core.autocrlf false
    git -C "$root" config user.email "t@example.com"
    git -C "$root" config user.name "t"
    mkdir -p "$root/tests" "$root/bin"
    printf 'init\n' > "$root/README.md"
    echo "$root"
}

# fixture_relpath <name> — repo-relative path for a fixture test file. Since the
# tests/ tree became 2-level, a flat name lands under the bin/ category subdir
# (the audit scripts only scan category dirs); a name that already carries a
# subdir (e.g. _archive/… or a caller-chosen category) is taken verbatim.
fixture_relpath() {
    case "$1" in
        */*) printf 'tests/%s' "$1" ;;
        *)   printf 'tests/bin/%s' "$1" ;;
    esac
}

# add_test_file <root> <name> <tests-header-value> [tags]
add_test_file() {
    local root="$1" name="$2" hdr="$3" tags="${4:-TL2, scope:common}" rel
    rel="$(fixture_relpath "$name")"
    mkdir -p "$(dirname "$root/$rel")"
    {
        printf '#!/usr/bin/env bash\n'
        printf '# Tests: %s\n' "$hdr"
        printf '# Tags: %s\n' "$tags"
        printf 'echo fixture\n'
    } > "$root/$rel"
}

# add_test_file_nohdr <root> <name> — no `# Tests:` line at all.
add_test_file_nohdr() {
    local root="$1" name="$2" rel
    rel="$(fixture_relpath "$name")"
    mkdir -p "$(dirname "$root/$rel")"
    {
        printf '#!/usr/bin/env bash\n'
        printf '# Tags: TL2, scope:common\n'
        printf 'echo fixture\n'
    } > "$root/$rel"
}

# add_test_file_emptyhdr <root> <name> — `# Tests:` present but with no value.
add_test_file_emptyhdr() {
    local root="$1" name="$2" rel
    rel="$(fixture_relpath "$name")"
    mkdir -p "$(dirname "$root/$rel")"
    {
        printf '#!/usr/bin/env bash\n'
        printf '# Tests:\n'
        printf '# Tags: TL2, scope:common\n'
        printf 'echo fixture\n'
    } > "$root/$rel"
}

# add_src <root> <relpath> — creates a real (alive) target path.
add_src() {
    local root="$1" rel="$2"
    mkdir -p "$root/$(dirname "$rel")"
    printf '#!/usr/bin/env bash\necho src\n' > "$root/$rel"
}

# commit_repo <root> [msg]
commit_repo() {
    local root="$1" msg="${2:-fixture}"
    git -C "$root" add -A >/dev/null 2>&1
    GIT_AUTHOR_DATE="2020-01-01T00:00:00Z" GIT_COMMITTER_DATE="2020-01-01T00:00:00Z" \
        git -C "$root" commit -q --no-verify -m "$msg" >/dev/null 2>&1
}

# ── gh stubs ────────────────────────────────────────────────────────────────
# install_gh_mock / _api_fails / _repo_view_fails / _slow live in the helper
# file below, so this file stays a harness rather than a stub library.
at_require "${BASH_SOURCE[0]%/*}/helpers-gh-stubs.sh"
# shellcheck source=helpers-gh-stubs.sh
. "${BASH_SOURCE[0]%/*}/helpers-gh-stubs.sh"

# ── Runners ─────────────────────────────────────────────────────────────────
# All runners set OUT / ERR / RC.

# GH_TIMEOUT is a config-dependent branch input (bin/audit-tests.sh reads it as
# `GH_TIMEOUT="${GH_TIMEOUT:-30}"`). Per skills/_shared/test-design.md every
# branch under test must PIN it rather than inherit whatever the developer's
# shell or .env happens to carry — an ambient `GH_TIMEOUT=1` would silently turn
# every online case into a metadata-unavailable case and green the suite for the
# wrong reason. Every runner below exports $GH_TIMEOUT_PIN; the short-timeout
# case in group M overrides it per-call (`GH_TIMEOUT_PIN=1 run_in_repo ...`).
GH_TIMEOUT_PIN=30

# run_in_repo <root> <stubdir|-> <script> [args...]
run_in_repo() {
    local root="$1" stubdir="$2" script="$3"; shift 3
    local outf errf pathpfx=""
    outf="$(mktemp)"; errf="$(mktemp)"
    [[ "$stubdir" != "-" ]] && pathpfx="$stubdir:"
    (
        cd "$root" || exit 2
        PATH="${pathpfx}$PATH" MOCK_ISSUES="${MOCK_ISSUES:-}" \
            GH_TIMEOUT="$GH_TIMEOUT_PIN" \
            run_with_timeout bash "$script" "$@"
    ) >"$outf" 2>"$errf"
    RC=$?
    OUT="$(cat "$outf")"; ERR="$(cat "$errf")"
    rm -f "$outf" "$errf"
}

# path_without_gh — $PATH with every directory that provides an executable `gh`
# removed. Used to reproduce "the gh CLI is not installed on this host", which is
# a DIFFERENT branch from "gh exists and returns non-zero": the former never
# reaches the CLI at all, so a `command -v gh` guard is what has to fire.
# Split with `tr`, not `read -ra <<<`: $PATH can legitimately contain a newline
# (a shell profile that exports a multi-line value), and `read` stops at the
# first one — which would silently reduce the sanitized PATH to its first
# element and strip bash itself. That failure looks exactly like "the script
# crashed without gh", i.e. it would green M1 for the wrong reason.
path_without_gh() {
    local out="" d
    while IFS= read -r d; do
        [[ -z "$d" ]] && continue
        [[ -x "$d/gh" || -x "$d/gh.exe" || -x "$d/gh.cmd" || -x "$d/gh.bat" ]] && continue
        out="${out:+$out:}$d"
    done < <(printf '%s' "$PATH" | tr ':' '\n')
    printf '%s' "$out"
}

# run_in_repo_with_path <root> <path> <script> [args...] — like run_in_repo but
# the PATH is stated outright instead of prefixed onto the inherited one.
run_in_repo_with_path() {
    local root="$1" newpath="$2" script="$3"; shift 3
    local outf errf
    outf="$(mktemp)"; errf="$(mktemp)"
    (
        cd "$root" || exit 2
        PATH="$newpath" MOCK_ISSUES="${MOCK_ISSUES:-}" \
            GH_TIMEOUT="$GH_TIMEOUT_PIN" \
            run_with_timeout bash "$script" "$@"
    ) >"$outf" 2>"$errf"
    RC=$?
    OUT="$(cat "$outf")"; ERR="$(cat "$errf")"
    rm -f "$outf" "$errf"
}

# run_outside_repo <root> <stubdir|-> <script> [args...]
# CWD is a non-repo temp dir; the repo is designated via GIT_DIR/GIT_WORK_TREE
# so `git rev-parse --show-toplevel` still resolves it. This is the shape that
# exposes a CWD-relative `[[ -e ]]` existence check.
run_outside_repo() {
    local root="$1" stubdir="$2" script="$3"; shift 3
    local outf errf pathpfx=""
    outf="$(mktemp)"; errf="$(mktemp)"
    [[ "$stubdir" != "-" ]] && pathpfx="$stubdir:"
    (
        cd "$NEUTRAL_DIR" || exit 2
        PATH="${pathpfx}$PATH" MOCK_ISSUES="${MOCK_ISSUES:-}" \
            GH_TIMEOUT="$GH_TIMEOUT_PIN" \
            GIT_DIR="$root/.git" GIT_WORK_TREE="$root" \
            run_with_timeout bash "$script" "$@"
    ) >"$outf" 2>"$errf"
    RC=$?
    OUT="$(cat "$outf")"; ERR="$(cat "$errf")"
    rm -f "$outf" "$errf"
}

# run_no_repo <stubdir|-> <script> [args...] — CWD is a non-repo dir and no
# GIT_DIR is exported, so repo-root resolution must fail closed.
run_no_repo() {
    local stubdir="$1" script="$2"; shift 2
    local outf errf pathpfx=""
    outf="$(mktemp)"; errf="$(mktemp)"
    [[ "$stubdir" != "-" ]] && pathpfx="$stubdir:"
    (
        cd "$NEUTRAL_DIR" || exit 2
        unset GIT_DIR GIT_WORK_TREE
        PATH="${pathpfx}$PATH" GH_TIMEOUT="$GH_TIMEOUT_PIN" \
            run_with_timeout bash "$script" "$@"
    ) >"$outf" 2>"$errf"
    RC=$?
    OUT="$(cat "$outf")"; ERR="$(cat "$errf")"
    rm -f "$outf" "$errf"
}

# at_finish — the suite's Results line and exit status.
at_finish() {
    echo ""
    echo "─────────────────────────────────────────"
    echo "Results: $PASS passed, $FAIL failed"
    [[ "$FAIL" -eq 0 ]] && exit 0 || exit 1
}

# ── Preconditions ───────────────────────────────────────────────────────────

if [[ ! -f "$AUDIT" ]]; then
    fail "precondition: bin/audit-tests.sh not found at $AUDIT"
fi
if [[ ! -f "$AUDIT_COMMON" ]]; then
    fail "precondition: bin/audit-tests-common.sh not found at $AUDIT_COMMON"
fi

# The shared predicate module is the SSOT the two scripts must both source.
if [[ -f "$RETIRE_LIB" ]]; then
    pass "P1 shared predicate module bin/lib/test-retire-predicate.sh exists"
else
    fail "P1 shared predicate module bin/lib/test-retire-predicate.sh missing (not implemented yet)"
fi
