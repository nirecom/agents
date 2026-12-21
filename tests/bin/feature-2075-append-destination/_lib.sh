#!/usr/bin/env bash
# tests/bin/feature-2075-append-destination/_lib.sh
# Shared fixtures and the suite-integrity ledger of the feature-2075-append-destination*.sh
# entrypoints (rules/coding/file-split.md Pattern A). Holds no cases.
# The caller sources tests/lib/harness.sh, sets AGENTS_ROOT and TMPDIR_BASE, and pins
# WORKFLOW_STATE_DIR / WORKFLOW_PLANS_DIR before sourcing this file.

if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_lib.sh: source only" >&2; exit 1; fi

GROUP_DIR="$AGENTS_ROOT/tests/bin/feature-2075-append-destination"
HELPER="$AGENTS_ROOT/bin/find-tests-for-source.sh"
ROUTE_LIB="$AGENTS_ROOT/bin/lib/test-route-destination.sh"
DUP_LIB="$AGENTS_ROOT/bin/lib/test-dup-group.sh"
SELECT_SH="$AGENTS_ROOT/skills/review-tests/scripts/select-staged-files.sh"
WT_SKILL="$AGENTS_ROOT/skills/write-tests/SKILL.md"
RT_SKILL="$AGENTS_ROOT/skills/review-tests/SKILL.md"
TD_SHARED="$AGENTS_ROOT/skills/_shared/test-design.md"
TD_APPEND="$AGENTS_ROOT/skills/_shared/test-design/append-vs-new.md"
ALLOW_TXT="$AGENTS_ROOT/install/settings-allow-commands.txt"
RUN_TIMEOUT="$AGENTS_ROOT/bin/run-with-timeout.sh"

# check_eq <name> <want> <got> — named, table-driven assertion
# (skills/_shared/test-design/parser-regex-tests.md).
check_eq() {
    local name="$1" want="$2" got="$3"
    if [[ "$want" == "$got" ]]; then
        pass "$name"
    else
        fail "$name — want=$(printf '%q' "$want") got=$(printf '%q' "$got")"
    fi
}

# Fixture isolation (rules/test/fixture-isolation.md): the caller dual-pinned the
# workflow dirs; drop every inherited session channel here.
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPDIR_BASE/transcripts"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID
# The corpus cache / slots must never land in the developer's ~/.claude/run-all (#2455).
export RUN_ALL_CACHE_DIR="$TMPDIR_BASE/run-all-cache"
unset TEST_LANES_HELD FIND_TESTS_CORPUS_CACHE TEST_LANES_TTL TEST_LANES_HEARTBEAT \
    TEST_LANES_WAIT_INTERVAL TEST_LANES_WAIT_CAP TEST_MAX_LANES_PER_HOST RUN_ALL_LANES_LIB
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
unset TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
# The real .env must never reach the retired-key check of a fixture run-all.
export RUN_ALL_RETIRED_KEYS_CMD=true
# No case here asserts on the host lane lease (feature-2455 / feature-2687 own it), and
# taking one costs seconds on every helper run.
export TEST_LANES=off

# Neutral CWD: every helper run happens here, so a forgotten --root can never
# silently resolve the live agents repo and read the live tests/ corpus.
NEUTRAL_DIR="$TMPDIR_BASE/neutral"
mkdir -p "$NEUTRAL_DIR"

# ── Fixture builders ────────────────────────────────────────────────────────

# make_repo — throwaway git repo with tests/. Echoes its root. A copy of one template:
# git init plus four config calls cost seconds on a loaded Windows host. The template
# lives on disk because every caller runs this in a subshell.
make_repo() {
    local root tpl="$TMPDIR_BASE/repo-template"
    if [[ ! -d "$tpl" ]]; then
        mkdir -p "$tpl/tests"
        git -C "${tpl:?}" init -q
        git -C "${tpl:?}" config core.hooksPath /dev/null
        git -C "${tpl:?}" config core.autocrlf false
        git -C "${tpl:?}" config user.email "t@example.com"
        git -C "${tpl:?}" config user.name "t"
        rm -rf "$tpl/.git/hooks"
        printf 'init\n' > "$tpl/README.md"
    fi
    root="$(mktemp -d -p "$TMPDIR_BASE")"
    cp -R "$tpl/." "$root/"
    echo "$root"
}

# add_test_file <root> <name-under-tests> <tests-csv> [tags] [line-count]
# <tests-csv> is written VERBATIM so a case can reproduce `./`-prefixed,
# out-of-order and duplicated corpus spellings (the candidate-side of H11*).
# The body is padded to exactly <line-count> lines (minimum 4).
add_test_file() {
    local root="$1" name="$2" hdr="$3" tags="${4:-scope:common}" lines="${5:-0}" i f
    f="$root/tests/$name"
    mkdir -p "$(dirname "$f")"
    printf '#!/usr/bin/env bash\n' > "$f"
    printf '# Tests: %s\n' "$hdr" >> "$f"
    printf '# Tags: %s\n' "$tags" >> "$f"
    printf 'echo fixture\n' >> "$f"
    for ((i = 5; i <= lines; i++)); do printf '# pad %s\n' "$i" >> "$f"; done
}

# add_broken_test_file <root> <name> <kind> — the four tdg_classify failure
# shapes. `late_header` puts the header on line 12 (> FRONTMATTER_HEADER_MAX_LINE);
# `malformed_header` uses an empty CSV element, which tfm_parse_tests_line alone
# accepts as a shorter token list and only tdg_classify rejects.
add_broken_test_file() {
    local root="$1" name="$2" kind="$3" i f
    f="$root/tests/$name"
    mkdir -p "$(dirname "$f")"
    printf '#!/usr/bin/env bash\n' > "$f"
    case "$kind" in
        no_tests_header)
            printf '# Tags: scope:common\necho fixture\n' >> "$f" ;;
        duplicate_header)
            printf '# Tests: src/x.sh\n' >> "$f"
            printf '# Tests: src/y.sh\n' >> "$f"
            printf '# Tags: scope:common\n' >> "$f" ;;
        late_header)
            for ((i = 2; i <= 11; i++)); do printf '# filler %s\n' "$i" >> "$f"; done
            printf '# Tests: src/x.sh\n' >> "$f"
            printf '# Tags: scope:common\n' >> "$f" ;;
        malformed_header)
            printf '# Tests: src/x.sh,,src/y.sh\n' >> "$f"
            printf '# Tags: scope:common\n' >> "$f" ;;
        *)
            fail "add_broken_test_file: unknown kind $kind" ;;
    esac
}

# add_nested_test_file <root> <dir> <name> <tests-csv> — tests/<dir>/<name>,
# outside the tdg_scan_corpus range contract.
add_nested_test_file() {
    local root="$1" dir="$2" name="$3" hdr="$4"
    mkdir -p "$root/tests/$dir"
    add_test_file "$root" "$dir/$name" "$hdr"
}

# ── Runner ──────────────────────────────────────────────────────────────────
# run_helper <args...> — sets OUT / ERR / RC. CWD is always the neutral dir.
OUT=""
ERR=""
RC=0
run_helper() {
    local outf errf
    outf="$(mktemp)"; errf="$(mktemp)"
    (
        cd "$NEUTRAL_DIR" || exit 2
        unset GIT_DIR GIT_WORK_TREE
        run_with_timeout 120 bash "$HELPER" "$@"
    ) >"$outf" 2>"$errf"
    RC=$?
    OUT="$(cat "$outf")"; ERR="$(cat "$errf")"
    rm -f "$outf" "$errf"
}

# ── TSV accessors ───────────────────────────────────────────────────────────
# Decoding goes through the bin/ codec (tdg_unescape_field / tdg_split_escaped_csv),
# never through a third private decoder — that is the whole point of adding the
# reverse transform next to tdg_escape_field (CPR-SSOT).
if [[ -f "$DUP_LIB" ]]; then
    # shellcheck source=../../../bin/lib/test-dup-group.sh
    . "$DUP_LIB"
fi

nrows() { if [[ -z "$1" ]]; then printf '0'; else printf '%s\n' "$1" | grep -c ''; fi; }
row_n() { printf '%s\n' "$1" | sed -n "${2}p"; }
col() { printf '%s\n' "$1" | cut -f "$2"; }
dcol() { tdg_unescape_field "$(col "$1" "$2")"; }

# list_count / list_entry_field — columns 6-8 are tdg_escape_field applied twice:
# an inner `file,lines,extra_count` element, escaped again as one outer element.
# Two passes of tdg_split_escaped_csv reverse exactly that.
list_count() {
    local colv="$1"
    if [[ "$colv" == "-" || -z "$colv" ]]; then printf '0'; return 0; fi
    local -a f2075_outer=()
    tdg_split_escaped_csv "$colv" f2075_outer 2>/dev/null
    printf '%s' "${#f2075_outer[@]}"
}

list_entry_field() {
    local colv="$1" ei="$2" fi="$3"
    if [[ "$colv" == "-" || -z "$colv" ]]; then printf ''; return 0; fi
    local -a f2075_outer=() f2075_inner=()
    tdg_split_escaped_csv "$colv" f2075_outer 2>/dev/null
    if (( ei < 1 || ei > ${#f2075_outer[@]} )); then printf ''; return 0; fi
    tdg_split_escaped_csv "${f2075_outer[ei - 1]}" f2075_inner 2>/dev/null
    if (( fi < 1 || fi > ${#f2075_inner[@]} )); then printf ''; return 0; fi
    printf '%s' "${f2075_inner[fi - 1]}"
}

# list_files <column> — rank-ordered paths as a comma-joined string, or `-`.
list_files() {
    local colv="$1" n i res=""
    if [[ "$colv" == "-" || -z "$colv" ]]; then printf '%s' '-'; return 0; fi
    n="$(list_count "$colv")"
    for ((i = 1; i <= n; i++)); do res="${res:+$res,}$(list_entry_field "$colv" "$i" 1)"; done
    printf '%s' "$res"
}

# assert_row <name> <row> <verdict> <reason> <target> <viable-files>
assert_row() {
    check_eq "$1 verdict" "$3" "$(col "$2" 2)"
    check_eq "$1 reason" "$4" "$(col "$2" 3)"
    check_eq "$1 target" "$5" "$(dcol "$2" 4)"
    check_eq "$1 viable" "$6" "$(list_files "$(col "$2" 7)")"
}

# ── Completion ledger (GRP pattern, from tests/bin/feature-2065-dup-group-inventory.sh)
# Each case file's LAST line is `grp_done <its own basename>`; a file that bails
# after its fixture setup still sources "successfully", so only the ledger proves
# the whole family ran.
GRP_DONE=""
grp_done() { GRP_DONE="${GRP_DONE}$1
"; }

# case_ran <id> — the per-case half of the ledger. GRP2 proves a FILE finished;
# this proves an individual planned case id actually reported.
CASE_RAN=""
case_ran() { CASE_RAN="${CASE_RAN} $1"; }

# f2075_expected <case-file> — the planned case ids of one case file.
f2075_expected() {
    case "$1" in
        helper-cases.sh) printf '%s' "H1 H2 H3" ;;
        helper-size-cases.sh) printf '%s' "H4 H5" ;;
        helper-rank-cases.sh) printf '%s' "H6 H7 H8 H9" ;;
        helper-canon-cases.sh) printf '%s' "H10 H11 H11b" ;;
        helper-canon-order-cases.sh) printf '%s' "H11c H11d H11e H12" ;;
        helper-category-cases.sh) printf '%s' "H13 H13b H13c" ;;
        helper-category-skip-cases.sh) printf '%s' "H13d H13e" ;;
        helper-category-scope-cases.sh) printf '%s' "H13f H13g" ;;
        helper-validation-cases.sh) printf '%s' "H14a H14b H14c H14d H19" ;;
        helper-usage-cases.sh) printf '%s' "H15 H16" ;;
        helper-viable-cases.sh) printf '%s' "H17 H18a H18b" ;;
        function-cases.sh) printf '%s' "F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11" ;;
        codec-cases.sh) printf '%s' "K1 K2 K3 K4 K5 A1 A2 A3 A4 A5 A6 A7 A8" ;;
        edge-cases.sh) printf '%s' "B1 B2 B3 B6 B7" ;;
        edge-root-cases.sh) printf '%s' "G1 G2" ;;
        edge-broken-cases.sh) printf '%s' "B4 B5" ;;
        edge-input-cases.sh) printf '%s' "V1 V2 E1 E2 E3 E4" ;;
        edge-input-limit-cases.sh) printf '%s' "E5 E6 I1" ;;
        edge-batch-cases.sh) printf '%s' "E7" ;;
        edge-batch-sources-cases.sh) printf '%s' "E8" ;;
        worktree-select-cases.sh) printf '%s' "W1 W2" ;;
        skill-static-cases.sh)
            printf '%s' "S7 S8 S9 S10 S12 S13 S14 S18 S19 S20 S23 S24" ;;
    esac
}

# f2075_sourced <entrypoint> — the case files that entrypoint sources, sorted.
f2075_sourced() { sed -n 's|^\. "\$GROUP_DIR/\(.*\.sh\)"$|\1|p' "$1" | sort; }

# f2075_all_sourced <entrypoint...> — union over all of them, duplicates kept.
f2075_all_sourced() {
    local entry
    for entry in "$@"; do f2075_sourced "$entry"; done | sort
}

grp_only_in_first() {
    comm -23 <(printf '%s\n' "$1" | grep -v '^$') <(printf '%s\n' "$2" | grep -v '^$') \
        | tr '\n' ' ' | sed 's/ *$//'
}

# f2075_ledger <entrypoint> — sets GRP_UNFINISHED / GRP_UNEXPECTED / CASE_MISSING
# for the case files this process sourced.
f2075_ledger() {
    local sourced done_sorted f c expected
    sourced="$(f2075_sourced "$1")"
    done_sorted="$(printf '%s' "$GRP_DONE" | sort)"
    GRP_UNFINISHED="$(grp_only_in_first "$sourced" "$done_sorted")"
    GRP_UNEXPECTED="$(grp_only_in_first "$done_sorted" "$sourced")"
    CASE_MISSING=""
    for f in $sourced; do
        expected="$(f2075_expected "$f")"
        [[ -n "$expected" ]] || CASE_MISSING="${CASE_MISSING:+$CASE_MISSING }no-planned-ids:$f"
        for c in $expected; do
            case " $CASE_RAN " in
                *" $c "*) ;;
                *) CASE_MISSING="${CASE_MISSING:+$CASE_MISSING }$c" ;;
            esac
        done
    done
}

# f2075_ledger_quiet <entrypoint> — GRP2 / CASE1 for a sibling entrypoint: reports
# only a violation, so the PASS lines stay owned by the primary entrypoint.
f2075_ledger_quiet() {
    f2075_ledger "$1"
    if [[ -n "$GRP_UNFINISHED$GRP_UNEXPECTED" ]]; then
        fail "GRP2 case file completion mismatch — sourced-but-unfinished: [${GRP_UNFINISHED:-none}] marked-but-not-sourced: [${GRP_UNEXPECTED:-none}]"
    fi
    if [[ -n "$CASE_MISSING" ]]; then
        fail "CASE1 planned case ids that never ran: [$CASE_MISSING]"
    fi
}

f2075_finish() {
    echo ""
    echo "─────────────────────────────────────────"
    echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
    [[ "$FAIL" -eq 0 ]] && exit 0 || exit 1
}
