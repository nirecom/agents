# tests/bin/feat-2529-glossary-ledger-tag/common.sh
# Shared fixture of the T8 parts (#2529, #3314): ledger builders, the CLI and library drivers, and the
# session whose reviewed text the accept rescan reads (lt_session + lt_text).
# Sourced after the pins by tests/bin/feat-2529-glossary-ledger-tag{,-core-review,-reading}.sh.

LT_CLI="$SCRIPT_CHECKOUT_ROOT/bin/concern-ledger"
LT_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/concern-ledger.sh"
LT_DRIFT="$SCRIPT_CHECKOUT_ROOT/bin/lib/concern-ledger/drift-tag.sh"
LT_AGENTS_N="$(np "$SCRIPT_CHECKOUT_ROOT")"
LT_WST="$LT_AGENTS_N/tests/lib/workflow-state-tool.js"
LT_FORMATS="outline-plan detail-plan test-review review-security-shared"
# The core-four-formats halves (one per entrypoint); together they must be LT_FORMATS.
LT_CORE_PLAN_FORMATS="outline-plan detail-plan"
LT_CORE_REVIEW_FORMATS="test-review review-security-shared"
[ "$LT_CORE_PLAN_FORMATS $LT_CORE_REVIEW_FORMATS" = "$LT_FORMATS" ] || fail "fixture: core halves cover LT_FORMATS" "plan=$LT_CORE_PLAN_FORMATS review=$LT_CORE_REVIEW_FORMATS"

# Name-first reporters (the harness's assert_eq is actual-first).
lt_eq() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "$3")"; fi; }
# Literal substring match in-shell; the failure detail shows at most 240 chars of the haystack.
lt_has() { if [[ "$3" == *"$2"* ]]; then pass "$1"; else fail "$1" "missing $(printf '%q' "$2") in $(printf '%q' "${3:0:240}")"; fi; }
lt_lacks() { if [[ "$3" == *"$2"* ]]; then fail "$1" "unexpected $(printf '%q' "$2") in $(printf '%q' "${3:0:240}")"; else pass "$1"; fi; }

# Implementation presence: a missing module is a FAIL, never a quiet pass.
[ -f "$LT_DRIFT" ] || fail "implementation missing: bin/lib/concern-ledger/drift-tag.sh" "the tag rule has no module yet"
[ -f "$SCRIPT_CHECKOUT_ROOT/bin/check-glossary-ledger-rescan" ] || fail "implementation missing: bin/check-glossary-ledger-rescan" "accept has no rescan yet"

LT_LIB_LOADED=0
set +u
if source "$LT_LIB" >/dev/null 2>&1; then LT_LIB_LOADED=1; fi
set -u
[ "$LT_LIB_LOADED" -eq 1 ] || fail "fixture: bin/lib/concern-ledger.sh loads" "the library refused to load"
# lt <fn> <args...> — one library call in its own subshell (pattern #2111).
lt() { ( set +u; "$@" ); }
lt_rc() { local rc=0; lt "$@" >/dev/null 2>&1 || rc=$?; printf '%s' "$rc"; }

# Fixture texts: C1/C3/C4 are tagged at HIGH/MEDIUM/LOW, C2 is untagged. C3
# shares C1's term, C4 names the other one, so the rescan of C1 must not decide C4.
LT_T1="the summary drifts from the approved wording [glossary-drift term=foo bar] in section two"
LT_T2="the helper lacks an error path for empty input"
LT_T3="[glossary-drift term=foo bar] a second spelling drift sits in the closing table"
LT_T4="the appendix spells the name another way [glossary-drift term=baz qux]"
LT_D1="$(lt cl_discrim "$LT_T1")"; LT_D3="$(lt cl_discrim "$LT_T3")"
[ -n "$LT_D1" ] && [ "$LT_D1" != "$LT_D3" ] || fail "fixture: C1 and C3 have distinct DISCRIMs" "d1=$LT_D1 d3=$LT_D3"

# lt_step_of_format <fmt> — the workflow step that a ledger format's review belongs to.
lt_step_of_format() {
  case "$1" in
    outline-plan) printf outline ;; detail-plan) printf detail ;;
    test-review) printf review_tests ;; review-security-shared) printf review_security ;;
  esac
}
lt_sid() { printf 'lt-%s-%s-%s' "$1" "$2" "$$"; }

# lt_ledger <sid> <fmt> — the path the CLI resolves for this address.
lt_ledger() {
  mkdir -p "$WORKFLOW_STATE_DIR/$1.control"
  printf '%s/%s.control/%s-concern-ledger.txt' "$WORKFLOW_STATE_DIR" "$1" "$2"
}
lt_carrier() { local l; l="$(lt_ledger "$1" "$2")"; printf '%s-concern-carrier.md' "${l%-concern-ledger.txt}"; }
# lt_row <file> <id> <sev> <state> <text> — one 11-field row, SLOT/DISCRIM from the real helpers.
lt_row() {
  printf '%s|%s|%s|1|1|%s|%s|codex|codex|-|%s\n' "$2" "$3" "$4" \
    "$(lt cl_slot_body "$5")" "$(lt cl_discrim "$5")" "$5" >> "$1"
}
# lt_build <sid> <fmt> — the standard fixture: C1..C4 open, plus a carrier
# that already holds an earlier rejection, so "unchanged" is a real comparison.
lt_build() {
  local led car
  led="$(lt_ledger "$1" "$2")"; car="$(lt_carrier "$1" "$2")"
  printf '#concern-ledger-v2|%s|%s|cycle=1\n' "$2" "$1" > "$led"
  lt_row "$led" C1 HIGH open "$LT_T1"
  lt_row "$led" C2 MEDIUM open "$LT_T2"
  lt_row "$led" C3 MEDIUM open "$LT_T3"
  lt_row "$led" C4 LOW open "$LT_T4"
  printf -- '- dprior00 [LOW] REJECTED an earlier concern — reason: settled by the outline\n' > "$car"
}
lt_snap() {
  local f out=""
  for f in "$(lt_ledger "$1" "$2")" "$(lt_carrier "$1" "$2")"; do
    if [ -f "$f" ]; then out="$out$(cksum < "$f");"; else out="${out}none;"; fi
  done
  printf '%s' "$out"
}
lt_field() { grep -m1 -- "^$3|" "$(lt_ledger "$1" "$2")" 2>/dev/null | cut -d'|' -f"$4"; }

# lt_cli <args...> — the real CLI (LT_CLI); sets LT_RC, LT_OUT, LT_ERR.
lt_cli() {
  LT_RC=0
  run_with_timeout 60 bash "$LT_CLI" "$@" >"$LT_ROOT/cli.out" 2>"$LT_ROOT/cli.err" || LT_RC=$?
  LT_OUT="$(tr -d '\r' < "$LT_ROOT/cli.out")"; LT_ERR="$(tr -d '\r' < "$LT_ROOT/cli.err")"
}
lt_reject() { lt_cli reject --plans-dir "$WORKFLOW_PLANS_DIR" --session-id "$1" --format "$2" --id "$3" --reason "${4:-the reviewer misread the glossary}"; }
lt_accept() { lt_cli accept --plans-dir "$WORKFLOW_PLANS_DIR" --session-id "$1" --format "$2" --id "$3" --reason "${4:-the text now uses the glossary term}"; }

# #2814 1-3: the refusal messages are generalised across the glossary-drift and
# upstream-inconsistency tags; only the stable prefix is pinned here.
LT_MSG_REJECT="concern-ledger: reject refused"
LT_MSG_ACCEPT="concern-ledger: accept refused"

# The checkout the rescan reads: main, plus the linked worktree LT_WT that every session records.
# Its glossary holds "foo bar" and "baz qux", so "foobar" and "bazqux" are drifts. Made on first use.
LT_REPO="$LT_ROOT/scan-repo"
LT_WT="$LT_ROOT/scan-wt"
lt_need_repo() {
  [ ! -d "$LT_WT" ] || return 0
  export DEFAULT_BRANCHES=main
  harness_git_init "$LT_REPO"
  mkdir -p "$LT_REPO/docs/glossary"
  printf '# Fixture\n' > "$LT_REPO/README.md"
  printf '# Glossary — user terms\n\n### foo bar\n\n- **Definition**: A fixture term.\n- **Related**: [README.md](../../README.md)\n' > "$LT_REPO/docs/glossary/user.md"
  printf '# Glossary — internal terms\n\n### baz qux\n\n- **Definition**: Another fixture term.\n- **Related**: [README.md](../../README.md)\n' > "$LT_REPO/docs/glossary/internal.md"
  git -C "${LT_REPO:?}" add -A
  git -C "${LT_REPO:?}" -c user.name=t -c user.email=t@example.invalid commit -q -m "fixture: initial"
  git -C "${LT_REPO:?}" branch -M main
  git -C "${LT_REPO:?}" worktree add -q -b fixture-scan "$LT_WT" >/dev/null 2>&1 || fail "fixture: the linked worktree is made"
}

# lt_session <sid> <fmt> — a session at the format's step, its worktree LT_WT, the earlier plans
# approved and clean. A format with no step gets the three plan steps approved.
lt_session() {
  local out
  lt_need_repo
  out="$(run_with_timeout 30 node -e '
    const [, root, sid, step, cwd] = process.argv;
    const F = require(root + "/tests/lib/glossary-check-fixture");
    const steps = { workflow_init: "complete" };
    const approve = [];
    for (const s of F.RA_STEPS) {
      F.writePlan(sid, F.ARTIFACT_OF[s], F.planBody(F.ARTIFACT_OF[s], "foo bar"));
      if (s === step) break;
      steps[s] = "complete";
      approve.push(s);
    }
    if (step !== "-") steps[step] = "pending";
    F.writeState(sid, { steps, approve, cwd });
  ' "$LT_AGENTS_N" "$1" "$(s="$(lt_step_of_format "$2")"; printf '%s' "${s:--}")" "$(np "$LT_WT")" 2>&1)"
  [ -z "$out" ] || fail "fixture: session $1 seeded" "$out"
}

# lt_text <sid> <fmt> <words> — the reviewed text now reads <words>: the plan file, or the staged file.
lt_text() {
  local rel body
  case "$2" in
    outline-plan) printf '# Outline\n\n## Approach\n\nEach %s is checked.\n' "$3" > "$WORKFLOW_PLANS_DIR/$1-outline.md"; return ;;
    detail-plan) printf '# Detail\n\n## Approach\n\nEach %s is checked.\n' "$3" > "$WORKFLOW_PLANS_DIR/$1-detail.md"; return ;;
    test-review) rel=tests/t.sh; body='#!/usr/bin/env bash\n# each %s is checked\nexit 0\n' ;;
    review-security-shared) rel=src/a.js; body='"use strict";\n// each %s is checked\nmodule.exports = 1;\n' ;;
  esac
  mkdir -p "$LT_WT/${rel%/*}"
  # shellcheck disable=SC2059  # the body is one of the two literals above
  printf "$body" "$3" > "$LT_WT/$rel"
  git -C "${LT_WT:?}" add -- "$rel"
}
# lt_ready <sid> <fmt> [words] — the standard ledger on a session whose reviewed text reads <words>.
lt_ready() { lt_build "$1" "$2"; lt_session "$1" "$2"; lt_text "$1" "$2" "${3:-foo bar}"; }
