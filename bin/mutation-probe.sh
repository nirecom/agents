#!/usr/bin/env bash
# bin/mutation-probe.sh — T1-E1 lightweight mutation probe: replaces single-line
# const NAME = /regex/; declarations one at a time with /(?!)/ and verifies the test FAILs.
# Usage: mutation-probe.sh [--help] [--test-cmd CMD] [--threshold PCT] <target-js-file>
# Exit: 0 score meets threshold / 1 below threshold or no constants found /
#       2 usage error, file not found, unreadable registry, or a mutant not run
#         (a missing runtime surfaces as UNRUNNABLE -> NOT RUN)

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

show_help() {
    cat <<'HELP'
Usage: mutation-probe.sh [options] <target-js-file>

T1-E1 lightweight mutation probe. Mutates single-line const NAME = /regex/; declarations
one at a time and verifies that the test suite FAILs for each mutation.

Options:
  --help        Show this help and exit (exit 0)
  --test-cmd    Test command to run (default: auto-detect from # Tests: header)
  --threshold   Pass threshold in % (default: 80)

Each mutant is written to a copy under a temp root (mktemp -d); the checkout is only read.
--test-cmd runs with cwd = the temp root and these exported variables:
  MUTATION_PROBE_ROOT    the temp root
  MUTATION_PROBE_TARGET  the mutated copy (<root>/<path in checkout>, or <root>/<basename>
                         for a target outside the checkout)
Auto-detect copies the checkout (minus .git and .worktree-backup) and runs the found test
from the same relative path under the temp root; the target must be inside the checkout.

Exit codes:
  0 = mutation score meets threshold
  1 = mutation score below threshold or no regex constants found
  2 = usage error, target file not found, unreadable test language registry,
      or a mutant whose test was not launched or not observed (NOT RUN; no score)

Partial coverage: only single-line const NAME = /regex/; form is handled.
Multi-line forms and WRITE_PATTERNS arrays are excluded (T1-E2/Stryker target).
HELP
}

TARGET=""
TEST_CMD=""        # --test-cmd: trusted operator string, executed via bash -c
TEST_CMD_ARGV=()   # auto-detect: safe array, executed directly
TEST_REL=""        # auto-detect: the found test, relative to the checkout
USE_ARGV=false
VIA_EXEC=false     # auto-detected test launched through run_all_exec (bin/lib/run-all-launch.sh)
THRESHOLD=80

# Parse arguments
while [[ $# -gt 0 ]]; do
    case "$1" in
        --help)
            show_help
            exit 0
            ;;
        --test-cmd)
            [[ $# -ge 2 ]] || { echo "$1 needs a value" >&2; exit 2; }
            TEST_CMD="$2"
            shift 2
            ;;
        --threshold)
            [[ $# -ge 2 ]] || { echo "$1 needs a value" >&2; exit 2; }
            THRESHOLD="$2"
            shift 2
            ;;
        -*)
            echo "Unknown option: $1" >&2
            show_help >&2
            exit 2
            ;;
        *)
            TARGET="$1"
            shift
            ;;
    esac
done

if [[ -z "$TARGET" ]]; then
    echo "ERROR: target JS file required" >&2
    show_help >&2
    exit 2
fi

# Resolve absolute path
if [[ "$TARGET" != /* ]]; then
    TARGET="$SCRIPT_CHECKOUT_ROOT/$TARGET"
fi

if [[ ! -f "$TARGET" ]]; then
    echo "ERROR: file not found: $TARGET" >&2
    exit 2
fi

# shellcheck source=lib/mutation-probe-copy.sh
if ! . "$SCRIPT_CHECKOUT_ROOT/bin/lib/mutation-probe-copy.sh" 2>/dev/null; then
    echo "ERROR: cannot read $SCRIPT_CHECKOUT_ROOT/bin/lib/mutation-probe-copy.sh" >&2
    exit 2
fi

basename_target="$(basename "$TARGET")"
TARGET_REAL="$(cd "$(dirname "$TARGET")" && pwd -P)/$basename_target"
CHECKOUT_REAL="$(cd "$SCRIPT_CHECKOUT_ROOT" && pwd -P)"
TARGET_REL=""
[[ "$TARGET_REAL" == "$CHECKOUT_REAL"/* ]] && TARGET_REL="${TARGET_REAL#"$CHECKOUT_REAL"/}"
if [[ -z "$TEST_CMD" && -z "$TARGET_REL" ]]; then
    echo "ERROR: auto-detect needs a target inside the checkout; use --test-cmd" >&2
    exit 2
fi

# Emit partial coverage warnings for known files
case "$basename_target" in
    sentinel-patterns.js)
        echo "WARNING: sentinel-patterns.js has many multi-line constant forms." >&2
        echo "         Only single-line const forms are probed (partial coverage)." >&2
        echo "         Full coverage is planned for T1-E2 (Stryker)." >&2
        ;;
    bash-write-patterns.js)
        echo "WARNING: regex fields inside WRITE_PATTERNS array in bash-write-patterns.js" >&2
        echo "         are excluded (partial coverage). Only single-line const forms are probed." >&2
        ;;
esac

# Auto-detect test command if not specified
if [[ -z "$TEST_CMD" ]]; then
    bname_noext="${basename_target%.js}"
    if [[ -f "$SCRIPT_CHECKOUT_ROOT/tests/lib/test-${bname_noext}.js" ]]; then
        TEST_REL="tests/lib/test-${bname_noext}.js"
        USE_ARGV=true
    else
        # shellcheck source=lib/test-language-registry.sh
        if ! . "$SCRIPT_CHECKOUT_ROOT/bin/lib/test-language-registry.sh" || ! tlr_load; then
            echo "ERROR: test language registry not readable" >&2
            exit 2
        fi
        # The first supported registry entry (table order) with a test naming the target.
        # grep only narrows the candidates; a header line (its own commentPrefix, line start,
        # within headerMaxLines) decides.
        found_test=""
        while IFS= read -r g; do
            [[ -n "$g" ]] || continue
            while IFS= read -r cand; do
                tlr_comment_prefix "$cand" >/dev/null
                if awk -v p="$TLR_COMMENT_PREFIX Tests:" -v b="$basename_target" -v M="$TLR_HEADER_MAX_LINES" \
                    'FNR > M + 0 { exit } index($0, p) == 1 && index(substr($0, length(p) + 1), b) { f = 1; exit } END { exit !f }' "$cand"; then
                    found_test="$cand"
                    break
                fi
            done < <(grep -rlF -e "$basename_target" "$SCRIPT_CHECKOUT_ROOT/tests" --include="$g" 2>/dev/null)
            [[ -n "$found_test" ]] && break
        done < <(tlr_globs supported)
        if [[ -n "$found_test" ]]; then
            # A missing runtime is the launcher's to report (UNRUNNABLE -> NOT RUN below).
            # shellcheck source=lib/run-all-launch.sh
            [[ -f "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-launch.sh" ]] && . "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-launch.sh"
            declare -F run_all_exec >/dev/null || run_all_exec() { tlr_exec_plain "$@"; }
            TEST_REL="${found_test#"$SCRIPT_CHECKOUT_ROOT"/}"
            USE_ARGV=true
            VIA_EXEC=true
        else
            echo "ERROR: no test file found for $basename_target" >&2
            echo "       Use --test-cmd to specify the test command." >&2
            exit 2
        fi
    fi
fi

TARGET_ABS="$TARGET"

MP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/mutation-probe.XXXXXX")" || { echo "ERROR: cannot create a temp root" >&2; exit 2; }
trap 'rc=$?; rm -rf "${MP_ROOT:?}"; exit $rc' EXIT INT TERM
MP_COPY="$MP_ROOT/${TARGET_REL:-$basename_target}"
if [[ -z "$TEST_CMD" ]]; then
    mp_copy_tree "$SCRIPT_CHECKOUT_ROOT" "$MP_ROOT" || { echo "ERROR: cannot copy the checkout to $MP_ROOT" >&2; exit 2; }
    if $VIA_EXEC; then
        TEST_CMD_ARGV=(run_all_exec "$MP_ROOT/$TEST_REL" /dev/null /dev/null)
    else
        TEST_CMD_ARGV=(node "$MP_ROOT/$TEST_REL")
    fi
fi
mp_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }
MUTATION_PROBE_ROOT="$(mp_path "$MP_ROOT")"
MUTATION_PROBE_TARGET="$(mp_path "$MP_COPY")"
export MUTATION_PROBE_ROOT MUTATION_PROBE_TARGET

TOTAL=0
KILLED=0
NOT_RUN=0

# Find single-line const regex declarations
# Pattern: const NAME = /.../ [flags];
CONST_PATTERN='^[[:space:]]*const[[:space:]]+[A-Za-z_][A-Za-z0-9_]*[[:space:]]*=[[:space:]]*/[^/].*[gimsuvyd]*;'

mapfile -t MATCHES < <(grep -En "$CONST_PATTERN" "$TARGET_ABS" 2>/dev/null || true)

for match in "${MATCHES[@]}"; do
    [[ -z "$match" ]] && continue
    lineno="${match%%:*}"
    line="${match#*:}"

    # Extract const name
    const_name="$(echo "$line" | grep -oE 'const[[:space:]]+[A-Za-z_][A-Za-z0-9_]*' | head -1 | awk '{print $NF}' || true)"
    [[ -z "$const_name" ]] && continue
    # Guard: const_name must be a plain identifier (no shell metacharacters for sed safety)
    [[ "$const_name" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue

    TOTAL=$((TOTAL + 1))

    mp_copy_target "$TARGET_ABS" "$MP_COPY" || { echo "ERROR: cannot copy $TARGET_ABS to $MP_COPY" >&2; exit 2; }

    # Replace the matching line with a never-match mutation (use | as sed delimiter)
    sed -i "${lineno}s|.*|const ${const_name} = /(?!)/; // MUTATED by mutation-probe.sh|" "$MP_COPY"

    # Run test and capture exit code
    # Auto-detect case: use array to avoid quote-injection (M1 security fix)
    # --test-cmd case: trusted operator input, bash -c is acceptable
    test_rc=0
    unset RUN_ALL_EXEC_LAUNCHED RUN_ALL_EXEC_STATE
    if $USE_ARGV; then
        "${TEST_CMD_ARGV[@]}" >/dev/null 2>&1 || test_rc=$?
    else
        (cd "$MP_ROOT" && bash -c "$TEST_CMD") >/dev/null 2>&1 || test_rc=$?
    fi

    # Via the launcher its state decides: PASS -> LIVE, FAIL / TIMEOUT -> KILLED, anything
    # else (SKIP, UNRUNNABLE, UNSUPPORTED, not launched) -> NOT RUN. A launcher that sets no
    # state falls back to the exit code (77 is a skip, so NOT RUN).
    verdict=LIVE
    if $VIA_EXEC && [[ "${RUN_ALL_EXEC_LAUNCHED:-1}" == 0 ]]; then
        verdict="NOT RUN:test not launched"
    elif $VIA_EXEC && [[ -n "${RUN_ALL_EXEC_STATE:-}" ]]; then
        case "$RUN_ALL_EXEC_STATE" in
            PASS) verdict=LIVE ;;
            FAIL|TIMEOUT) verdict=KILLED ;;
            *) verdict="NOT RUN:test state ${RUN_ALL_EXEC_STATE}" ;;
        esac
    elif $VIA_EXEC && [[ $test_rc -eq 77 ]]; then
        verdict="NOT RUN:test skipped"
    elif [[ $test_rc -ne 0 ]]; then
        verdict=KILLED
    fi
    case "$verdict" in
        KILLED) echo "KILLED: $const_name (line $lineno)"; KILLED=$((KILLED + 1)) ;;
        LIVE) echo "LIVE:   $const_name (line $lineno — coverage gap)" ;;
        *) echo "NOT RUN: $const_name (line $lineno — ${verdict#NOT RUN:})"; NOT_RUN=$((NOT_RUN + 1)) ;;
    esac
done

if [[ $TOTAL -eq 0 ]]; then
    echo "INFO: no single-line const regex found in $TARGET" >&2
    echo "      (partial coverage — see bin/mutation-probe.sh --help)" >&2
    exit 1
fi

if [[ $NOT_RUN -gt 0 ]]; then
    echo "ERROR: $NOT_RUN of $TOTAL mutant(s) not run (test not launched or not observed); no score" >&2
    exit 2
fi

SCORE=$(( KILLED * 100 / TOTAL ))
echo ""
echo "=== Mutation Score ==="
echo "KILLED: $KILLED / $TOTAL (score: ${SCORE}%)"
echo "Threshold: ${THRESHOLD}%"

if [[ $SCORE -ge $THRESHOLD ]]; then
    echo "PASS: mutation score meets threshold"
    exit 0
else
    echo "FAIL: mutation score below threshold"
    exit 1
fi
