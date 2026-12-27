#!/bin/bash
# tests/bin/feature-920-companion-issues/_lib.sh
# Shared helpers for the feature-920-companion-issues split suite; sourced by each
# split file (a-series.sh / b-series.sh / c-d-series.sh) so they also run standalone.
# Provides: __LIB_SCRIPT_CHECKOUT_ROOT / FIND_SCRIPT / ENV_EXAMPLE path
#   constants; PASS / FAIL counters and helpers;
#   run_with_timeout; setup_mock / teardown_mock (gh dispatcher mock + identifier-namespace
#   fixture for find-companion-issues.sh); reason_col3 (reason from the first TSV line).
# Idempotent — guarded so multiple sources do not redefine state.

if [ -n "${_COMPANION_LIB_SOURCED:-}" ]; then
    return 0
fi
_COMPANION_LIB_SOURCED=1

set -u
# Nothing here writes either store; pinned so that no node started below could reach the real ones.
export WORKFLOW_STATE_DIR="${TMPDIR:-/tmp}/companion-920-unused/state" WORKFLOW_PLANS_DIR="${TMPDIR:-/tmp}/companion-920-unused/plans"

__LIB_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
REAL_FIND_SCRIPT="$__LIB_SCRIPT_CHECKOUT_ROOT/bin/github-issues/find-companion-issues.sh"
FIND_SCRIPT="$REAL_FIND_SCRIPT"
ENV_EXAMPLE="$__LIB_SCRIPT_CHECKOUT_ROOT/.env.example"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"
    else perl -e 'alarm '"$secs"'; exec @ARGV' -- "$@"; fi
}

# Mock setup — gh dispatcher + identifier-namespace fixture.
setup_mock() {
    TMP="$(mktemp -d 2>/dev/null || mktemp -d -t findcomp)"
    mkdir -p "$TMP/mock-bin"

    cat > "$TMP/mock-bin/gh" <<'MOCKGH'
#!/bin/bash
# Dispatch on subcommand + --json shape + api path.
sub1="${1:-}"
sub2="${2:-}"
# One line per call, so a case can compare the count with the reported GH_CALLS.
ONE_LINE="$*"
printf '%s\n' "${ONE_LINE//$'\n'/ }" >> "${GH_MOCK_LOG:-/dev/null}"

# --- batched GraphQL and every --jq call: gh-mock-graphql.js, from the same fixtures ---
# (the one-issue parent query of parent-number.sh keeps its own branch below)
case "$sub1 $sub2 $*" in
    "api graphql "*"issue(number: "*"parent { number }"*) ;;
    "api graphql "*|*" --jq "*|*" -q "*) exec node "$GH_MOCK_JS" "$@" ;;
esac

# --- gh issue view <N> --json <fields> ---
if [ "$sub1" = "issue" ] && [ "$sub2" = "view" ]; then
    N="${3:-}"
    JSON_FIELDS=""
    args=("$@")
    i=0
    while [ "$i" -lt "${#args[@]}" ]; do
        if [ "${args[$i]}" = "--json" ]; then
            j=$((i + 1))
            JSON_FIELDS="${args[$j]:-}"
            break
        fi
        i=$((i + 1))
    done
    case "$JSON_FIELDS" in
        *body*comments*|*comments*body*)
            VARNAME="GH_MOCK_BODY_COMMENTS_${N}"
            VAL="${!VARNAME:-}"
            if [ -z "$VAL" ]; then echo '{"body":"","comments":[]}'; else echo "$VAL"; fi
            exit 0
            ;;
        *labels*state*|*state*labels*|*number*title*labels*state*)
            VARNAME="GH_MOCK_CAND_${N}"
            VAL="${!VARNAME:-}"
            if [ -z "$VAL" ]; then echo "{\"number\":${N},\"title\":\"\",\"labels\":[],\"state\":\"OPEN\"}"; else echo "$VAL"; fi
            exit 0
            ;;
        *number*title*body*|*title*body*)
            VARNAME="GH_MOCK_VIEW_${N}"
            VAL="${!VARNAME:-}"
            if [ "$VAL" = "fail" ]; then echo "mock gh view fail" >&2; exit 1; fi
            if [ -z "$VAL" ]; then echo "{\"number\":${N},\"title\":\"\",\"body\":\"\"}"; else echo "$VAL"; fi
            exit 0
            ;;
        *title*)
            VARNAME="GH_MOCK_VIEW_${N}"
            VAL="${!VARNAME:-}"
            if [ -z "$VAL" ]; then echo "{\"title\":\"\"}"; else echo "$VAL"; fi
            exit 0
            ;;
    esac
    echo '{}'
    exit 0
fi

# --- gh issue list --state open ... --search <tok> ... ---
if [ "$sub1" = "issue" ] && [ "$sub2" = "list" ]; then
    SEARCH_VAL=""
    args=("$@")
    i=0
    while [ "$i" -lt "${#args[@]}" ]; do
        if [ "${args[$i]}" = "--search" ]; then
            j=$((i + 1))
            SEARCH_VAL="${args[$j]:-}"
            break
        fi
        i=$((i + 1))
    done
    # Extract first whitespace-delimited token of search string.
    TOK="${SEARCH_VAL%% *}"
    if [ -n "$TOK" ]; then
        # Bash env names can't contain hyphens — normalize - -> _ in the
        # var name. Tests must export GH_MOCK_SEARCH_<token-with-underscores>.
        TOK_VAR="${TOK//-/_}"
        VARNAME="GH_MOCK_SEARCH_${TOK_VAR}"
        VAL="${!VARNAME:-}"
        if [ -z "$VAL" ]; then echo "[]"; else echo "$VAL"; fi
    else
        # No --search → legacy single-list mock fallback.
        echo "${GH_MOCK_LIST:-[]}"
    fi
    exit 0
fi

# --- gh api graphql ... issue(number: N) { parent { number } } ---
# Parent detection moved from REST to GraphQL
# (bin/github-issues/lib/parent-number.sh). Extract N from the query, read the
# SAME GH_MOCK_ISSUE_<N> fixture the REST path used, and emit the bare parent
# number the helper's `--jq .data.repository.issue.parent.number // empty` wants.
if [ "$sub1" = "api" ] && [ "$sub2" = "graphql" ]; then
    ALL_ARGS="$*"
    case "$ALL_ARGS" in
        *"issue(number: "*"parent { number }"*)
            GQL_N=$(printf '%s' "$ALL_ARGS" | sed -n 's/.*issue(number: \([0-9]*\)).*/\1/p')
            VARNAME="GH_MOCK_ISSUE_${GQL_N}"
            VAL="${!VARNAME:-}"
            [ -z "$VAL" ] && VAL='{"parent":null}'
            printf '%s' "$VAL" | jq -r '.parent.number // empty' 2>/dev/null || true
            exit 0
            ;;
    esac
    echo '{"data":{}}'
    exit 0
fi

# --- gh api repos/.../issues/<N> | issues/<N>/sub_issues ---
if [ "$sub1" = "api" ]; then
    API_PATH="${2:-}"
    case "$API_PATH" in
        /*) API_PATH="${API_PATH#/}" ;;
    esac
    # repos/<owner>/<repo>/issues/<N>[/sub_issues]
    N=$(printf '%s' "$API_PATH" | awk -F'/' '/issues/{for(i=1;i<=NF;i++) if ($i=="issues") {print $(i+1); exit}}')
    case "$API_PATH" in
        */sub_issues|*/sub_issues/)
            # Adds the repository_url the real API sends, as with --jq.
            exec node "$GH_MOCK_JS" "$@"
            ;;
        *issues/*)
            VARNAME="GH_MOCK_ISSUE_${N}"
            VAL="${!VARNAME:-}"
            if [ -z "$VAL" ]; then echo '{"parent":null}'; else echo "$VAL"; fi
            exit 0
            ;;
    esac
    case "$API_PATH" in
        graphql*) echo '{"data":{}}'; exit 0 ;;
    esac
    echo '{}'
    exit 0
fi

# --- gh repo view --json nameWithOwner ---
if [ "$sub1" = "repo" ] && [ "$sub2" = "view" ]; then
    REPO="${GH_MOCK_REPO:-nirecom/agents}"
    echo "{\"nameWithOwner\":\"${REPO}\"}"
    exit 0
fi

# Unknown invocation — silent empty
echo "[]"
exit 0
MOCKGH
    chmod +x "$TMP/mock-bin/gh"

    cat > "$TMP/mock-bin/is-github-dotcom-remote" <<'MOCKREMOTE'
#!/bin/bash
exit "${MOCK_REMOTE_RC:-0}"
MOCKREMOTE
    chmod +x "$TMP/mock-bin/is-github-dotcom-remote"

    export PATH="$TMP/mock-bin:$PATH"
    export GH_MOCK_LOG="$TMP/gh.log"
    export GH_MOCK_JS="$__LIB_SCRIPT_CHECKOUT_ROOT/tests/bin/feature-920-companion-issues/gh-mock-graphql.js"
    : > "$GH_MOCK_LOG"

    # Identifier-namespace fixture (Pass B): a small target-checkout layout
    # whose file/dir basenames serve as the identifier namespace.
    mkdir -p "$TMP/agents-root/skills/worktree-end"
    mkdir -p "$TMP/agents-root/skills/supervisor"
    mkdir -p "$TMP/agents-root/hooks"
    mkdir -p "$TMP/agents-root/bin"
    mkdir -p "$TMP/agents-root/agents"
    mkdir -p "$TMP/agents-root/rules"
    touch "$TMP/agents-root/hooks/enforce-worktree.js"
    touch "$TMP/agents-root/bin/supervisor-report"
    touch "$TMP/agents-root/agents/detail-planner.md"
    touch "$TMP/agents-root/rules/test.md"

    # wip-state.sh mock (Pass-C 3-axis WIP filter, #1117 Step 3). `check <N>`
    # prints MOCK_WIP_STATE_GET_RESULT (default "none") and exits
    # MOCK_WIP_STATE_GET_RC (default 0). RC!=0 lets tests exercise the
    # fail-open branch (candidate included when WIP probe errors).
    # `check-many` (#1682) answers per number, MOCK_WIP_STATE_RESULT_<N> before the common result.
    # The script calls the wip-state.sh of its own checkout, so the script and what it
    # needs (fixture-tree.js finds it) are copied beside the mock and launched from there.
    node "$__LIB_SCRIPT_CHECKOUT_ROOT/tests/bin/feature-1682-companion/fixture-tree.js" "$TMP/agents-root"
    chmod +x "$TMP/agents-root/bin/github-issues/find-companion-issues.sh"
    # The callers launch "$FIND_SCRIPT" bare, so a launcher names the fixture as the
    # target checkout (the identifier namespace) by flag; a caller's own flag comes later and wins.
    FIND_SCRIPT="$TMP/find-companion-issues-launcher.sh"
    printf '#!/bin/bash\nexec bash %q --target-checkout-root %q "$@"\n' "$TMP/agents-root/bin/github-issues/find-companion-issues.sh" "$TMP/agents-root" > "$FIND_SCRIPT"
    chmod +x "$FIND_SCRIPT"
    cat > "$TMP/agents-root/bin/github-issues/wip-state.sh" <<'MOCKWIPSTATE'
#!/bin/bash
# args: check <N>  → print same|other|none, exit MOCK_WIP_STATE_GET_RC.
#       check-many --need <n> [--gh-max <n>] [--gh-timeout <s>] <N>...  → <N>\t<verdict> lines.
rc="${MOCK_WIP_STATE_GET_RC:-0}"
if [ "${1:-}" = "check-many" ]; then
    shift
    need=0
    nums=()
    while [ "$#" -gt 0 ]; do
        case "$1" in
            --need) need="$2"; shift 2 ;;
            --gh-max|--gh-timeout) shift 2 ;;
            *) nums+=("$1"); shift ;;
        esac
    done
    if [ "$need" -lt 1 ] || [ "${#nums[@]}" -eq 0 ]; then exit 2; fi
    if [ "$rc" -eq 0 ]; then
        for n in "${nums[@]}"; do
            [ "$need" -gt 0 ] || break
            one="MOCK_WIP_STATE_RESULT_$n"
            verdict="${!one:-${MOCK_WIP_STATE_GET_RESULT:-none}}"
            printf '%s\t%s\n' "$n" "$verdict"
            [ "$verdict" = "other" ] || need=$((need - 1))
        done
    fi
    echo "GH_CALLS=2" >&2
    [ "$rc" -eq 0 ] || echo "STOP_REASON=gh-failed" >&2
    exit "$rc"
fi
if [ "$rc" -ne 0 ]; then exit "$rc"; fi
echo "${MOCK_WIP_STATE_GET_RESULT:-none}"
exit 0
MOCKWIPSTATE
    chmod +x "$TMP/agents-root/bin/github-issues/wip-state.sh"
}

teardown_mock() {
    if [ -n "${TMP:-}" ] && [ -d "$TMP" ]; then
        PATH="${PATH#$TMP/mock-bin:}"
        export PATH
        rm -rf "$TMP" 2>/dev/null || true
    fi
    # Unset all dynamic GH_MOCK_* env-var families.
    for v in $(env | grep -oE '^(GH_MOCK_(VIEW|BODY_COMMENTS|CAND|ISSUE|SUBISSUES|SEARCH)|MOCK_WIP_STATE_RESULT)_[A-Za-z0-9_-]+' || true); do
        unset "$v"
    done
    unset GH_MOCK_LOG GH_MOCK_JS GH_MOCK_LIST GH_MOCK_REPO MOCK_REMOTE_RC 2>/dev/null || true
    unset MOCK_WIP_STATE_GET_RESULT MOCK_WIP_STATE_GET_RC 2>/dev/null || true
    # Non-mock tests run the real script with no namespace fixture.
    FIND_SCRIPT="$REAL_FIND_SCRIPT"
}

# Helper: extract column 3 (reason) from first stdout line.
reason_col3() {
    printf '%s\n' "$1" | head -1 | awk -F'\t' '{print $3}'
}
