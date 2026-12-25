#!/bin/bash
# tests/hooks/feature-2099-complexity-stage-routing/tl3-selection-cases.sh
# Tests: bin/select-tests.sh, tests/skills/TL3-complexity-stage-routing-live-judge.sh
# Tags: complexity, routing, tl3, test-selection, scope:issue-specific
# Sourced by tl3-gate-cases.sh, which defines D2099G_LANE and sources the repo-settings fixture.
# GATE-3..4: does the selector pick the live-judge lane when, and only when, it should (#3333)?
# TL3 gap: the lane's real run. RUN_TL3=on on a change to a declared target runs it.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "tl3-selection-cases.sh: source only" >&2; exit 1; fi

D2099G_OTHER="TL3-other-lane.sh"

# d2099g_lane_targets: the paths the lane's `# Tests:` line declares, one per line.
d2099g_lane_targets() {
    sed -n '1,10s/^# Tests: //p' "$D2099G_LANE" | tr -d '\r' | tr ',' '\n' | sed 's/^ *//; s/ *$//; /^$/d'
}

# d2099g_commit <repo> <message>
d2099g_commit() {
    git -C "${1:?}" add -A
    git -C "${1:?}" -c user.name=test -c user.email=test@example.com -c commit.gpgsign=false commit -q -m "$2"
}

# d2099g_selection_repo <repo>: the lane, a TL3 declaring another file, and a dependency-free stand-in for
# every target the lane declares, all in the commit tagged `base`.
d2099g_selection_repo() {
    local repo="${1:?}" t
    harness_git_init "$repo"
    git -C "${repo:?}" config core.autocrlf false
    mkdir -p "$repo/tests/skills" "$repo/hooks" "$repo/src"
    cp "$SCRIPT_CHECKOUT_ROOT/.agents.json" "$repo/.agents.json"
    cp "$D2099G_LANE" "$repo/tests/skills/"
    printf '#!/bin/bash\n# Tests: hooks/other-lane-target.js\n# Tags: TL3\n' > "$repo/tests/skills/$D2099G_OTHER"
    printf 'module.exports = 1;\n' | tee "$repo/hooks/other-lane-target.js" > "$repo/src/unrelated.js"
    while IFS= read -r t; do
        mkdir -p "$repo/$(dirname "$t")"
        case "$t" in
            *.md) printf 'plain text\n' ;;
            *.js) printf 'module.exports = 1;\n' ;;
            *) printf '#!/bin/bash\n' ;;
        esac > "$repo/$t"
    done < <(d2099g_lane_targets)
    d2099g_commit "$repo" base
    git -C "${repo:?}" tag base
}

# d2099g_change <repo> <path>: HEAD becomes base plus one commit that changes only <path>.
d2099g_change() {
    git -C "${1:?}" reset -q --hard base
    printf '\n' >> "$1/$2"
    d2099g_commit "$1" "change $2"
}

# d2099g_select <selector-checkout> <repo>: sets D2099G_SEL (selected TL3 names, sorted, space-joined),
# D2099G_SEL_RC and D2099G_SEL_ERR.
d2099g_select() {
    local err="$TMPDIR_BASE/gate-select.err" out
    D2099G_SEL_RC=0
    out=$(cd "$2" && RUN_TL3=on run_with_timeout bash "$1/bin/select-tests.sh" base 2>"$err") || D2099G_SEL_RC=$?
    D2099G_SEL=$(printf '%s\n' "$out" | sed -n 's|.*/\(TL3-[^/]*\)$|\1|p' | LC_ALL=C sort | tr '\n' ' ')
    D2099G_SEL_ERR=$(cat "$err")
}

# GATE-3: the selector takes the expensive tier from the TL3- name prefix, directly under a category
# directory, so a rename or a move that drops the lane out of the tier fails here.
d2099g_lane_is_in_the_tier() {
    local found
    found=$(find "$SCRIPT_CHECKOUT_ROOT/tests" -mindepth 2 -maxdepth 2 -type f -name "TL3-*.sh" | grep -c "/$(basename "$D2099G_LANE")\$")
    assert_eq "GATE-3 the lane has the TL3 tier's name and place" "1" "$found"
}

# GATE-4: the real selector adds the lane for a change to the last target it declares, and not for an
# unrelated change. One target is enough here; tests/bin/feature-3333-tl3-relevance.js covers the rest.
d2099g_lane_follows_its_target() {
    local repo="$TMPDIR_BASE/gate-select-repo" t
    t="$(d2099g_lane_targets | tail -n 1)"
    d2099g_selection_repo "$repo"
    d2099g_change "$repo" src/unrelated.js
    d2099g_select "$SCRIPT_CHECKOUT_ROOT" "$repo"
    assert_eq "GATE-4 the selector runs on an unrelated change" "0" "$D2099G_SEL_RC"
    assert_eq "GATE-4 ... and adds no TL3 lane" "" "$D2099G_SEL"
    if [ -z "$t" ]; then
        fail "GATE-4 the lane declares no target"
        return
    fi
    d2099g_change "$repo" "$t"
    d2099g_select "$SCRIPT_CHECKOUT_ROOT" "$repo"
    assert_eq "GATE-4 a change to $t adds the lane and no other TL3" "$(basename "$D2099G_LANE") " "$D2099G_SEL"
}

# GATE-3b: in a checkout that has no bin/lib/tl3-relevance.js nothing can say which TL3 matter, so an
# unrelated change adds every TL3, with one line on stderr saying so.
d2099g_missing_helper_adds_every_lane() {
    local repo="$TMPDIR_BASE/gate-select-repo" fake="$TMPDIR_BASE/gate-select-checkout"
    if ! install_repo_settings "$fake" "$SCRIPT_CHECKOUT_ROOT"; then
        fail "GATE-3b could not install the repo settings reader into the fake checkout"
        return
    fi
    cp "$SCRIPT_CHECKOUT_ROOT/bin/select-tests.sh" "$fake/bin/"
    cp "$SCRIPT_CHECKOUT_ROOT/bin/lib/select-tests-stem.sh" "$fake/bin/lib/"
    # Exit 1 answers "RUN_TL3 is not off".
    printf '#!/bin/bash\nexit 1\n' > "$fake/bin/get-config-var"
    chmod +x "$fake/bin/get-config-var"
    # shellcheck disable=SC2016
    printf '%s\n' 'tlr_load() { return 0; }' 'tlr_list_dir() { find "$1" -maxdepth 1 -name "*.sh" -type f; }' > "$fake/bin/lib/test-language-registry.sh"
    d2099g_change "$repo" src/unrelated.js
    d2099g_select "$fake" "$repo"
    assert_eq "GATE-3b without the relevance helper the selector still succeeds" "0" "$D2099G_SEL_RC"
    assert_eq "GATE-3b ... and adds every TL3 lane" "$(basename "$D2099G_LANE") $D2099G_OTHER " "$D2099G_SEL"
    assert_eq "GATE-3b ... with one line on stderr" "1" "$(printf '%s' "$D2099G_SEL_ERR" | grep -c .)"
}

case_begin "lane-is-in-the-tl3-tier" "tests/skills/TL3-complexity-stage-routing-live-judge.sh"
d2099g_lane_is_in_the_tier
case_end

case_begin "selector-adds-the-lane-for-its-target-only" "bin/select-tests.sh"
d2099g_lane_follows_its_target
case_end

case_begin "selector-without-relevance-helper-adds-every-lane" "bin/select-tests.sh"
d2099g_missing_helper_adds_every_lane
case_end
