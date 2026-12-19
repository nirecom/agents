# Part E (commit wiring) — a real `git commit` through the installed hooks/pre-commit (#2589).
# Sourced by tests/hooks/feature-1834-precommit-lib-split.sh; shares its helpers/globals.
# Only these fixtures point core.hooksPath at their own hooks/; every other fixture keeps /dev/null.
# The agents-repo fixture IS the hook's checkout, so the seven gates arm; a non-GitHub origin ends
# the hook right after the gates, before the outbound scan.

echo ""
echo "=== Part E: agents-repo gates reached by a real git commit ==="

E_CHECKERS=(
    bin/check-on-demand-rules.sh
    bin/check-session-id-ssot.sh
    bin/check-migration-blocks.sh
    bin/check-plans-artifacts
    bin/check-plans-dir-isolation.sh
    bin/check-root-names.sh
    bin/check-md-contracts.sh
)
# #2507: the Node body runs each gate's CLI module in process (hooks/pre-commit.d/registry.js
# GATE_ROWS), so a stub stands at the module path and the hook names the gate by its CLI path.
declare -A E_MODULE=(
    [bin/check-on-demand-rules.sh]=bin/lib/check-on-demand-rules.js
    [bin/check-session-id-ssot.sh]=bin/check-session-id-ssot/main.js
    [bin/check-migration-blocks.sh]=bin/lib/check-migration-blocks.js
    [bin/check-plans-artifacts]=bin/check-plans-artifacts
    [bin/check-plans-dir-isolation.sh]=bin/check-plans-dir-isolation/main.js
    [bin/check-root-names.sh]=bin/check-root-names/main.js
    [bin/check-md-contracts.sh]=bin/check-md-contracts/main.js
)

# The hook, its Node body, the libraries it sources and the env OS filter, committed once;
# each case copies it.
E_TEMPLATE="$TMPBASE/e-template"
if ! script_checkout_fixture_copy "$E_TEMPLATE" hooks/pre-commit hooks/lib bin/env-os-filter bin/size-check bin/lib/size-check; then
    fail "E: commit-wiring template" "script_checkout_fixture_copy failed"
fi
# shellcheck source=../../lib/node-entry-sandbox.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/node-entry-sandbox.sh"
node_entry_sandbox_copy "$E_TEMPLATE" hooks/pre-commit.d/main.js >/dev/null ||
    fail "E: commit-wiring template" "node_entry_sandbox_copy failed"
init_repo_bare "$E_TEMPLATE"
printf 'ENFORCE_WORKTREE=off\n' > "$E_TEMPLATE/.env"
printf '.env\n' > "$E_TEMPLATE/.gitignore"
git -C "$E_TEMPLATE" add -A >/dev/null 2>&1
git -C "$E_TEMPLATE" commit -q -m template >/dev/null 2>&1
git -C "$E_TEMPLATE" remote add origin https://example.invalid/agents-fixture.git

# e_stub <repo> <checker> <rc> — the checker's module: run() records the checker's CLI path in
# <repo>.calls, then answers <rc>.
e_stub() {
    local f="$1/${E_MODULE[$2]}" log
    log="$(np "$1.calls")"
    mkdir -p "$(dirname "$f")"
    printf '%s\n' "exports.run = async () => { require(\"fs\").appendFileSync(\"$log\", \"$2\\n\"); return $3; };" > "$f"
}

# e_fixture <name> — copy of the template with the hook armed, seven clean checkers and app.txt staged.
e_fixture() {
    local c
    R="$TMPBASE/e-$1"
    rm -rf "$R" "$R.calls"
    cp -R "$E_TEMPLATE" "$R"
    for c in "${E_CHECKERS[@]}"; do e_stub "$R" "$c" 0; done
    git -C "$R" add -A >/dev/null 2>&1
    git -C "$R" commit -q -m checkers >/dev/null 2>&1
    git -C "$R" config core.hooksPath "$(np "$R/hooks")"
    rm -f "$R.calls"
    printf 'x\n' > "$R/app.txt"
    git -C "$R" add -- app.txt >/dev/null 2>&1
}

# e_commit <repo> — real git commit; sets COUT / CRC / CHEAD (commits on the branch afterwards).
# AGENTS_MAIN_ROOT moves from the harness decoy to the fixture, the settings root load-env reads.
e_commit() {
    CRC=0
    COUT="$(cd "$1" && unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX && export ENFORCE_WORKTREE=off && \
        export AGENTS_MAIN_ROOT="$(np "$1")" && run_with_timeout 60 git commit -q -m wiring 2>&1)" || CRC=$?
    CHEAD="$(git -C "$1" rev-list --count HEAD 2>/dev/null)"
}

e_flat() { printf '%s' "$1" | tr '\n' ' '; }

case_begin "E1-clean-commit-reaches-all-seven-gates" "hooks/pre-commit"
e_fixture clean
e_commit "$R"
if [ "$CRC" -ne 0 ] || [ "$CHEAD" != 3 ]; then
    fail "E1: clean commit" "want rc 0 and a new commit, got rc $CRC, $CHEAD commits — out: $(e_flat "$COUT")"
else
    pass "E1: a commit with seven clean checkers goes through the real hook"
fi
for c in "${E_CHECKERS[@]}"; do
    if grep -qxF "$c" "$R.calls" 2>/dev/null; then
        pass "E1: the hook ran $c during git commit"
    else
        fail "E1: the hook ran $c during git commit" "calls: $(e_flat "$(cat "$R.calls" 2>/dev/null)")"
    fi
done
case_end

case_begin "E2-missing-checker-rejects-the-commit" "hooks/pre-commit"
for c in "${E_CHECKERS[@]}"; do
    e_fixture "missing-${c##*/}"
    rm -f "$R/${E_MODULE[$c]}"
    e_commit "$R"
    if [ "$CRC" -eq 0 ] || [ "$CHEAD" != 2 ]; then
        fail "E2: missing $c rejects the commit" "rc $CRC, $CHEAD commits — out: $(e_flat "$COUT")"
    elif ! printf '%s' "$COUT" | grep -qF "${c##*/}"; then
        fail "E2: missing $c names the checker" "out: $(e_flat "$COUT")"
    else
        pass "E2: git commit is rejected when $c is missing, and the hook names it"
    fi
done
case_end

case_begin "E3-unexpected-checker-rc-rejects-the-commit" "hooks/pre-commit"
for c in "${E_CHECKERS[@]}"; do
    e_fixture "rc3-${c##*/}"
    e_stub "$R" "$c" 3
    e_commit "$R"
    if [ "$CRC" -eq 0 ] || [ "$CHEAD" != 2 ]; then
        fail "E3: rc 3 from $c rejects the commit" "rc $CRC, $CHEAD commits — out: $(e_flat "$COUT")"
    elif ! printf '%s' "$COUT" | grep -qF "${c##*/}" || ! printf '%s' "$COUT" | grep -qF 'rc=3'; then
        fail "E3: rc 3 from $c names the checker and the rc" "out: $(e_flat "$COUT")"
    else
        pass "E3: git commit is rejected when $c answers rc 3, and the hook names it with rc=3"
    fi
done
case_end

# E4: mutation control — the same fixture with the gates check removed from the hook's registry
# commits and runs no checker, so E1-E3 can only pass while hooks/pre-commit really runs the gates.
# #2507: the gates are the agents-repo-gates row of hooks/pre-commit.d/registry.js.
case_begin "E4-gates-call-removed-is-detected" "hooks/pre-commit"
e_fixture mutant
sed -i 's/^  \["agents-repo-gates",.*$/  \/\/ gates call removed/' "$R/hooks/pre-commit.d/registry.js"
if ! grep -qx '  // gates call removed' "$R/hooks/pre-commit.d/registry.js"; then
    fail "E4: mutation applied" "hooks/pre-commit.d/registry.js has no agents-repo-gates row"
else
    rm -f "$R/${E_MODULE[bin/check-root-names.sh]}"
    e_commit "$R"
    if [ "$CRC" -eq 0 ] && [ ! -s "$R.calls" ]; then
        pass "E4: without the call the commit goes through and no checker runs (E1-E3 discriminate)"
    else
        fail "E4: mutant" "want rc 0 and no checker call, got rc $CRC, calls: $(e_flat "$(cat "$R.calls" 2>/dev/null)")"
    fi
fi
case_end
