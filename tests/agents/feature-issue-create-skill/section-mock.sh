# Mock factory: setup_mock, CANONICAL_BODY, teardown_mock
# Tests: bin/github-issues/issue-create-dispatch.sh
# Tags: scope:issue-specific
# The gh mock is written ONCE under IC_TMP_ROOT and put on PATH once; each case gets its
# own args log via setup_mock. Cases run in subshells (case-runner.sh), so env never leaks.

# Settings root: a fixture with empty private-info lists, so the outbound scan reaches its verdict.
mkdir -p "$IC_TMP_ROOT/agents-main" "$IC_TMP_ROOT/mock-bin" "$IC_TMP_ROOT/results" "$IC_TMP_ROOT/cwd"
: > "$IC_TMP_ROOT/agents-main/.private-info-blocklist"; : > "$IC_TMP_ROOT/agents-main/.private-info-allowlist"
export AGENTS_MAIN_ROOT="$IC_TMP_ROOT/agents-main"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/issue-create-artifact-fixture.sh"  # #2831: ica_claim_fresh, ica_case_artifact

# Neutral CWD: a github.com-origin fixture repo, so Phase 0a and the origin resolver see the
# same remote on every host instead of whatever repo the runner was launched from.
git init -q "$IC_TMP_ROOT/cwd"
git -C "$IC_TMP_ROOT/cwd" config core.hooksPath /dev/null
git -C "$IC_TMP_ROOT/cwd" remote add origin https://github.com/nirecom/agents.git
cd "$IC_TMP_ROOT/cwd"

# Resolver cache pre-seeded with exactly the row the default mock's GraphQL path writes, so
# cases never race on a cache write. R1/R3 re-point WORKFLOW_STATE_DIR to exercise the miss.
mkdir -p "$WORKFLOW_STATE_DIR/cache" "$WORKFLOW_PLANS_DIR"
IC_FIELD="PVTF_lAHOAMF_jc4BXf9EzhSsYwA"
printf 'nirecom/agents\tnirecom\t1\tPVT_kwHOAMF_jc4BXf9E\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    "$IC_FIELD" "$IC_FIELD" "$IC_FIELD" "$IC_FIELD" "$IC_FIELD" "$IC_FIELD" \
    > "$WORKFLOW_STATE_DIR/cache/project-resolve.tsv"

cat > "$IC_TMP_ROOT/mock-bin/gh" <<'MOCK_EOF'
#!/bin/bash
ARGS="$*"
# bin/user-block-guard's reads (api graphql / REST comment) go to the guard stub by absolute path on every OS.
# The wrapper's own `parent { number }` / projectsV2 / fields queries do not match and stay with this mock.
case "$ARGS" in
  api\ graphql\ *'query($owner:String!'*|api\ graphql\ *'query($id:ID!'*|api\ repos/*/issues/comments/[0-9]*)
    [ -n "${GH_GUARD_STUB_BIN:-}" ] && exec "$GH_GUARD_STUB_BIN/gh" "$@" ;;
esac
if [ -n "${GH_MOCK_ARGS_LOG:-}" ]; then
    printf '%s\n' "$ARGS" >> "$GH_MOCK_ARGS_LOG"
fi
case "$ARGS" in
  auth\ status*)
    echo "Token scopes: 'gist', 'project', 'read:org', 'repo'"
    exit 0 ;;
  label\ list\ *)
    # meta is included so make-parent's #1699 parent-eligibility guard sees the
    # label as already present and never invokes sync-labels.sh (that failure
    # path is pinned separately by tests/feat-1699-meta-parent-guard).
    printf 'type:task\nmeta\n'
    exit 0 ;;
  issue\ create\ *)
    # Default: same NUM for every create (back-compat with single-create tests).
    # Opt-in counter mode for bulk: when GH_MOCK_ISSUE_NUMS is a comma list, each
    # successive `issue create` consumes the next number in manifest order via a
    # file-based cursor (the mock runs once per gh call, so state must persist).
    if [ -n "${GH_MOCK_ISSUE_NUMS:-}" ]; then
        CURSOR_FILE="${GH_MOCK_CREATE_CURSOR:-/tmp/gh-mock-create-cursor}"
        IDX=0
        [ -f "$CURSOR_FILE" ] && IDX=$(cat "$CURSOR_FILE")
        IFS=',' read -ra NUMS <<< "$GH_MOCK_ISSUE_NUMS"
        NUM="${NUMS[$IDX]:-9999}"
        echo $((IDX + 1)) > "$CURSOR_FILE"
    else
        NUM="${GH_MOCK_NEW_ISSUE_NUM:-9999}"
    fi
    echo "https://github.com/nirecom/agents/issues/${NUM}"
    exit 0 ;;
  project\ item-add\ *)
    if [ "${GH_MOCK_PROJECT_FAIL:-0}" = "1" ]; then
        echo "error: project attach failed" >&2
        exit 1
    fi
    echo "PVTI_mock_item_id_9999"
    exit 0 ;;
  issue\ view\ *createdAt*)
    if [ "${GH_MOCK_CREATEDAT_EMPTY:-0}" = "1" ]; then
        echo ""; exit 0
    fi
    echo "2026-05-15"
    exit 0 ;;
  project\ item-edit\ *)
    if [ "${GH_MOCK_ITEM_EDIT_FAIL:-0}" = "1" ]; then
        echo "error: item-edit failed" >&2; exit 1
    fi
    exit 0 ;;
  issue\ reopen\ *)
    RNUM=$(echo "$ARGS" | awk '{print $3}')
    eval "RFAIL=\${GH_MOCK_REOPEN_FAIL_${RNUM}:-0}"
    if [ "$RFAIL" = "1" ]; then
        echo "error: cannot reopen issue $RNUM" >&2
        exit 1
    fi
    exit 0 ;;
  api\ graphql\ *issue\(number:\ *parent\ \{\ number\ \}*)
    # parent-ancestor-reopen.sh GraphQL parent detection
    # (bin/github-issues/lib/parent-number.sh): extract N from
    # `issue(number: N)` and read the SAME env vars as the REST arm.
    INUM=$(echo "$ARGS" | sed -n 's/.*issue(number: \([0-9]*\)).*/\1/p')
    eval "ABSENT=\${GH_MOCK_PARENT_ABSENT_${INUM}:-0}"
    if [ "$ABSENT" = "1" ]; then
        echo ""; exit 0
    fi
    eval "PNUM=\${GH_MOCK_PARENT_NUM_${INUM}:-}"
    echo "$PNUM"
    exit 0 ;;
  api\ repos/*/issues/*/comments\ *)
    # reopen-with-update.sh: list comments on an issue to find <!-- reopen-log --> marker
    if [ -n "${GH_MOCK_REOPEN_LOG_COMMENT_BODY:-}" ]; then
        printf '[{"id":999001,"body":"%s"}]\n' "$GH_MOCK_REOPEN_LOG_COMMENT_BODY"
    else
        echo "[]"
    fi
    exit 0 ;;
  api\ *-X\ PATCH\ *repos/*/issues/comments/*)
    # reopen-with-update.sh: PATCH to update the reopen-log comment
    exit 0 ;;
  api\ repos/*/issues/*\ --jq*)
    # parent-ancestor-reopen.sh: api repos/<owner>/<repo>/issues/<N> --jq .parent.number // empty
    INUM=$(echo "$ARGS" | awk '{print $2}' | awk -F/ '{print $NF}')
    eval "ABSENT=\${GH_MOCK_PARENT_ABSENT_${INUM}:-0}"
    if [ "$ABSENT" = "1" ]; then
        echo ""; exit 0
    fi
    eval "PNUM=\${GH_MOCK_PARENT_NUM_${INUM}:-}"
    echo "$PNUM"
    exit 0 ;;
  issue\ view\ *--json\ labels,title*)
    # #1699 parent-eligibility guard (lib/require-meta-parent.sh): one lookup of
    # the prospective parent's labels + title. Default fixture = an ELIGIBLE
    # parent (meta label + "Group: " title) so existing sub-of / bulk-sub-of
    # cases keep pinning what they always pinned. Per-issue override:
    #   GH_MOCK_LABELS_<N>="a,b"   GH_MOCK_TITLE_<N>="..."
    NUM=$(echo "$ARGS" | awk '{print $3}')
    if [ "${GH_MOCK_VIEW_FAIL:-0}" = "1" ]; then
        echo "error: could not fetch issue $NUM" >&2
        exit 1
    fi
    eval "VLABELS=\${GH_MOCK_LABELS_${NUM}:-meta}"
    eval "VTITLE=\${GH_MOCK_TITLE_${NUM}:-Group: mock parent}"
    LJSON=""
    IFS=',' read -ra LARR <<< "$VLABELS"
    for L in "${LARR[@]}"; do
        [ -z "$L" ] && continue
        [ -n "$LJSON" ] && LJSON="${LJSON},"
        LJSON="${LJSON}{\"name\":\"${L}\"}"
    done
    PAYLOAD="{\"labels\":[${LJSON}],\"title\":\"${VTITLE}\"}"
    JQ_EXPR=""
    PREV=""
    for A in "$@"; do
        [ "$PREV" = "--jq" ] && JQ_EXPR="$A"
        PREV="$A"
    done
    if [ -n "$JQ_EXPR" ]; then
        printf '%s\n' "$PAYLOAD" | jq -r "$JQ_EXPR"
    else
        printf '%s\n' "$PAYLOAD"
    fi
    exit 0 ;;
  issue\ view\ *--json\ id*)
    # Extract issue number from args (positional after "issue view")
    NUM=$(echo "$ARGS" | awk '{print $3}')
    echo "I_kwDOmock${NUM}"
    exit 0 ;;
  api\ graphql\ *databaseId*)
    # Fix #713: dispatch now fetches databaseId via GraphQL API instead of gh issue view.
    # Extract issue number from the query string (issue(number: N)) and return a
    # deterministic integer derived from it. The caller uses --jq so return just the value.
    if [ "${GH_MOCK_GRAPHQL_DBID_FAIL:-0}" = "1" ]; then
        echo "error: graphql request failed" >&2
        exit 1
    fi
    NUM=$(echo "$ARGS" | sed 's/.*issue(number: \([0-9]*\)).*/\1/')
    echo "${NUM}000"
    exit 0 ;;
  issue\ view\ *--json\ body*)
    # reopen-with-update.sh: fetch current issue body
    echo "${GH_MOCK_ISSUE_BODY:-}"
    exit 0 ;;
  issue\ view\ *--json\ state*)
    NUM=$(echo "$ARGS" | awk '{print $3}')
    eval "STATE=\${GH_MOCK_ISSUE_STATE_${NUM}:-OPEN}"
    echo "$STATE"
    exit 0 ;;
  issue\ edit\ *--add-label*)
    # reopen-with-update.sh: add status:regressed label
    if [ "${GH_MOCK_LABEL_FAIL:-0}" = "1" ]; then
        echo "error: label not found" >&2
        exit 1
    fi
    exit 0 ;;
  issue\ edit\ *--body*)
    # reopen-with-update.sh: update issue body
    exit 0 ;;
  issue\ comment\ *)
    exit 0 ;;
  api\ *-X\ POST*sub_issues*)
    if [ "${GH_MOCK_SUBISSUE_API_FAIL:-0}" = "1" ]; then
      echo "error: sub-issue attach failed" >&2
      exit 1
    fi
    # Opt-in per-attach failure: GH_MOCK_SUBISSUE_FAIL_FROM=N fails the Nth (and
    # later) sub_issues POST while letting earlier ones succeed. File-based cursor
    # counts attaches across the per-call mock processes.
    if [ -n "${GH_MOCK_SUBISSUE_FAIL_FROM:-}" ]; then
      ATTACH_CURSOR="${GH_MOCK_SUBISSUE_CURSOR:-/tmp/gh-mock-subissue-cursor}"
      ACOUNT=0
      [ -f "$ATTACH_CURSOR" ] && ACOUNT=$(cat "$ATTACH_CURSOR")
      ACOUNT=$((ACOUNT + 1))
      echo "$ACOUNT" > "$ATTACH_CURSOR"
      if [ "$ACOUNT" -ge "$GH_MOCK_SUBISSUE_FAIL_FROM" ]; then
        echo "error: sub-issue attach #${ACOUNT} failed" >&2
        exit 1
      fi
    fi
    exit 0 ;;
  repo\ view\ *nameWithOwner*)
    echo "nirecom/agents"
    exit 0 ;;
  repo\ view\ *--json\ owner,name*)
    echo "nirecom/agents"
    exit 0 ;;
  issue\ view\ *--json\ url*)
    NUM=$(echo "$ARGS" | awk '{print $3}')
    echo "https://github.com/nirecom/agents/issues/${NUM}"
    exit 0 ;;
  api\ graphql\ *projectsV2*)
    case "$ARGS" in
      *"| length"*) echo "1"; exit 0 ;;
      *) printf '{"id":"PVT_kwHOAMF_jc4BXf9E","number":1,"ownerLogin":"nirecom"}\n'; exit 0 ;;
    esac ;;
  api\ graphql\ *fields*|api\ graphql\ *projectId*)
    case "$ARGS" in
      *"hasNextPage"*) echo "false"; exit 0 ;;
      *"endCursor"*)   echo ""; exit 0 ;;
      *) echo "PVTF_lAHOAMF_jc4BXf9EzhSsYwA"; exit 0 ;;
    esac ;;
  api\ graphql\ *projectItems*)
    echo ""; exit 0 ;;
  *)
    echo "MOCK GH: no match for args=$ARGS" >&2
    exit 2 ;;
esac
MOCK_EOF
chmod +x "$IC_TMP_ROOT/mock-bin/gh"
# bin/user-block-guard reads the old issue via `gh api graphql` through node, which never reaches the
# bash mock above on Windows; the helper's gh.exe stub answers it (no <user> block). Installed before
# the mock-bin PATH prepend so the bash mock stays first for the wrappers.
# shellcheck source=/dev/null
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/gh-guard-fetch-stub.sh"
gh_guard_fetch_stub_install "$IC_TMP_ROOT/guard-stub"
export PATH="$IC_TMP_ROOT/mock-bin:$PATH"

TMP=""

# setup_mock — per-case scratch dir and args log; the mock itself is shared (written above).
setup_mock() {
    TMP="$(mktemp -d "$IC_TMP_ROOT/case.XXXXXX")"
    export GH_MOCK_ARGS_LOG="$TMP/gh-args.log"; : > "$GH_MOCK_ARGS_LOG"
    # #2831: a case-private claim for direct issue-create.sh runs (the dispatcher takes its own).
    ica_claim_fresh "$TMP" nirecom/agents
}

# Canonical body for tests that don't specifically exercise schema validation
# but still pass through the validation block (S2/S4/S5/S6). Tests that exit
# before validation (S3/S7-S11) don't need this.
CANONICAL_BODY="Background: test\nChanges: test"

# teardown_mock — the case runs in its own subshell, so env needs no unset; only the dir goes.
teardown_mock() {
    if [[ -n "${TMP:-}" && -d "$TMP" ]]; then
        rm -rf "${TMP:?}"
    fi
    TMP=""
}
