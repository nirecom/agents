[ "${TEST_FIXTURE_GROUP:-}" = "feature-2581-compose-prs" ] || { echo "run through the feature-2581-compose-prs entry" >&2; exit 1; }
# shellcheck shell=bash
# CHANGELOG.md is written once per PR, however many issues the PR has. The first write changes both documents, so it
# goes through the Git Data API; this stub adds those calls and hands every other one to the entry's Contents API stub.

export GH_CONTENTS_STUB="$T/ghbin/gh"
mkdir -p "$T/gitdata-bin"
cat > "$T/gitdata-bin/gh" <<'EOF'
#!/usr/bin/env bash
# Objects are files under $GH_REMOTE/.git-data, named by the fake SHA; only the ref update touches the documents.
D="$GH_REMOTE/.git-data"; mkdir -p "$D"
args="$*"
input="${args##*--input }"; input="${input%% --jq*}"
store() { local n; n="$1$(($(ls "$D" | wc -l) + 1))"; cat > "$D/$n"; echo "$n"; }
case "$args" in
    "api -X POST "*/git/blobs*) jq -r .content < "$input" | tr -d '\r\n' | base64 -d | store blob ;;
    "api -X POST "*/git/trees*) store tree < "$input" ;;
    "api -X POST "*/git/commits*)
        for a in "$@"; do case "$a" in message=*|tree=*) printf '%s\n' "$a" ;; esac; done | store commit ;;
    "api -X PATCH "*/git/refs/heads/main*)
        commit="$D/${args##*sha=}"
        while IFS=$'\t' read -r path sha; do
            cp "$D/$sha" "$GH_REMOTE/$path"
        done < <(jq -r '.tree[] | "\(.path)\t\(.sha)"' < "$D/$(sed -n 's/^tree=//p' "$commit")" | tr -d '\r')
        sed -n 's/^message=//p' "$commit" >> "$GH_REMOTE/puts.log" ;;
    "api "*/git/refs/heads/main*) echo parent0 ;;
    "api "*/git/commits/parent0*) echo tree0 ;;
    *) exec bash "$GH_CONTENTS_STUB" "$@" ;;
esac
EOF
chmod +x "$T/gitdata-bin/gh"
PATH="$T/gitdata-bin:$PATH"

CHLOG="$GH_REMOTE/CHANGELOG.md"
CHLOG_MARKER="feature%2F2581-part-3-pr303-changelog"

# reset_both: two issues in the History Notes, one bullet in the Changelog Notes.
reset_both() {
    reset $'- #4: ALPHA work\n- #5: BETA work'
    printf '## History Notes\n- #4: ALPHA work\n- #5: BETA work\n\n## Changelog Notes\n- OMEGA feature\n' > "$T/notes.md"
}
# docs_state: what both remote documents hold, and how many commits wrote them.
docs_state() {
    echo "history=$(entries "$HIST") changelog=$(entries "$CHLOG") bullet=$(grep -o 'OMEGA feature' "$CHLOG" | wc -l | tr -d ' ') commits=$(puts)"
}
changelog_markers() { ls "$T/plans/markers" | grep changelog; }

case_begin "both-documents-written-without-issue" "bin/compose-doc-append-entry"
reset_both
compose --closes-issues-count 2
assert_eq "rc=$RC $(docs_state)" "rc=0 history=2 changelog=1 bullet=1 commits=1"
assert_eq "$(changelog_markers)" "$CHLOG_MARKER"
CHLOG_PLAIN="$(cat "$CHLOG")"
compose --closes-issues-count 2
assert_eq "again rc=$RC $(docs_state)" "again rc=0 history=2 changelog=1 bullet=1 commits=1"
case_end

case_begin "changelog-written-once-per-pr" "bin/compose-doc-append-entry"
# Each order of the calls: whichever issue comes first writes the CHANGELOG entry.
for order in '#4 #5' '#5 #4'; do
    reset_both
    read -ra calls <<< "$order"
    for step in "${calls[0]}|history=2 changelog=1 bullet=1 commits=1" "${calls[1]}|history=3 changelog=1 bullet=1 commits=2" \
        "${calls[0]}|history=3 changelog=1 bullet=1 commits=2" "${calls[1]}|history=3 changelog=1 bullet=1 commits=2"; do
        compose --closes-issues-count 2 --issue "${step%%|*}" --all-issues '#4,#5' --prior-prs "$PRIOR"
        assert_eq "$order: ${step%%|*} rc=$RC $(docs_state)" "$order: ${step%%|*} rc=0 ${step#*|}"
    done
    assert_eq "$(changelog_markers)" "$CHLOG_MARKER"
    assert_eq "$(cat "$CHLOG")" "$CHLOG_PLAIN"
done
case_end
