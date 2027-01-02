[ "${TEST_FIXTURE_GROUP:-}" = "feature-2581-pr-marker-list" ] || { echo "run through the feature-2581-pr-marker-list entry" >&2; exit 1; }
# shellcheck shell=bash
# GitLab mirror of the GitHub cases: `closed_by` and the marker search, as raw API JSON through the caller's --jq.

GL_ROOT="$T/gl-checkout"
mkdir -p "$GL_ROOT/bin/github-issues" "$T/glbin"
cp "$FIND" "$GL_ROOT/bin/github-issues/find-pr-by-marker.sh"
if [ -d "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib" ]; then
    cp -R "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib" "$GL_ROOT/bin/github-issues/lib"
fi
cat > "$GL_ROOT/bin/detect-forge-type" <<'NODE'
"use strict";
const field = process.argv[process.argv.indexOf("--field") + 1];
process.stdout.write(field === "project" ? "acme/widgets\n" : "gitlab\n");
NODE
export GL_LOG="$T/glab.log"
cat > "$T/glbin/glab" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$GL_LOG"
if [ -n "${GL_FAIL_ON:-}" ]; then case "$*" in *"$GL_FAIL_ON"*) echo "502" >&2; exit 1 ;; esac; fi
case "$*" in
    *closed_by*) raw="${GL_CLOSED_BY:-[]}" ;;
    *merge_requests*) raw="${GL_MARKER:-[]}" ;;
    *) raw='{}' ;;
esac
while [ $# -gt 0 ]; do
    if [ "$1" = "--jq" ]; then printf '%s' "$raw" | jq -r "$2" | tr -d '\r'; exit 0; fi
    shift
done
printf '%s\n' "$raw"
EOF
chmod +x "$T/glbin/glab"
export PATH="$T/glbin:$PATH"

run_all_gl() {
    : > "$GL_LOG"
    OUT="$(run_with_timeout 30 bash "$GL_ROOT/bin/github-issues/find-pr-by-marker.sh" --all "$@" 2>"$T/err" | tr -d '\r'; exit "${PIPESTATUS[0]}")"
    RC=$?
    ERR="$(cat "$T/err")"
}

# mr <iid> <merged_at> <sha> <issue>
mr() {
    printf '{"iid":%s,"state":"merged","merged_at":"%s","merge_commit_sha":"%s","description":"Work.\\n\\n<!-- issue-close-pr-of: %s -->"}' "$1" "$2" "$3" "$4"
}
R311="$(mr 311 "$T1" "$SHA1" 42)"
R322="$(mr 322 "$T2" "$SHA2" 42)"
R333="$(mr 333 "$T3" "$SHA3" 42)"
R322_OTHER="$(mr 322 "$T2" "$SHA2" 420)"
R333_UNMERGED='{"iid":333,"state":"opened","merged_at":null,"merge_commit_sha":null,"description":"<!-- issue-close-pr-of: 42 -->"}'

case_begin "gitlab-union-in-merge-order" "bin/github-issues/lib/pr-marker-list.sh"
while IFS='|' read -r name closed marked want; do
    GL_CLOSED_BY="$closed" GL_MARKER="$marked" run_all_gl 42
    # shellcheck disable=SC2086
    assert_list "gitlab: $name" $want
done <<EOF
closed_by only, reversed input|[$R333,$R322,$R311]|[]|311:$SHA1 322:$SHA2 333:$SHA3
markers only, reversed input|[]|[$R322,$R311]|311:$SHA1 322:$SHA2
union|[$R322]|[$R333,$R311]|311:$SHA1 322:$SHA2 333:$SHA3
same MR from both sources|[$R322]|[$R322,$R311]|311:$SHA1 322:$SHA2
unmerged MR dropped|[$R333_UNMERGED,$R322]|[$R311]|311:$SHA1 322:$SHA2
marker of issue 420 dropped|[]|[$R322_OTHER,$R311]|311:$SHA1
EOF
case_end

# Only the single-PR lookup asks for a closing keyword; --all stays as it was, on both forges.
closing() { printf '%s' "${1/Work./"Closes #42"}"; }
case_begin "github-all-keeps-prs-without-a-closing-keyword" "bin/github-issues/find-pr-by-marker.sh"
MIXED="[$M322,$(closing "$M311")]"
GH_MOCK_SCENARIO=issue_task GH_MOCK_MARKER_PR_RAW="$MIXED" run_all 42
assert_list "github: --all lists the PR without a closing keyword" "311:$SHA1" "322:$SHA2"
single="$(GH_MOCK_SCENARIO=issue_task GH_MOCK_MARKER_PR_RAW="$MIXED" run_with_timeout 30 bash "$FIND" 42 2>/dev/null | tr -d '\r')"
assert_eq "$single" "PR_NUMBER=311
MERGE_COMMIT=$SHA1"
case_end

case_begin "gitlab-all-keeps-mrs-without-a-closing-keyword" "bin/github-issues/find-pr-by-marker.sh"
MIXED="[$R322,$(closing "$R311")]"
GL_MARKER="$MIXED" run_all_gl 42
assert_list "gitlab: --all lists the MR without a closing keyword" "311:$SHA1" "322:$SHA2"
single="$(GL_MARKER="$MIXED" run_with_timeout 30 bash "$GL_ROOT/bin/github-issues/find-pr-by-marker.sh" 42 2>/dev/null | tr -d '\r')"
assert_eq "$single" "PR_NUMBER=311
MERGE_COMMIT=$SHA1"
case_end

case_begin "gitlab-no-mr-lists-nothing" "bin/github-issues/find-pr-by-marker.sh"
run_all_gl 42
assert_no_pr "gitlab no MR: nothing listed" "$SHA1" "$SHA2" "$SHA3"
assert_asked "gitlab no MR: closed_by was asked" closed_by "$GL_LOG"
assert_asked "gitlab no MR: the marker search was asked" merge_requests "$GL_LOG"
case_end

case_begin "gitlab-lookup-failure-is-not-a-partial-list" "bin/github-issues/find-pr-by-marker.sh"
for fail_on in closed_by merge_requests; do
    GL_FAIL_ON="$fail_on" GL_CLOSED_BY="[$R322]" GL_MARKER="[$R311]" run_all_gl 42
    assert_eq "$([ "$RC" -ne 0 ] && echo failed || echo ok)" "failed"
    assert_no_pr "gitlab lookup failure: $fail_on lists nothing" "$SHA1" "$SHA2"
    assert_asked "gitlab lookup failure: $fail_on was asked" "$fail_on" "$GL_LOG"
done
case_end
