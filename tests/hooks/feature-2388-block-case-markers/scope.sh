# Scope, failure and disk cases for hooks/block-case-markers.js (#2388).
# Sourced by tests/hooks/feature-2388-block-case-markers.sh; shares its helpers.
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

echo ""
echo "=== scope ==="

case_begin "existing-head-file-approves" "hooks/block-case-markers.js"
# Files already in HEAD are out of scope (existing-file debt is #2372).
mkpayload Edit "$REPO_M" "$REPO_M/tests/hooks/existing.sh" "old_string=@$BODIES/old-begin-a.txt" "new_string=@$BODIES/new-begin-a-indented.txt"
hk_run
assert_decision "existing-head-file-approves" approve
case_end

case_begin "env-file-off-still-blocks" "hooks/block-case-markers.js"
# The gate has no disable switch: an off value in the agents main root .env is ignored.
printf 'CASE_MARKERS_ENFORCE=off\n' > "$CFG_DIR/.env"
mkpayload Write "$REPO_M" "$REPO_M/tests/hooks/new-env-off.sh" "content=@$BODIES/missing.sh"
hk_run
rm -f "$CFG_DIR/.env"
assert_decision "env-file-off-still-blocks" block
case_end

case_begin "non-entrypoint-path-approves" "hooks/block-case-markers.js"
# Placement or name alone rules these out; the three non-bash names sit off a
# category root because a category-root one is an entrypoint since #2411.
# The pester path gets a body whose targets are PowerShell code: since #2502 S4 the
# language-match check judges every new tests/ file, and bash targets would be a
# mismatch there. The body still has no markers, so the case-marker gate is what
# would block it.
sed 's#bin/a\.sh, bin/b\.sh#bin/a.ps1, bin/b.ps1#' "$BODIES/missing.sh" > "$BODIES/missing-ps1.txt"
body_for() {
  case "$1" in
    *.Tests.ps1) printf '%s' "$BODIES/missing-ps1.txt" ;;
    *) printf '%s' "$BODIES/missing.sh" ;;
  esac
}
for rel in tests/hooks/suite/sub.sh tests/lib/extra.sh tests/run-all.sh tests/_archive/old.sh tests/hooks/suite/x.Tests.ps1 bin/tool.sh \
    tests/lib/test_x.py tests/hooks/suite/a.js tests/hooks/.sh tests/hooks/a.test.ts; do
  mkpayload Write "$REPO_M" "$REPO_M/$rel" "content=@$(body_for "$rel")"
  hk_run
  assert_decision "non-entrypoint-path-approves $rel" approve
done
# Same paths with every language's helper library present in the repo, so a
# missing helper library is not what approves them.
for lib in harness.ps1 harness.py harness.js; do
  printf 'stub\n' > "$REPO/tests/lib/$lib"
done
for rel in tests/hooks/suite/x.Tests.ps1 tests/lib/test_x.py tests/hooks/suite/a.js; do
  mkpayload Write "$REPO_M" "$REPO_M/$rel" "content=@$(body_for "$rel")"
  hk_run
  assert_decision "non-entrypoint-path-approves with helper libraries $rel" approve
done
rm -f "$REPO/tests/lib/harness.ps1" "$REPO/tests/lib/harness.py" "$REPO/tests/lib/harness.js"
case_end

case_begin "no-harness-repo-approves" "hooks/block-case-markers.js"
mkpayload Write "$REPO_NH_M" "$REPO_NH_M/tests/hooks/new-missing.sh" "content=@$BODIES/missing.sh"
hk_run
assert_decision "no-harness-repo-approves" approve
case_end

case_begin "single-path-approves" "hooks/block-case-markers.js"
mkpayload Write "$REPO_M" "$REPO_M/tests/hooks/new-single.sh" "content=@$BODIES/single-path.sh"
hk_run
assert_decision "single-path-approves" approve
case_end

echo ""
echo "=== failure (fail-open) ==="

case_begin "old-string-absent-approves" "hooks/block-case-markers.js"
# The Edit would fail anyway; with no post-edit content the hook cannot judge.
P="$(untracked tests/hooks/absent-old.sh)"
mkpayload Edit "$REPO_M" "$P" "old_string=NO_SUCH_TEXT" "new_string=if true; then"
hk_run
assert_decision "old-string-absent-approves" approve
case_end

case_begin "checker-missing-approves" "hooks/block-case-markers.js"
# A copy of the hook whose sibling bin/check-case-markers.sh does not exist.
NOCHK="$TMPBASE/nochk"
mkdir -p "$NOCHK/hooks"
cp -R "$SCRIPT_CHECKOUT_ROOT/hooks/lib" "$NOCHK/hooks/lib"
if [ -f "$HOOK" ]; then
  cp "$HOOK" "$NOCHK/hooks/block-case-markers.js"
fi
HK_HOOK="$NOCHK/hooks/block-case-markers.js"
mkpayload Write "$REPO_M" "$REPO_M/tests/hooks/new-nochk.sh" "content=@$BODIES/missing.sh"
hk_run
HK_HOOK="$HOOK"
assert_decision "checker-missing-approves" approve
assert_eq "$HK_RC" "0"
case_end

case_begin "registry-unreadable-approves" "hooks/block-case-markers.js"
# A hook copy with its checker beside it; only the registry table differs between
# the control run (table present: blocks) and the probe (table removed: fails open).
NOREG="$TMPBASE/noreg"
mkdir -p "$NOREG/hooks" "$NOREG/bin"
cp -R "$SCRIPT_CHECKOUT_ROOT/hooks/lib" "$NOREG/hooks/lib"
cp -R "$SCRIPT_CHECKOUT_ROOT/bin/lib" "$NOREG/bin/lib"
cp -R "$SCRIPT_CHECKOUT_ROOT/bin/check-case-markers.sh" "$SCRIPT_CHECKOUT_ROOT/bin/check-case-markers" "$NOREG/bin/"  # #2507: the entry execs check-case-markers/cli.js
# shellcheck source=../../lib/test-language-registry-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/test-language-registry-fixture.sh"
install_test_language_registry "$NOREG" "$SCRIPT_CHECKOUT_ROOT"
[ -f "$HOOK" ] && cp "$HOOK" "$NOREG/hooks/block-case-markers.js"
HK_HOOK="$NOREG/hooks/block-case-markers.js"
mkpayload Write "$REPO_M" "$REPO_M/tests/hooks/new-noreg.sh" "content=@$BODIES/missing.sh"
hk_run
assert_decision "registry-unreadable control: the copied hook still blocks" block
rm -f "$NOREG/hooks/lib/test-language-registry.json"
hk_run
HK_HOOK="$HOOK"
assert_decision "registry-unreadable-approves" approve
assert_eq "$HK_RC" "0"
assert_eq "$(printf '%s\n' "$HK_ERR" | grep -c .)" "1"
case_end

# #3262: unreadable stdin gives no decision (an approve could skip a permissions.ask row), never a block.
case_begin "malformed-stdin-no-decision" "hooks/block-case-markers.js"
printf 'not json {' > "$PAYLOAD_FILE"
hk_run
assert_decision "malformed-stdin-no-decision" none
assert_eq "${HK_OUT//[[:space:]]/}" "{}"
assert_eq "$HK_RC" "0"
case_end

echo ""
echo "=== disk ==="

case_begin "target-untouched" "hooks/block-case-markers.js"
P="$(untracked tests/hooks/untouched.sh)"
BEFORE="$(snap_file "$REPO/tests/hooks/untouched.sh")"
mkpayload Edit "$REPO_M" "$P" "old_string=@$BODIES/old-begin-a.txt" "new_string=@$BODIES/new-begin-a-indented.txt"
hk_run
assert_decision "target-untouched" block
assert_eq "$(snap_file "$REPO/tests/hooks/untouched.sh")" "$BEFORE"
mkpayload Write "$REPO_M" "$REPO_M/tests/hooks/never-created.sh" "content=@$BODIES/missing.sh"
hk_run
assert_eq "$(snap_file "$REPO/tests/hooks/never-created.sh")" "absent"
case_end

case_begin "tmp-cleaned" "hooks/block-case-markers.js"
# os.tmpdir() is pointed at a fixture dir; the per-run temp copy must be gone.
TMPC="$TMPBASE/tmp-clean"
mkdir -p "$TMPC"
TMPC_M="$(np "$TMPC")"
mkpayload Write "$REPO_M" "$REPO_M/tests/hooks/new-tmp.sh" "content=@$BODIES/missing.sh"
hk_run "TMPDIR=$TMPC_M" "TMP=$TMPC_M" "TEMP=$TMPC_M"
assert_decision "tmp-cleaned" block
LEFT="$(find "$TMPC" -mindepth 1 -print -quit)"
assert_eq "$LEFT" ""
case_end
