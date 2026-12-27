#!/usr/bin/env bash
# Tests: hooks/block-case-markers.js, settings.json, hooks/lib/test-language-registry.json, bin/check-test-frontmatter.sh, bin/check-test-language-match.sh, bin/check-prose-read.sh
# Tags: TL2, hooks, case-markers, test-language-registry, test-lang-exception:e2e, scope:issue-specific
# The tests already in HEAD (#2411, #3318): every tracked PowerShell, Python and JavaScript test
# passes the edit-time checks and is not asked for a helper load. existing-batch.js judges all
# of them in one process; one per name pattern, and each control, also takes the real entrance.
# TL3 gap: a live Write reaching the hook through settings.json, and the shell launch of each
# check per file (mitigation: feature-2411-gate-integration.sh, and the representatives here).
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

if ! command -v node >/dev/null 2>&1; then
  echo "SKIP: node not available"
  exit 77
fi

TMPBASE="$(make_tmp)" && [ -n "$TMPBASE" ] || { fail "fixture setup" "make_tmp"; exit 1; }
readonly TMPBASE
trap 'rm -rf "$TMPBASE"' EXIT
harness_isolate "$TMPBASE/iso" || { fail "fixture setup" "harness_isolate"; exit 1; }
unset CLAUDE_CODE_SESSION_ID CLAUDE_PROJECT_DIR GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX CODE_LANG

export TEST_FIXTURE_GROUP=feature-2411-gate-integration
CASE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-2411-gate-integration"
# shellcheck source=feature-2411-gate-integration/fixture.sh
. "$CASE_DIR/fixture.sh"
# shellcheck source=feature-2411-gate-integration/registered-command.sh
. "$CASE_DIR/registered-command.sh"

REGISTRY_JSON="$SCRIPT_CHECKOUT_ROOT/hooks/lib/test-language-registry.json"
EXIST_LANGS=(pester pytest js)
PATTERNS_JS="$TMPBASE/patterns.js"
cat > "$PATTERNS_JS" <<'PATTERNSJS' || fixture_die "write patterns.js"
// <registry> <id>...: "<id>|<name pattern>" per pattern of the named entries.
const [, , file, ...ids] = process.argv;
for (const e of JSON.parse(require("fs").readFileSync(file, "utf8")).entries) {
  if (ids.includes(e.id)) for (const p of e.patterns) console.log(e.id + "|" + p);
}
PATTERNSJS

# The name patterns come from the registry entries of the three languages, never from a
# list or a count written here.
EXIST_PAT_IDS=()
EXIST_PATS=()
EXIST_SPECS=()
while IFS='|' read -r _id _pat; do
  [ -n "$_pat" ] || continue
  EXIST_PAT_IDS+=("$_id")
  EXIST_PATS+=("$_pat")
  EXIST_SPECS+=("tests/*/$_pat")
done < <(node "$(np "$PATTERNS_JS")" "$(np "$REGISTRY_JSON")" "${EXIST_LANGS[@]}" | tr -d '\r')

EXIST_LIST="$TMPBASE/existing-rels.txt"
EXIST_RELS=()
while IFS= read -r _rel; do
  case "$_rel" in
    tests/hooks/*/*|tests/bin/*/*|tests/skills/*/*|tests/agents/*/*|tests/install/*/*|tests/tests/*/*) continue ;;
    tests/hooks/*|tests/bin/*|tests/skills/*|tests/agents/*|tests/install/*|tests/tests/*) ;;
    *) continue ;;
  esac
  EXIST_RELS+=("$_rel")
done < <(git -C "$SCRIPT_CHECKOUT_ROOT" ls-files -- "${EXIST_SPECS[@]:-tests/no-pattern-in-registry}" 2>/dev/null)
printf '%s\n' ${EXIST_RELS[@]+"${EXIST_RELS[@]}"} > "$EXIST_LIST" || fixture_die "write the list of existing tests"

# The first listed test of each name pattern.
REPRESENTATIVES=()
for _pat in ${EXIST_PATS[@]+"${EXIST_PATS[@]}"}; do
  for _rel in ${EXIST_RELS[@]+"${EXIST_RELS[@]}"}; do
    # shellcheck disable=SC2254
    case "${_rel##*/}" in $_pat) REPRESENTATIVES+=("$_rel"); break ;; esac
  done
done

# control_js <extra tag> <statement> — a well-formed js test, so each control trips one check only.
control_js() {
  cat <<CONTROLJS
"use strict";
// Tests: bin/a.js
// Tags: TL1, scope:issue-specific$1
const fs = require("node:fs");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");

caseBegin("one", "bin/a.js");
test("one", () => {
  $2
});
caseEnd();
CONTROLJS
}
CTL_LANG="tests/hooks/control-language-exception.js"
CTL_PROSE="tests/hooks/control-prose-read.js"
CTL_HELPER="tests/hooks/control-no-helper.js"

REPO_EXIST="$TMPBASE/repo-existing"
cp -R "$TEMPLATE" "$REPO_EXIST" || fixture_die "copy the template repo"
tar -C "$SCRIPT_CHECKOUT_ROOT" -cf - -T "$EXIST_LIST" | tar -C "$REPO_EXIST" -xf -
_tar_rc="${PIPESTATUS[*]}"
[ "$_tar_rc" = "0 0" ] || fixture_die "copy the existing tests: tar rc=$_tar_rc"
control_js ", test-lang-exception:bogus" 'fs.existsSync("bin/a.js");' > "$REPO_EXIST/$CTL_LANG" || fixture_die "write $CTL_LANG"
control_js "" 'fs.existsSync("bin/a.js");' > "$REPO_EXIST/$CTL_PROSE" || fixture_die "write $CTL_PROSE"
control_js "" 'fs.readFileSync("docs/a.md", "utf8");' > "$TMPBASE/prose-edited.js" || fixture_die "write prose-edited.js"
git -C "${REPO_EXIST:?}" add -A >/dev/null 2>&1 || fixture_die "git add existing tests"
git -C "${REPO_EXIST:?}" commit -q -m "existing tests" >/dev/null 2>&1 || fixture_die "git commit existing tests"

# run_batch <seconds> <mode> <list> [<edited file>] — sets BATCH_RC, BATCH_OUT.
run_batch() {
  local secs="$1" mode="$2" list="$3" edited="${4:-}"
  BATCH_RC=0
  (
    cd "$NEUTRAL_CWD" || exit 99
    run_with_timeout "$secs" node "$(np "$CASE_DIR/existing-batch.js")" "$mode" "$(np "$REPO_EXIST")" "$(np "$list")" ${edited:+"$(np "$edited")"}
  ) > "$TMPBASE/batch.out" 2> "$TMPBASE/batch.err" || BATCH_RC=$?
  BATCH_OUT="$(tr -d '\r' < "$TMPBASE/batch.out")"
}

# batch_clean <mode> <count> — the run reached its end and named no failure. One record per
# failure line: bin/run-tests-baseline compares records, so a joined one reads as new once it shrinks.
batch_clean() {
  local line kind rel text found=0
  while IFS= read -r line; do
    case "$line" in
      "runtime not installed: "*) echo "$1: $line" ;;
      "violation "*|"undecidable "*|"not-checked "*|"process-failure "*|"read-failure "*)
        read -r kind rel text <<<"$line"
        fail "$1 batch: $kind $rel" "$text"
        found=1
        ;;
    esac
  done <<<"$BATCH_OUT"
  [ "$found" = 0 ] || return 0
  if [ "$BATCH_RC" = 0 ] && [[ $'\n'"$BATCH_OUT"$'\n' == *$'\n'"complete $1 $2"$'\n'* ]]; then
    pass "$1: $2 existing test(s) judged, no failure"
  else
    fail "$1 batch" "rc=$BATCH_RC $(head -c 400 "$TMPBASE/batch.err" | tr '\n' ' ')"
  fi
}

# batch_reports <rel> <code> — the batch failed on <rel> alone, as a violation with <code>.
batch_reports() {
  assert_eq "batch rc=$BATCH_RC" "batch rc=1"
  assert_eq "batch findings=$(printf '%s\n' "$BATCH_OUT" | cut -d ' ' -f 1,2 | sort -u | paste -sd, -)" "batch findings=violation $1"
  has "batch on $1" "$BATCH_OUT" "$2"
}

# hook_blocks <rel> <code> — the registered command refused <rel>, and for <code> only.
hook_blocks() {
  assert_eq "$1 rc=$ED_RC decision=$ED_DECISION" "$1 rc=0 decision=block"
  has "$1: names the file" "$ED_REASON" "$1"
  assert_eq "$1 codes=$(printf '%s\n' "$ED_REASON" | grep -oE 'code=[A-Z_]+' | sort -u | paste -sd, -)" "$1 codes=code=$2"
}

# frontmatter_shell <rel>... — bin/check-test-frontmatter.sh --staged itself. Sets FM_RC, FM_OUT.
frontmatter_shell() {
  FM_RC=0
  FM_OUT="$(cd "$REPO_EXIST" && run_with_timeout 60 bash "$SCRIPT_CHECKOUT_ROOT/bin/check-test-frontmatter.sh" --staged "$@" 2>&1)" || FM_RC=$?
}

case_begin "existing-tests-list-comes-from-the-registry" "hooks/lib/test-language-registry.json"
assert_eq "languages with a name pattern=$(printf '%s\n' ${EXIST_PAT_IDS[@]+"${EXIST_PAT_IDS[@]}"} | sort -u | paste -sd, -)" \
  "languages with a name pattern=$(printf '%s\n' "${EXIST_LANGS[@]}" | sort -u | paste -sd, -)"
for _i in "${!EXIST_PATS[@]}"; do
  _n=0
  for _rel in ${EXIST_RELS[@]+"${EXIST_RELS[@]}"}; do
    # shellcheck disable=SC2254
    case "${_rel##*/}" in ${EXIST_PATS[$_i]}) _n=$((_n + 1)) ;; esac
  done
  if [ "$_n" -ge 1 ]; then
    pass "${EXIST_PAT_IDS[$_i]} ${EXIST_PATS[$_i]}: $_n existing test(s) listed"
  else
    fail "${EXIST_PAT_IDS[$_i]} ${EXIST_PATS[$_i]}" "no existing test listed"
  fi
done
_n=0
while IFS= read -r _rel; do
  [ -n "$_rel" ] || continue
  _n=$((_n + 1))
  if grep -qxF -- "$_rel" "$EXIST_LIST"; then
    pass "$_rel is in the list"
  else
    fail "$_rel" "missing from the list of existing tests"
  fi
done < <(git -C "$SCRIPT_CHECKOUT_ROOT" ls-files -- 'tests/hooks/feature-2326-*.js' 2>/dev/null | grep -v '^tests/hooks/[^/]*/')
if [ "$_n" -ge 1 ]; then
  pass "tests/hooks/feature-2326-*.js tracked ($_n)"
else
  fail "tests/hooks/feature-2326-*.js" "none tracked in this checkout"
fi
case_end

case_begin "existing-tests-edit-time-approves-each-one" "hooks/block-case-markers.js"
run_batch 140 edit-time "$EXIST_LIST"
batch_clean edit-time "${#EXIST_RELS[@]}"
case_end

case_begin "existing-tests-representatives-approve-through-the-registered-command" "settings.json"
assert_eq "representatives=${#REPRESENTATIVES[@]}" "representatives=${#EXIST_PATS[@]}"
for _rel in ${REPRESENTATIVES[@]+"${REPRESENTATIVES[@]}"}; do
  registered_try Write "$REPO_EXIST" "$_rel" "$REPO_EXIST/$_rel"
  assert_eq "$_rel rc=$ED_RC decision=$ED_DECISION" "$_rel rc=0 decision=approve"
done
case_end

case_begin "control-invalid-language-exception-is-reported" "bin/check-test-language-match.sh"
printf '%s\n' "$CTL_LANG" > "$TMPBASE/control.txt" || fixture_die "write control.txt"
run_batch 60 edit-time "$TMPBASE/control.txt"
batch_reports "$CTL_LANG" "code=INVALID_TEST_LANG_EXCEPTION"
registered_try Write "$REPO_EXIST" "$CTL_LANG" "$REPO_EXIST/$CTL_LANG"
hook_blocks "$CTL_LANG" INVALID_TEST_LANG_EXCEPTION
case_end

case_begin "control-added-prose-read-is-reported" "bin/check-prose-read.sh"
printf '%s\n' "$CTL_PROSE" > "$TMPBASE/control.txt" || fixture_die "write control.txt"
run_batch 60 edit-time "$TMPBASE/control.txt" "$TMPBASE/prose-edited.js"
batch_reports "$CTL_PROSE" "code=PROSE_TEXT_READ"
registered_try Write "$REPO_EXIST" "$CTL_PROSE" "$TMPBASE/prose-edited.js"
hook_blocks "$CTL_PROSE" PROSE_TEXT_READ
case_end

# The marker gate's commit-time half stays in tests/bin/feature-2411-gate-three-languages.sh:
# a real commit of these files stops earlier, at the header rules some of them predate.
case_begin "existing-tests-are-not-asked-for-a-helper-load" "bin/check-test-frontmatter.sh"
while IFS= read -r _rel; do
  printf '\n' >> "$REPO_EXIST/$_rel" || fixture_die "edit $_rel"
done < "$EXIST_LIST"
git -C "${REPO_EXIST:?}" add -A >/dev/null 2>&1 || fixture_die "git add edited tests"
run_batch 30 frontmatter "$EXIST_LIST"
batch_clean frontmatter "${#EXIST_RELS[@]}"
frontmatter_shell ${REPRESENTATIVES[@]+"${REPRESENTATIVES[@]}"}
case "$FM_RC:$FM_OUT" in
  *MISSING_HARNESS_SOURCE*) fail "representatives through the shell entrance" "asked for a helper load: $FM_OUT" ;;
  0:*|1:*) pass "representatives through the shell entrance: none is asked for a helper load (rc=$FM_RC)" ;;
  *) fail "representatives through the shell entrance" "rc=$FM_RC $FM_OUT" ;;
esac
case_end

case_begin "control-missing-helper-load-is-reported" "bin/check-test-frontmatter.sh"
git -C "${REPO_EXIST:?}" commit -q -m "edited tests" >/dev/null 2>&1 || fixture_die "git commit edited tests"
control_js "" 'fs.existsSync("bin/a.js");' | grep -v 'lib/harness' > "$REPO_EXIST/$CTL_HELPER"
_ctl_rc="${PIPESTATUS[*]}"
[ "$_ctl_rc" = "0 0" ] || fixture_die "write $CTL_HELPER: rc=$_ctl_rc"
git -C "${REPO_EXIST:?}" add -- "$CTL_HELPER" >/dev/null 2>&1 || fixture_die "git add $CTL_HELPER"
printf '%s\n' "$CTL_HELPER" > "$TMPBASE/control.txt" || fixture_die "write control.txt"
run_batch 30 frontmatter "$TMPBASE/control.txt"
batch_reports "$CTL_HELPER" "MISSING_HARNESS_SOURCE: $CTL_HELPER"
frontmatter_shell "$CTL_HELPER"
assert_eq "shell entrance rc=$FM_RC" "shell entrance rc=1"
has "shell entrance on the control" "$FM_OUT" "MISSING_HARNESS_SOURCE: $CTL_HELPER"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
