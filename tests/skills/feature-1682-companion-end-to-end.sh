#!/usr/bin/env bash
# tests/skills/feature-1682-companion-end-to-end.sh
# Tests: skills/clarify-intent/scripts/precheck-companions.sh, skills/clarify-intent/scripts/companion-search.sh, bin/github-issues/find-companion-issues.sh, bin/github-issues/find-companion-issues/main.js
# Tags: feature-1682, clarify-intent, companion-issues, precheck, TL2, scope:issue-specific, pwsh-not-required, test-lang-exception:e2e
# #1682: the whole pre-check, with only gh faked, ends for an issue full of generic words, within the gh call caps.
# TL3 gap (what this test does NOT catch): the answers, latency and rate limits of the real GitHub, and the real
#   gh binary's process tree.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via
#   bin/check-verification-gate.sh category: skill-orchestration.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/script-checkout-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/script-checkout-fixture.sh"
TMP_ROOT="$(make_tmp)"; readonly TMP_ROOT
TOKEN_ALL="e2e$$x$RANDOM"; readonly TOKEN_ALL
harness_isolate "$TMP_ROOT/iso"
export TEST_FIXTURE_GROUP=feature-1682-precheck-supervision
# For snapshot, left, kill_own, eq, eq_left and the readers of a case's out, rc and record.
# shellcheck source=tests/agents/feature-1682-precheck-supervision/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/agents/feature-1682-precheck-supervision/_lib.sh"
trap 'cd / && kill_own; rm -rf "$TMP_ROOT"' EXIT

# Everything the run starts lies under this path, so its command line shows whose process it is.
RUN_DIR="$TMP_ROOT/$TOKEN_ALL-run"
ROOT="$RUN_DIR/checkout"
FAKES="$RUN_DIR/fakes"
mkdir -p "$RUN_DIR/tools" "$FAKES" "$ROOT/rules" "$TMP_ROOT/tmp" "$TMP_ROOT/empty-transcripts" "$TMP_ROOT/c/control"
script_checkout_fixture_copy "$ROOT" bin hooks skills/clarify-intent || { echo "fixture checkout failed" >&2; exit 1; }
cp -R "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-1682-companion" "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-1682-wip-check-many" "$FAKES/"
# The WIP check passes its query by -f, the extraction on stdin.
cat > "$RUN_DIR/tools/gh" <<'GH'
#!/usr/bin/env bash
case " $*" in *" -f query="*) exec node "$FAKES/feature-1682-wip-check-many/gh-mock.js" "$@" ;; esac
exec node "$FAKES/feature-1682-companion/fake-gh.js" "$@"
GH
chmod +x "$RUN_DIR/tools/gh"

WORDS=""
for n in $(seq 10 39); do WORDS="$WORDS generic$n"; : > "$ROOT/rules/generic$n.md"; done
# 201 by reference, 202 the same but held by another session, 203 by search and file name only.
jq -n --arg words "${WORDS# }" '{repo: "example-org/widgets", primary: 100,
  issues: {"100": {title: $words, body: "\($words) in src/pine.sh, see #201 #202 \($words)"},
    "201": {title: "Cedar note", body: ""}, "202": {title: "Birch note", body: ""}, "203": {title: "Maple note", body: "lib/pine.sh"}},
  search: ($words | split(" ") | map({key: ., value: [100, 203]}) | from_entries)}' > "$RUN_DIR/store.json"
cat > "$RUN_DIR/board.json" <<'BOARD'
{"projects": [{"id": "PVT_main", "number": 7, "fields": [{"id": "FS_status", "name": "Status", "options": ["Todo", "In Progress", "Done"]}, {"id": "FT_sid", "name": "session-id"}]}],
 "issues": {"201": {"items": []}, "203": {"items": []},
  "202": {"items": [{"id": "PVTI_1", "project": "PVT_main", "selects": {"FS_status": "In Progress"}, "texts": {"FT_sid": "other-sid"}}]}}}
BOARD

for host in github gitlab; do
    harness_git_init "$TMP_ROOT/$host"
    git -C "${TMP_ROOT:?}/$host" remote add origin "https://$host.com/example-org/widgets.git"
done
unset COMPANION_PID_DIR COMPANION_NAME_PREFIX COMPANION_LIMITS COMPANION_OUTER_STOP_SEC COMPANION_OUTER_TIMEOUT_SEC
unset WIP_STATE_STATUS_FIELD_ID WIP_STATE_SESSION_ID_FIELD_ID
unset _ISSUE_CREATE_INTERNAL_OWNER _ISSUE_CREATE_INTERNAL_PROJECT_NUM _ISSUE_CREATE_INTERNAL_PROJECT_ID
export CLAUDE_CODE_SESSION_ID="own-sid" CLAUDE_TRANSCRIPT_BASE_DIR="$TMP_ROOT/empty-transcripts"
FAKES="$(np "$FAKES")"
COMPANION_FAKE_STORE="$(np "$RUN_DIR/store.json")"
GHM_FIXTURE="$(np "$RUN_DIR/board.json")"
export FAKES COMPANION_FAKE_STORE GHM_FIXTURE PATH="$RUN_DIR/tools:$PATH" AGENTS_MAIN_ROOT="$ROOT" TMPDIR="$TMP_ROOT/tmp"

# precheck <case> <github|gitlab> — one real run; leaves out, err, rc, extract.log and wip.log in the case's directory.
precheck() {
    local d="$TMP_ROOT/c/$1" rc=0
    mkdir -p "$d"
    : > "$d/extract.log"
    : > "$d/wip.log"
    ( cd "$TMP_ROOT/$2" && COMPANION_FAKE_LOG="$(np "$d/extract.log")" GHM_LOG="$(np "$d/wip.log")" run_with_timeout 100 \
        bash "$ROOT/skills/clarify-intent/scripts/precheck-companions.sh" --seed 100 --exclude 100 --session "sid-$TOKEN_ALL-$1" ) > "$d/out" 2> "$d/err" || rc=$?
    printf '%s\n' "$rc" > "$d/rc"
}
lines() { wc -l < "$TMP_ROOT/c/$1" | tr -d ' '; }
cap() { node -p 'require(process.argv[1]).DEFAULTS[process.argv[2]]' "$(np "$ROOT/bin/github-issues/find-companion-issues/limits.js")" "$1" | tr -d '\r'; }

precheck wide github

case_begin "generic-words-still-give-the-candidates" "bin/github-issues/find-companion-issues.sh"
eq "the unsearched words make it partial, and say so" "3 partial call-cap" "$(rc_of wide) $(status_of wide) $(out wide | awk -F'\t' '$1 == "NOTICE" { print $2 }' | tr '\n' ' ' | sed 's/ $//')" wide
eq "the free candidates are listed, the held one is not" $'201\txref\tchecked\n203\tfile:pine.sh\tchecked' "$(out wide | awk -F'\t' -v OFS='\t' '$1 ~ /^[0-9]+$/ { print $1, $3, $8 }')" wide
case_end

case_begin "generic-words-stay-within-the-call-caps" "bin/github-issues/find-companion-issues/main.js"
SEARCHES="$(grep -c '"kind":"search"' "$TMP_ROOT/c/wide/extract.log")"
WIP_CALLS="$(lines wide/wip.log)"
TOTAL=$(($(lines wide/extract.log) + WIP_CALLS))
eq "30 words use the search slot up and no more" "$(cap searchCalls)" "$SEARCHES" wide
eq "the WIP check ran, within its slot" "yes" "$([ "$WIP_CALLS" -gt 0 ] && [ "$WIP_CALLS" -le "$(cap wipCalls)" ] && echo yes || echo "no: $WIP_CALLS")" wide
eq "every gh call together is within the total" "yes" "$([ "$TOTAL" -gt "$SEARCHES" ] && [ "$TOTAL" -le "$(cap ghTotal)" ] && echo yes || echo "no: $TOTAL")" wide
eq "and it is the count the run reports" "$TOTAL" "$(tr -d '\r' < "$TMP_ROOT/c/wide/err" | sed -n 's/^\[companion\] GH_CALLS=//p')" wide
case_end

case_begin "call-cap-reason-reaches-stderr" "skills/clarify-intent/scripts/companion-search.sh"
eq "the reason of the cut search is on stderr, once" "1" "$(tr -d '\r' < "$TMP_ROOT/c/wide/err" | grep -c '^\[companion\] REASON=call-cap phase=search ')" wide
case_end

case_begin "wide-run-is-recorded-and-leaves-nothing" "skills/clarify-intent/scripts/precheck-companions.sh"
RUN_ID="$(run_id wide)"
eq "the record carries the RUN_ID printed" "${RUN_ID:-<missing>} partial 201 203" "$(rec wide '[.run_id, .status, (.candidates[] | .number)] | map(tostring) | join(" ")')" wide
eq "no temporary file is left" "3 0" "$(rc_of wide) $(find "$TMP_ROOT/tmp" -mindepth 1 | wc -l | tr -d ' ')" wide
# The control process shows that the search finds what still runs.
node "$(np "$SCRIPT_CHECKOUT_ROOT/tests/agents/feature-1682-precheck-supervision/standin.js")" "$(np "$TMP_ROOT/c/control")" "$TOKEN_ALL-control" 40 >/dev/null 2>&1 &
for _ in $(seq 1 50); do [ -s "$TMP_ROOT/c/control/started" ] && break; sleep 0.1; done
snapshot run
eq_left "no process is left" "control:yes run:0" "control:$([ "$(left control)" != 0 ] && echo yes) run:$(left run)" 'control|run' wide
case_end

case_begin "other-forge-is-skipped-without-gh" "skills/clarify-intent/scripts/companion-search.sh"
precheck forge gitlab
eq "a GitLab checkout: exit 1, skipped" "1 skipped" "$(rc_of forge) $(status_of forge)" forge
eq "no gh call, and the record says skipped" "0 0 skipped 0" "$(lines forge/extract.log) $(lines forge/wip.log) $(rec forge '"\(.status) \(.candidates | length)"')" forge
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
