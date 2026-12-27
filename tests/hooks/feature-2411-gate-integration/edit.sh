# shellcheck shell=bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-2411-gate-integration" ] || { echo "run through the feature-2411-gate-integration entry" >&2; exit 1; }
# Edit time: what the command settings.json registers for hooks/block-case-markers.js answers,
# per language (#2411). Sourced by tests/hooks/feature-2411-gate-integration.sh after
# registered-command.sh, whose REG_* values and registered_try it uses.

echo ""
echo "=== edit: the registered hook command ==="

# matcher_takes <tool> — the registered matcher, read as the alternation it is, names <tool>.
matcher_takes() {
  case "|$REG_MATCHER|" in
    *"|$1|"*) return 0 ;;
  esac
  return 1
}

# edit_try <tool> <rel> <body-name> — one tool call on the template repo.
edit_try() {
  [ -s "$BODIES/$3" ] || fixture_die "body $3 is missing or empty"
  registered_try "$1" "$TEMPLATE" "$2" "$BODIES/$3"
}

# edit_pair <language id> — both verdicts for one language.
edit_pair() {
  local lang="$1" rel
  lang_set "$lang" "gate-edit"
  rel="tests/hooks/$LF"

  edit_try Write "$rel" "$LBODY-conforming"
  assert_eq "$lang conforming: rc=$ED_RC decision=$ED_DECISION" "$lang conforming: rc=0 decision=approve"

  if ! command -v "$LREQ" >/dev/null 2>&1; then
    skip "$lang without markers: $LREQ not on PATH, its case reader cannot run"
    return 0
  fi
  edit_try Write "$rel" "$LBODY-missing"
  assert_eq "$lang without markers: rc=$ED_RC decision=$ED_DECISION" "$lang without markers: rc=0 decision=block"
  has "$lang without markers: names the file" "$ED_REASON" "$rel"
  has "$lang without markers: carries the code" "$ED_REASON" "code=MISSING_CASE_MARKERS"
}

case_begin "edit-hook-registration-matcher" "settings.json"
assert_eq "registrations=$(printf '%s' "$REG_ROWS" | grep -c .)" "registrations=1"
assert_eq "matcher=$REG_MATCHER" "matcher=Write|Edit|MultiEdit|editFiles"
assert_eq "type=$REG_TYPE" "type=command"
assert_eq "command=$REG_CMD" "command=node \"\$AGENTS_MAIN_ROOT/hooks/block-case-markers.js\""
for _tool in Write Edit MultiEdit editFiles; do
  if matcher_takes "$_tool"; then
    pass "matcher routes $_tool to the hook"
  else
    fail "matcher routes $_tool" "[$REG_MATCHER] does not name it"
  fi
done
if matcher_takes Read; then
  fail "matcher leaves Read alone" "[$REG_MATCHER] names it"
else
  pass "matcher leaves Read alone"
fi
case_end

case_begin "edit-bash-both-verdicts" "hooks/block-case-markers.js"
edit_pair bash
case_end

case_begin "edit-pester-both-verdicts" "hooks/block-case-markers.js"
edit_pair pester
case_end

case_begin "edit-pytest-both-verdicts" "hooks/block-case-markers.js"
edit_pair pytest
case_end

case_begin "edit-js-both-verdicts" "hooks/block-case-markers.js"
edit_pair js
case_end
