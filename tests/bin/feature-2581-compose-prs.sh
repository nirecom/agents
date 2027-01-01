#!/usr/bin/env bash
# Tests: bin/lib/compose-doc-append/prs.sh, bin/compose-doc-append-entry
# Tags: TL2, bin, compose-doc-append, doc-append, history, prior-prs, per-issue, idempotency, gh-mock, table-driven, scope:issue-specific, pwsh-not-required
# #2581: one history entry per issue over several PRs (`--issue <ref>`, `--prior-prs <list>`), one call per issue.
# compose runs for real, non-dry, against a file-backed fake of the GitHub Contents API.
# `--prior-prs` is `<number>:<commit>[,<number>:<commit>…]`; `--all-issues` is `<ref>[,<ref>…]`, its first ref being
# the first issue, which also takes every bullet that names no listed issue. A bare `#N` belongs to the `--repo` repo.
# TL3 gap (what this test does NOT catch):
# - the real GitHub API, and a concurrent writer changing docs/history.md between two per-issue calls.
# Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

T="$(make_tmp)"; readonly T
trap 'rm -rf "$T"' EXIT
harness_isolate "$T/iso"
mkdir -p "$T/state" "$T/plans" "$T/cwd" "$T/ghbin"
export WORKFLOW_STATE_DIR="$T/state" WORKFLOW_PLANS_DIR="$T/plans"
unset CLAUDE_CODE_SESSION_ID
# compose runs from a copy, so the real outbound scanner reads a fixture blocklist, never the developer's private one.
CHECKOUT="$T/checkout"
mkdir -p "$CHECKOUT/hooks"
cp -R "$SCRIPT_CHECKOUT_ROOT/bin" "$CHECKOUT/bin"
cp -R "$SCRIPT_CHECKOUT_ROOT/hooks/lib" "$CHECKOUT/hooks/lib"
harness_git_init "$CHECKOUT" || { echo "fixture repo not created" >&2; exit 1; }
echo "f2581-fixture-never-present-token" > "$CHECKOUT/.private-info-blocklist"
: > "$CHECKOUT/.private-info-allowlist"
COMPOSE="$CHECKOUT/bin/compose-doc-append-entry"

export GH_REMOTE="$T/remote"
cat > "$T/ghbin/gh" <<'EOF'
#!/usr/bin/env bash
# File-backed Contents API: GET serves $GH_REMOTE/<path>, PUT replaces it and appends its message to puts.log.
args="$*"
case "$args" in
    "auth status"*) echo "Token scopes: 'repo'"; exit 0 ;;
    "pr view "*) echo "a PR title"; exit 0 ;;
    "api -X PUT "*)
        path="${4#*/contents/}"
        body="$(cat "${args##*--input }")"
        printf '%s' "$body" | jq -r .content | tr -d '\r\n' | base64 -d > "$GH_REMOTE/$path"
        printf '%s' "$body" | jq -r .message | tr -d '\r' >> "$GH_REMOTE/puts.log"
        exit 0 ;;
    "api "*"/contents/"*)
        path="${2#*/contents/}"; path="${path%%\?*}"
        [ -f "$GH_REMOTE/$path" ] || { echo "HTTP 404" >&2; exit 1; }
        printf '{"sha":"0123456","content":"%s"}\n' "$(base64 < "$GH_REMOTE/$path" | tr -d '\r\n')"
        exit 0 ;;
    "api "*) echo main; exit 0 ;;
esac
echo "gh stub: unexpected call: $args" >&2
exit 1
EOF
chmod +x "$T/ghbin/gh"
export PATH="$T/ghbin:$PATH"
cd "$T/cwd" || exit 1

BRANCH=feature/2581-part-3
LAST=303
LAST_SHA=cccccccc3333333333333333333333333333cccc
SHA_A=aaaaaaaa1111111111111111111111111111aaaa
SHA_B=bbbbbbbb2222222222222222222222222222bbbb
PRIOR="301:$SHA_A,302:$SHA_B"
HIST="$GH_REMOTE/docs/history.md"
SEED=$'# History\n\n### FEATURE: seed entry (2026-01-01, 1234567)\nBackground: seed.\nChanges: seed.\n'

# reset <notes bullet lines>: empty plans dir, seeded remote, notes with these History Notes.
reset() {
    rm -rf "$T/plans" "$GH_REMOTE"
    mkdir -p "$T/plans" "$GH_REMOTE/docs"
    printf '%s' "$SEED" > "$HIST"
    printf '# Changelog\n' > "$GH_REMOTE/CHANGELOG.md"
    : > "$GH_REMOTE/puts.log"
    printf '## History Notes\n%s\n\n## Changelog Notes\n- (none)\n' "$1" > "$T/notes.md"
}

# compose <args…>: RC, ERR, and ADDED = the text this call added to the remote history.
compose() {
    cp "$HIST" "$T/before.md"
    run_with_timeout 90 bash "$COMPOSE" --notes "$T/notes.md" --branch "$BRANCH" --pr "$LAST" --merge-commit "$LAST_SHA" \
        --background "a title" --repo o/r "$@" >"$T/out" 2>"$T/err"
    RC=$?
    ERR="$(cat "$T/err")"
    ADDED="$(diff "$T/before.md" "$HIST" | sed -n 's/^> //p')"
}

entries() { grep -c '^### ' "$1"; }
puts() { grep -c . "$GH_REMOTE/puts.log"; }

# check_entry <name> <words that must be in the added entry> <words that must not>
check_entry() {
    local name="$1" why="" w
    [ "$RC" -eq 0 ] || why="rc=$RC"
    [ "$(grep -c '^### ' <<< "$ADDED")" = 1 ] || why="$why not exactly one entry"
    for w in $2; do [[ "$ADDED" == *"$w"* ]] || why="$why lacks $w"; done
    for w in $3; do [[ "$ADDED" != *"$w"* ]] || why="$why has $w"; done
    if [ -z "$why" ]; then pass "$name"; else fail "$name" "$why added=[$ADDED] err=[$ERR]"; fi
}

# assert_refused <name> <named option> <args…>: fails on the value before anything is written.
assert_refused() {
    local name="$1" option="$2" why=""; shift 2
    compose "$@"
    [ "$RC" -ne 0 ] || why="rc=0"
    [[ "$ERR" == *"$option"* && "$ERR" != *"unknown argument"* ]] || why="$why not refused for its value"
    [ "$(puts)" = 0 ] && [ -z "$ADDED" ] || why="$why wrote to the remote"
    [ -z "$(find "$T/plans" -type f)" ] || why="$why left $(find "$T/plans" -type f)"
    if [ -z "$why" ]; then pass "$name"; else fail "$name" "$why err=[$ERR]"; fi
}

case_begin "output-unchanged-without-new-options" "bin/compose-doc-append-entry"
reset $'- #4: ALPHA work\n- BETA work'
compose --closes-issues-count 1
TODAY="$(date +%F)"
assert_eq "$RC" 0
assert_eq "$ADDED" "
### FEATURE: PR #303 — $BRANCH ($TODAY, $LAST_SHA, #303)
Background: a title
Changes: #4: ALPHA work;BETA work <!-- compose-doc-append-sentinel: branch=$BRANCH pr=#303 -->"
assert_eq "$(cat "$GH_REMOTE/puts.log")" "docs(history): record PR #303"
assert_eq "$(ls "$T/plans/markers")" "feature%2F2581-part-3-pr303-history"
compose --closes-issues-count 1
assert_eq "$(entries "$HIST") $(puts)" "2 1"
case_end

case_begin "prior-prs-listed-in-entry" "bin/lib/compose-doc-append/prs.sh"
while IFS='|' read -r name prior want; do
    reset '- #4: ALPHA work'
    compose --closes-issues-count 1 --issue '#4' --prior-prs "$prior"
    check_entry "prior PRs: $name" "#303 ${LAST_SHA:0:7} ALPHA $want" ""
done <<EOF
two before the last|$PRIOR|#301 ${SHA_A:0:7} #302 ${SHA_B:0:7}
one before the last|302:$SHA_B|#302 ${SHA_B:0:7}
EOF
case_end

case_begin "bullets-assigned-by-issue-number" "bin/lib/compose-doc-append/prs.sh"
# all: the --all-issues value, omitted when empty. calls: one call per issue, in this order.
# want: per call, the words its entry has; every other word of the notes must be absent from it.
while IFS='~' read -r name notes all calls want; do
    reset "$(printf '%b' "$notes")"
    words="$(grep -oE '\b[A-Z]{4,}\b' <<< "$notes" | sort -u | tr '\n' ' ')"
    read -ra issues <<< "$calls"
    i=0
    while IFS= read -r -d '/' has; do
        issue="${issues[$i]}"; absent=""
        for w in $words; do [[ " $has " == *" $w "* ]] || absent="$absent $w"; done
        compose --closes-issues-count "${#issues[@]}" --issue "$issue" ${all:+--all-issues "$all"} --prior-prs "$PRIOR"
        check_entry "$name, entry of $issue" "#301 ${SHA_A:0:7} #302 ${SHA_B:0:7} #303 ${LAST_SHA:0:7} $has" "$absent"
        i=$((i + 1))
    done <<< "$want"
    assert_eq "$(entries "$HIST")" "$((${#issues[@]} + 1))"
done <<'EOF'
one issue, no list~- #4: ALPHA work\n- BETA work\n- #99: GAMMA work~~#4~ALPHA BETA GAMMA/
one issue, list of one~- #4: ALPHA work\n- BETA work\n- #99: GAMMA work~#4~#4~ALPHA BETA GAMMA/
bullets split by number~- #4: ALPHA work\n- #5: BETA work~#4,#5~#4 #5~ALPHA/BETA/
number in mid-sentence~- ALPHA for #4, done\n- BETA (#5)~#4,#5~#4 #5~ALPHA/BETA/
bullet naming both issues~- #4: ALPHA work\n- #4 and #5: GAMMA work\n- #5: BETA work~#4,#5~#4 #5~ALPHA GAMMA/BETA GAMMA/
no number, first in the list only~- #4: ALPHA work\n- DELTA work\n- #5: BETA work~#5,#4~#4 #5~ALPHA/BETA DELTA/
unlisted number only~- #4: ALPHA work\n- #99: GAMMA work\n- #5: BETA work~#5,#4~#4 #5~ALPHA/BETA GAMMA/
listed and unlisted number~- #4 and #99: ALPHA work\n- #5: BETA work~#5,#4~#4 #5~ALPHA/BETA/
issue without a bullet~- #4: ALPHA work\n- BETA work~#4,#5~#4 #5~ALPHA BETA//
one number prefixes the other~- #42: BETA work\n- #4: ALPHA work~#42,#4~#4 #42~ALPHA/BETA/
same number in two repos~- o/r#4: ALPHA work\n- x/y#4: BETA work~x/y#4,o/r#4~o/r#4 x/y#4~ALPHA/BETA/
bare number is the --repo repo~- #4: ALPHA work\n- x/y#4: BETA work~x/y#4,o/r#4~#4 x/y#4~ALPHA/BETA/
qualified bullet and call, bare list~- #4: ALPHA work\n- o/r#4: GAMMA work\n- #5: BETA work~#5,#4~o/r#4 #5~ALPHA GAMMA/BETA/
EOF
reset $'- #4: ALPHA work\n- #99: BETA work'
compose --closes-issues-count 0 --issue '#4' --prior-prs "$PRIOR"
check_entry "count 0 without a list is one issue" "#301 #302 #303 ALPHA BETA" ""
case_end

case_begin "rerun-adds-no-entry-per-issue" "bin/compose-doc-append-entry"
reset $'- #4: ALPHA work\n- #5: BETA work'
ALL='#5,#4,x/y#4'
for issue in '#4' '#5' 'x/y#4'; do
    compose --closes-issues-count 3 --issue "$issue" --all-issues "$ALL" --prior-prs "$PRIOR"
    assert_eq "$issue rc=$RC entries=$(grep -c '^### ' <<< "$ADDED")" "$issue rc=0 entries=1"
done
# o/r#4 is the issue already recorded as #4.
for issue in '#4' '#5' 'x/y#4' 'o/r#4'; do
    compose --closes-issues-count 3 --issue "$issue" --all-issues "$ALL" --prior-prs "$PRIOR"
    assert_eq "$issue again rc=$RC added=[$ADDED]" "$issue again rc=0 added=[]"
done
assert_eq "entries=$(entries "$HIST") puts=$(puts)" "entries=4 puts=3"
case_end

case_begin "bad-issue-or-prior-prs-writes-nothing" "bin/compose-doc-append-entry"
while IFS='|' read -r option value; do
    reset '- #4: ALPHA work'
    if [ "$option" = --issue ]; then assert_refused "--issue '$value'" --issue --closes-issues-count 1 --prior-prs "$PRIOR" --issue "$value"
    else assert_refused "--prior-prs '$value'" --prior-prs --closes-issues-count 1 --issue '#4' --prior-prs "$value"; fi
done <<EOF
--issue|abc
--issue|#
--issue|o/r
--issue|#4x
--issue|#4;rm
--issue|../r#4
--prior-prs|abc
--prior-prs|301
--prior-prs|301:
--prior-prs|:$SHA_A
--prior-prs|301:nothex
--prior-prs|301:abc12
--prior-prs|#x:$SHA_A
--prior-prs|301:$SHA_A,302
EOF
for option in --issue --prior-prs --all-issues; do
    reset '- #4: ALPHA work'
    assert_refused "$option without a value" "$option" --closes-issues-count 1 "$option"
done
case_end

case_begin "bad-all-issues-writes-nothing" "bin/compose-doc-append-entry"
# The issue is #4 in every row; an empty row is an empty value.
while IFS='|' read -r name value; do
    reset '- #4: ALPHA work'
    assert_refused "--all-issues: $name" --all-issues --closes-issues-count 2 --issue '#4' --all-issues "$value" --prior-prs "$PRIOR"
done <<'EOF'
issue not listed|#5,#42
only the other repo's number listed|#5,x/y#4
duplicate|#4,#5,#4
duplicate in two spellings|#4,o/r#4
empty value|
empty first element|,#4
empty middle element|#4,,#5
empty last element|#4,
no number sign|#4,5
trailing text|#4,#5x
shell text|#4,#5;rm
path-like repo|#4,../r#5
space in the list|#4, #5
EOF
reset '- #4: ALPHA work'
assert_refused "--all-issues without --issue" --all-issues --closes-issues-count 2 --all-issues '#4,#5' --prior-prs "$PRIOR"
reset '- #4: ALPHA work'
assert_refused "--issue, count 2, no list" --all-issues --closes-issues-count 2 --issue '#4' --prior-prs "$PRIOR"
case_end

export TEST_FIXTURE_GROUP=feature-2581-compose-prs
# shellcheck source=feature-2581-compose-prs/changelog-cases.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2581-compose-prs/changelog-cases.sh"

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
