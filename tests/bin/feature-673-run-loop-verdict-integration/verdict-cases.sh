case_begin "verdict-round1-by-severity" "bin/review-loop-verdict"
# ---------------------------------------------------------------------------
# 1. Round 1, all LOW concerns → APPROVED (end-to-end happy path)
# ---------------------------------------------------------------------------
{
  TMP=$(mktemp -d); trap 'rm -rf "$TMP"' RETURN
  MOCK=$(setup_mock_env "$TMP")
  PLANS=$(setup_plans_dir "$TMP")
  LEDGER="$TMP/ledger.txt"
  make_review_codex_mock "$MOCK" "NEEDS_REVISION
1. [LOW] nit one
2. [LOW] nit two"
  rc=0
  invoke "$MOCK" --format detail-plan --session-id i1 --plans-dir "$PLANS" \
    --draft-file "$PLANS/draft.md" --cap 3 \
    --accepted-tradeoffs "$PLANS/outline.md" --round 1 --ledger "$LEDGER" >/dev/null 2>&1 || rc=$?
  if [[ $rc -eq 0 ]]; then
    pass "1: round 1 all LOW → APPROVED (exit 0)"
  else
    fail "1: round 1 all LOW → expected exit 0, got $rc"
  fi
}

# ---------------------------------------------------------------------------
# 2. Round 1, HIGH concern present → CONTINUE, ledger written
# ---------------------------------------------------------------------------
{
  TMP=$(mktemp -d); trap 'rm -rf "$TMP"' RETURN
  MOCK=$(setup_mock_env "$TMP")
  PLANS=$(setup_plans_dir "$TMP")
  LEDGER="$TMP/ledger.txt"
  make_review_codex_mock "$MOCK" "NEEDS_REVISION
1. [HIGH] big issue
2. [LOW] minor"
  rc=0
  invoke "$MOCK" --format detail-plan --session-id i2 --plans-dir "$PLANS" \
    --draft-file "$PLANS/draft.md" --cap 3 \
    --accepted-tradeoffs "$PLANS/outline.md" --round 1 --ledger "$LEDGER" >/dev/null 2>&1 || rc=$?
  if [[ $rc -eq 1 ]] && [[ -f "$LEDGER" ]] && grep -q "^C1|HIGH|" "$LEDGER"; then
    pass "2: round 1 HIGH → CONTINUE (exit 1) + ledger written"
  else
    fail "2: round 1 HIGH → expected exit 1 + ledger, got exit $rc, ledger: $(cat "$LEDGER" 2>/dev/null)"
  fi
}
case_end

# #3143: there is no extension budget and no AUTO_EXTEND (exit 5); an open HIGH at the cap is terminal.
case_begin "verdict-cap-and-risk-signal" "bin/review-loop-verdict"
# ---------------------------------------------------------------------------
# 3. Round 2 under cap 3, HIGH persists → CONTINUE (exit 1), never exit 5
# ---------------------------------------------------------------------------
{
  TMP=$(mktemp -d); trap 'rm -rf "$TMP"' RETURN
  MOCK=$(setup_mock_env "$TMP")
  PLANS=$(setup_plans_dir "$TMP")
  i3() {
    invoke "$MOCK" --format detail-plan --session-id i3 --plans-dir "$PLANS" \
      --draft-file "$PLANS/draft.md" --cap 3 \
      --accepted-tradeoffs "$PLANS/outline.md" >/dev/null 2>&1
  }
  make_review_codex_mock "$MOCK" "NEEDS_REVISION
1. [HIGH] big issue"
  rc=0; i3 || rc=$?
  [[ $rc -eq 1 ]] || fail "3: precondition round 1 HIGH → CONTINUE (exit 1), got $rc"
  make_review_codex_mock "$MOCK" "NEEDS_REVISION
C1: unresolved — still big"
  rc=0; i3 || rc=$?
  if [[ $rc -eq 1 ]]; then
    pass "3: round 2 HIGH under cap 3 → CONTINUE (exit 1), not AUTO_EXTEND"
  else
    fail "3: round 2 HIGH under cap 3 → expected CONTINUE (exit 1), got $rc"
  fi
}

# ---------------------------------------------------------------------------
# 3b. Round 2 at cap 2, HIGH persists, no --risk-signal → HIGH_UNRESOLVED
#     (exit 6). Used to be exit 0, reporting an unresolved HIGH as approved
#     (#2068). Ledger and artifact must outlive the refusal for the caller.
# ---------------------------------------------------------------------------
{
  TMP=$(mktemp -d); trap 'rm -rf "$TMP"' RETURN
  MOCK=$(setup_mock_env "$TMP")
  PLANS=$(setup_plans_dir "$TMP")
  i3b() {
    invoke "$MOCK" --format detail-plan --session-id i3b --plans-dir "$PLANS" \
      --draft-file "$PLANS/draft.md" --cap 2 \
      --accepted-tradeoffs "$PLANS/outline.md" >/dev/null 2>&1
  }
  make_review_codex_mock "$MOCK" "NEEDS_REVISION
1. [HIGH] big issue"
  rc=0; i3b || rc=$?
  [[ $rc -eq 1 ]] || fail "3b: precondition round 1 HIGH → CONTINUE (exit 1), got $rc"
  make_review_codex_mock "$MOCK" "NEEDS_REVISION
C1: unresolved — still big"
  rc=0; i3b || rc=$?
  if [[ $rc -eq 6 ]]; then
    pass "3b: round 2 HIGH at cap 2 no risk → HIGH_UNRESOLVED (exit 6)"
  else
    fail "3b: round 2 HIGH at cap 2 no risk → expected HIGH_UNRESOLVED (exit 6), got $rc"
  fi
  if [[ -f "$WORKFLOW_STATE_DIR/i3b.control/detail-plan-concern-ledger.txt" ]]; then
    pass "3b: the ledger survives the refusal, so the concern keeps its identity"
  else
    fail "3b: the ledger was dropped, losing the HIGH the exit is about"
  fi
  if [[ -f "$WORKFLOW_STATE_DIR/i3b.control/detail-plan-unresolved-concerns.json" ]]; then
    pass "3b: and the unresolved concern is written out for the caller to read"
  else
    fail "3b: no unresolved-concerns artifact was written for the refused round"
  fi
}

# ---------------------------------------------------------------------------
# 3c. Round 2 at cap 2, HIGH persists, WITH --risk-signal → ESCALATE (exit 2)
# ---------------------------------------------------------------------------
{
  TMP=$(mktemp -d); trap 'rm -rf "$TMP"' RETURN
  MOCK=$(setup_mock_env "$TMP")
  PLANS=$(setup_plans_dir "$TMP")
  i3c() {
    invoke "$MOCK" --format detail-plan --session-id i3c --plans-dir "$PLANS" \
      --draft-file "$PLANS/draft.md" --cap 2 \
      --accepted-tradeoffs "$PLANS/outline.md" --risk-signal "intent-unachievable" >/dev/null 2>&1
  }
  make_review_codex_mock "$MOCK" "NEEDS_REVISION
1. [HIGH] big issue"
  rc=0; i3c || rc=$?
  [[ $rc -eq 1 ]] || fail "3c: precondition round 1 HIGH → CONTINUE (exit 1), got $rc"
  make_review_codex_mock "$MOCK" "NEEDS_REVISION
C1: unresolved — still big"
  rc=0; i3c || rc=$?
  if [[ $rc -eq 2 ]]; then
    pass "3c: round 2 HIGH at cap 2 risk-signal → ESCALATE (exit 2)"
  else
    fail "3c: round 2 HIGH at cap 2 risk-signal → expected ESCALATE (exit 2), got $rc"
  fi
}
case_end
