# Part F (#2762) — the pre-commit section marker contract, through a real `git commit`.
# Sourced by tests/hooks/feature-1834-precommit-lib-split.sh after Part E; reuses E_TEMPLATE,
# E_CHECKERS, e_stub, e_fixture and e_flat.
# hooks/pre-commit prints `pre-commit-section: <name>` on stderr at the start of each of its twelve
# sections (before the section's own guard); the agents-repo gate runner prints
# `pre-commit-section: agents-repo-gate-<checker without .sh>` before each checker. The commit-push
# worker reads only the LAST marker to say where a timed-out commit stopped, so the exact sequence
# and the stop point are the contract. The fixture is fixed, so the sequence is deterministic.

echo ""
echo "=== Part F: pre-commit section markers on stderr (#2762) ==="

F_SECTIONS=(enforce-worktree settings-effort-unstage worktree-gitlink-unstage code-lang sh-exec-bit prompt-extraction
    tests-frontmatter agents-repo-gates comment-block-size repo-visibility env-file-block outbound-scan)
F_GATES=()
for c in "${E_CHECKERS[@]}"; do F_GATES+=("agents-repo-gate-$(basename "$c" .sh)"); done
# The full sequence of a commit in the agents repo: the gate markers sit inside agents-repo-gates.
F_ALL=("${F_SECTIONS[@]:0:8}" "${F_GATES[@]}" "${F_SECTIONS[@]:8}")

# f_fixture <name> [keep-origin] — Part E's fixture plus an untracked, pattern-free private-info
# blocklist, so the in-process outbound scan (#2507) resolves its lists and passes; without
# keep-origin the non-GitHub origin is removed so the hook runs through outbound-scan.
f_fixture() {
    e_fixture "f-$1"
    [ "${2:-}" = keep-origin ] || git -C "$R" remote remove origin
    printf '%s\n' '# synthetic fixture list: no patterns' > "$R/.private-info-blocklist"
    printf '%s\n' '.private-info-blocklist' >> "$R/.git/info/exclude"
}

# f_commit <repo> <hook-repo> — real git commit through <hook-repo>'s hooks with stdout and stderr
# kept apart; sets CRC and FMARKS (the marker names of stderr, in order, one per line).
f_commit() {
    local root
    root="$(np "$2")"
    git -C "$1" config core.hooksPath "$(np "$2/hooks")"
    CRC=0
    (cd "$1" && unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX && export ENFORCE_WORKTREE=off \
        && export AGENTS_MAIN_ROOT="$root" && run_with_timeout 60 git commit -q -m marker \
        >"$1.out" 2>"$1.err") || CRC=$?
    FMARKS="$(grep '^pre-commit-section: ' "$1.err" | sed 's/^pre-commit-section: //')"
}

# f_expect <label> <names...> — FMARKS must be exactly <names>, in order, with nothing else.
f_expect() {
    local label="$1" want; shift
    want="$(printf '%s\n' "$@")"
    if [ "$FMARKS" = "$want" ]; then
        pass "$label"
    else
        fail "$label" "want: $(e_flat "$want") got: $(e_flat "$FMARKS")"
    fi
}

case_begin "F1-agents-repo-commit-prints-the-exact-marker-sequence" "hooks/pre-commit"
f_fixture clean
f_commit "$R" "$R"
if [ "$CRC" -eq 0 ]; then
    pass "F1: clean commit through the hook copy"
else
    fail "F1: clean commit through the hook copy" "rc=$CRC err: $(e_flat "$(cat "$R.err")")"
fi
f_expect "F1: the twelve section markers, with the seven gate markers inside agents-repo-gates, exactly once each" "${F_ALL[@]}"
if grep -q 'pre-commit-section' "$R.out"; then
    fail "F1: markers go to stderr only" "stdout: $(e_flat "$(cat "$R.out")")"
else
    pass "F1: markers go to stderr only"
fi
bad="$(grep 'pre-commit-section' "$R.err" | grep -vE '^pre-commit-section: [a-z0-9][a-z0-9-]*$' || true)"
if [ -z "$bad" ] && [ -n "$FMARKS" ]; then
    pass "F1: every marker line is exactly 'pre-commit-section: <[a-z0-9][a-z0-9-]*>'"
else
    fail "F1: marker line format" "bad lines: $(e_flat "$bad") markers: $(e_flat "$FMARKS")"
fi
case_end

case_begin "F2-foreign-repo-prints-no-gate-markers" "hooks/pre-commit"
H="$R"
F="$TMPBASE/f-foreign"
init_repo_bare "$F"
git -C "$F" commit -q --allow-empty -m seed >/dev/null 2>&1
printf 'x\n' > "$F/app.txt"
git -C "$F" add -- app.txt >/dev/null 2>&1
f_commit "$F" "$H"
[ "$CRC" -eq 0 ] || fail "F2: foreign commit through the hook copy" "rc=$CRC err: $(e_flat "$(cat "$F.err")")"
f_expect "F2: a foreign repo prints exactly the twelve section markers and no agents-repo-gate marker" "${F_SECTIONS[@]}"
case_end

case_begin "F3-last-marker-names-where-the-hook-stopped" "hooks/pre-commit"
# A non-GitHub origin ends the hook at repo-visibility: no later section starts.
f_fixture visibility keep-origin
f_commit "$R" "$R"
[ "$CRC" -eq 0 ] || fail "F3: early-exit commit" "rc=$CRC err: $(e_flat "$(cat "$R.err")")"
f_expect "F3: an early exit at repo-visibility ends the sequence at repo-visibility" "${F_ALL[@]:0:17}"
# A blocking checker (the last one called): the sequence ends with its gate marker.
f_fixture blocked
e_stub "$R" "${E_CHECKERS[6]}" 1
f_commit "$R" "$R"
[ "$CRC" -ne 0 ] || fail "F3: blocked commit is rejected" "rc=0"
f_expect "F3: a commit blocked by ${E_CHECKERS[6]} ends with ${F_GATES[6]}" "${F_ALL[@]:0:15}"
case_end

# #2507 retired F4/F5 (missing marker helper): the Node body prints the markers itself
# (hooks/pre-commit.d/output.js marker()); hooks/lib/precommit-section-marker.sh is no longer read.
