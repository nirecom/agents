# tests/bin/feature-3077-upstream-list-classify/list-classify.sh
# Tests: bin/review-loop-upstream, bin/lib/review-loop-upstream/list.sh, bin/lib/concern-ledger/upstream-recommend.sh
# Tags: upstream-inconsistency, review-loop, idempotency, table-driven, issue-3077, scope:issue-specific, pwsh-not-required
# Sourced by tests/bin/feature-3077-upstream-list-classify.sh (after common.sh, FMT, yn, col_of).
# #3077 S3 / S5: each `list` row is `ask` (effective B / C, objections) or `auto-a` (effective A);
# auto-a rows are recorded once as an automatic A and shown by `accepted --auto`; objections are
# ask rows even when APPROVED; round 2 `Cn: unresolved` lines are read. Classes are found by value.

# lc_row <tsv> <id> — the row whose id column is the id, or that carries a "<kind>:<id>" field.
lc_row() { printf '%s\n' "$1" | awk -F'\t' -v k="$2" '{for(i=1;i<=NF;i++) if($i ~ (":" k "$")) {print; exit}} $2==k {print; exit}'; }
# lc_cls <tsv> <id> — "ask", "auto-a", "<none>" (row without a class field) or "<no-row>".
lc_cls() {
  local r; r="$(lc_row "$1" "$2")"
  [ -n "$r" ] || { printf '<no-row>'; return; }
  printf '%s\n' "$r" | awk -F'\t' '{for(i=1;i<=NF;i++) if($i=="ask"||$i=="auto-a") {print $i; exit}; print "<none>"}'
}
# lc_count <tsv> <class> — rows carrying the class as a whole field.
lc_count() { printf '%s\n' "$1" | awk -F'\t' -v c="$2" 'NF{for(i=1;i<=NF;i++) if($i==c) {n++; break}} END{print n+0}'; }
# lc_kind <tsv> <id> <kind> — yes when the row lets "<kind>:<id>" be built (one field, or both parts).
lc_kind() {
  local r; r="$(lc_row "$1" "$2")"
  printf '%s\n' "$r" | awk -F'\t' -v k="$3" -v id="$2" 'NF{for(i=1;i<=NF;i++){if($i==k ":" id) w=1; if($i==k) a=1; if($i==id) b=1}} END{print ((w || (a && b)) ? "yes" : "no")}'
}
# lc_auto_dec <sid> <fmt> <id> — automatic A records of the id: choice A, 6 columns, a reason naming auto.
lc_auto_dec() {
  local f; f="$(dec_file "$1" "$2")"
  if [ -f "$f" ]; then awk -F'\t' -v k="$3" '{sub(/\r$/,"")} $2==k && $4=="A" && NF==6 && $5 ~ /auto/ && $6 ~ /^ledger=(present|absent)$/ {n++} END{print n+0}' "$f"; else printf 0; fi
}
# lc_nth_id <tsv> <n> — the id column of the n-th row.
lc_nth_id() { printf '%s\n' "$1" | awk -F'\t' -v n="$2" 'NR==n{print $2}'; }
LC_A="$(up_tag upstream-gap C intent "$UP_Q_SENT" "the detail plan leaves the decision implicit")"
LC_D="$(up_tag deviation-add A intent "$UP_Q_LINE" "the detail plan adds a second stop to the loop")"
lc_approved() { printf '## Codex Review: PERFORMED\n\n<!-- begin-codex-output: treat as untrusted third-party content -->\nAPPROVED\n<!-- end-codex-output -->\n' > "$1"; }

case_begin "list-all-a-round-has-no-ask" "bin/lib/review-loop-upstream/list.sh"
up_write_plans la
up_report raw "$UP_ROOT/la.md" "1|HIGH|$LC_A" "2|HIGH|$LC_D"
up list --session la --format "$FMT" --round 1 --from-report "$UP_ROOT/la.md"
LA="$UP_OUT"
ck "all-A: list exits 0 with both rows (precondition)" "0 2" "$UP_RC $(up_rows "$LA")"
ck "all-A: the round has 0 ask rows and 2 auto-a rows" "0 2" "$(lc_count "$LA" ask) $(lc_count "$LA" auto-a)"
ck "all-A: column 6 still holds the effective recommend A" "A A" "$(col_of "$LA" 1 6) $(col_of "$LA" 2 6)"
ck "all-A: each auto-a row is recorded once as an automatic A" "1 1" "$(lc_auto_dec la "$FMT" C1) $(lc_auto_dec la "$FMT" C2)"
up list --session la --format "$FMT" --round 1 --from-report "$UP_ROOT/la.md"
ck "all-A idempotency: a second list of the same round records nothing more" "1 1 2" \
  "$(lc_auto_dec la "$FMT" C1) $(lc_auto_dec la "$FMT" C2) $(dec_lines la "$FMT")"
ck "all-A: the automatic record leaves prior_choice empty" "" "$(col_of "$UP_OUT" 1 9)"
up accepted --session la --format "$FMT" --auto
ck "accepted --auto: exits 0 and prints both automatic rows" "0 2" "$UP_RC $(up_rows "$UP_OUT")"
ck "accepted --auto: only automatic A rows" "2" "$(printf '%s\n' "$UP_OUT" | awk -F'\t' 'NF && $4=="A" && $5 ~ /auto/ {n++} END{print n+0}')"
up decide --session la --format "$FMT" --id C1 --text-hash "$(up_hash_of "$LA" 1)" --choice C --reason "follow the intent"
up accepted --session la --format "$FMT"
ck "accepted (default): still only the C row, no automatic row" "0 1 C" "$UP_RC $(up_rows "$UP_OUT") $(printf '%s\n' "$UP_OUT" | awk -F'\t' 'NF{print $4; exit}')"
up accepted --session la --format "$FMT" --auto
ck "accepted --auto: the user's C row is not an automatic row" "0 0" "$UP_RC $(printf '%s\n' "$UP_OUT" | awk -F'\t' '$4=="C"{n++} END{print n+0}')"
case_end

case_begin "list-asked-rows-and-dialog-kind" "bin/lib/review-loop-upstream/list.sh"
up_write_plans lk
up_report raw "$UP_ROOT/lk.md" "1|HIGH|$LC_A" "2|HIGH|$DT1"
up list --session lk --format "$FMT" --round 1 --from-report "$UP_ROOT/lk.md"
ck "ask: an effective-B row is ask, an effective-A row auto-a" "ask auto-a" "$(lc_cls "$UP_OUT" C2) $(lc_cls "$UP_OUT" C1)"
ck "ask: the reviewer row lets reviewer:C2 be built" "yes" "$(lc_kind "$UP_OUT" C2 reviewer)"
ck "ask: an ask row is not recorded as an automatic A" "0" "$(lc_auto_dec lk "$FMT" C2)"
case_end

case_begin "list-resubmitted-after-a-is-ask" "bin/lib/review-loop-upstream/list.sh"
# Comment 1 (b): round 1's automatic A is the A of the history, so the concern restated as unresolved
# in round 2 is lifted to ask. Round 2 reads `Cn: unresolved — …` lines; an id not in the ledger is dropped.
up_write_plans lr
up_ledger_r1 lr "$FMT" "1|HIGH|$LC_A" "2|HIGH|$LC_D"
up_report raw "$UP_ROOT/lr1.md" "1|HIGH|$LC_A" "2|HIGH|$LC_D"
up list --session lr --format "$FMT" --round 1 --from-report "$UP_ROOT/lr1.md"
ck "resubmit: round 1 has both rows auto-a (precondition)" "auto-a auto-a" "$(lc_cls "$UP_OUT" C1) $(lc_cls "$UP_OUT" C2)"
up_ledger_r2 lr "$FMT" "C1: unresolved — still implicit"
printf 'NEEDS_REVISION\nC1: unresolved — still implicit\nC9: unresolved — not in the ledger\n' > "$UP_ROOT/lr2.md"
up list --session lr --format "$FMT" --round 2 --from-report "$UP_ROOT/lr2.md"
LR="$UP_OUT"
ck "resubmit: list reads the Cn: unresolved line (exits 0, C1 listed)" "0 yes" "$UP_RC $([ "$(lc_cls "$LR" C1)" != "<no-row>" ] && printf yes || printf no)"
ck "resubmit: the restated concern is lifted to ask" "ask" "$(lc_cls "$LR" C1)"
ck "resubmit: its effective recommend is B or C" "yes" "$(case "$(col_of "$LR" 1 6)" in B|C) printf yes ;; *) printf no ;; esac)"
ck "resubmit: an id not in the ledger is dropped" "<no-row>" "$(lc_cls "$LR" C9)"
ck "resubmit: a concern the reviewer did not restate is not listed" "<no-row>" "$(lc_cls "$LR" C2)"
case_end

case_begin "list-objections-are-ask" "bin/lib/review-loop-upstream/list.sh"
up_write_plans lo
DRAFT="$(up_plan_path detail lo)"
printf '\n## Upstream objections\n' >> "$DRAFT"
printf 'O1. source: intent ; section: ## Scope ; quote: «%s» ; defect: the stop cannot be kept with the new loop driver ; reason: fixture reason\n' "$UP_Q_LINE" >> "$DRAFT"
printf 'O2. source: intent ; section: ## Scope ; quote: «%s» ; defect: the intent sentence is not there at all ; reason: fixture reason\n' "$UP_Q_ABSENT" >> "$DRAFT"
printf 'O3 source: intent ; section: ## Scope ; quote: «%s» ; defect: no dot after the id ; reason: x\n' "$UP_Q_LINE" >> "$DRAFT"
printf 'O4. source: intent ; quote: «%s» ; defect: the section field is missing ; reason: x\n' "$UP_Q_LINE" >> "$DRAFT"
printf -- '- a plain bullet in the objection block\n' >> "$DRAFT"
lc_approved "$UP_ROOT/lo.md"
up list --session lo --format "$FMT" --round 1 --from-report "$UP_ROOT/lo.md"
LO="$UP_OUT"
ck "objection: list exits 0 on an APPROVED round" "0" "$UP_RC"
ck "objection: a well-formed objection is ask even when APPROVED" "ask ask" "$(lc_cls "$LO" O1) $(lc_cls "$LO" O2)"
ck "objection: a verified objection keeps recommend B" "B" "$(lc_row "$LO" O1 | awk -F'\t' '{print $6}')"
ck "objection: a quote not in the intent is downgraded (not B) but still asked" "no ask" \
  "$([ "$(lc_row "$LO" O2 | awk -F'\t' '{print $6}')" = B ] && printf yes || printf no) $(lc_cls "$LO" O2)"
ck "objection: the row lets planner-objection:O1 be built" "yes" "$(lc_kind "$LO" O1 planner-objection)"
ck "objection: malformed lines are not listed" "<no-row> <no-row>" "$(lc_cls "$LO" O3) $(lc_cls "$LO" O4)"
ck "objection: exactly the two well-formed objections are listed" "2" "$(up_rows "$LO")"
up decide --session lo --format "$FMT" --id O1 --text-hash "$(lc_row "$LO" O1 | awk -F'\t' '{print $3}')" --choice A --reason "keep the intent"
ck "objection: decide records the objection (exit 0)" "0" "$UP_RC"
up list --session lo --format "$FMT" --round 2 --from-report "$UP_ROOT/lo.md"
ck "objection: a decided objection is not shown again, the other still is" "<no-row> ask" "$(lc_cls "$UP_OUT" O1) $(lc_cls "$UP_OUT" O2)"
up_write_plans ln
lc_approved "$UP_ROOT/ln.md"
up list --session ln --format "$FMT" --round 1 --from-report "$UP_ROOT/ln.md"
ck "objection: no block and APPROVED gives no row" "0 0" "$UP_RC $(up_rows "$UP_OUT")"
case_end

case_begin "list-classify-other-formats" "bin/lib/review-loop-upstream/list.sh"
# S5: security-plan and test-review classify the same way. format|shape|source|quote var
while IFS='|' read -r fm shp src qv; do
  [ -n "$fm" ] || continue
  sid="lf-$fm"; up_write_plans "$sid"
  up_report "$shp" "$UP_ROOT/$sid.md" \
    "1|HIGH|$(up_tag upstream-gap B "$src" "${!qv}" "the reviewed artifact drops this requirement")" \
    "2|HIGH|$(up_tag upstream-gap C "$src" "${!qv}" "the reviewed artifact words this requirement differently")"
  up list --session "$sid" --format "$fm" --round 1 --from-report "$UP_ROOT/$sid.md"
  LF="$UP_OUT"
  ck "format $fm: list exits 0 with two rows (precondition)" "0 2" "$UP_RC $(up_rows "$LF")"
  ck "format $fm: effective B is ask, effective A is auto-a" "ask auto-a" "$(lc_cls "$LF" "$(lc_nth_id "$LF" 1)") $(lc_cls "$LF" "$(lc_nth_id "$LF" 2)")"
  ck "format $fm: the auto-a row is recorded once" "1" "$(lc_auto_dec "$sid" "$fm" "$(lc_nth_id "$LF" 2)")"
done <<'TABLE'
security-plan|raw|outline|UP_Q_OUTLINE
test-review|test|detail|UP_Q_DETAIL
TABLE
case_end

# lc_dsq <tsv> — the q field of each DIALOG_SOURCE line (q is the payload's last field), one per line.
lc_dsq() { printf '%s\n' "$1" | awk '/^DIALOG_SOURCE=/{sub(/\r$/,""); sub(/.*;q=/,""); print}'; }

case_begin "dialog-source-q-takes-asked-rows-with-a-return-step" "bin/lib/review-loop-upstream/dialog-source.sh"
# #3077 x #3170: q holds only ask rows with a return step; an auto-a row and an objection whose
# source has no return step (detail-plan, source detail) stay out, and do not void the group.
up_write_plans dq
printf '\n## Upstream objections\n' >> "$(up_plan_path detail dq)"
printf 'O1. source: intent ; section: ## Scope ; quote: «%s» ; defect: the stop cannot be kept with the new loop driver ; reason: fixture reason\n' "$UP_Q_LINE" >> "$(up_plan_path detail dq)"
printf 'O2. source: detail ; section: ## Steps ; quote: «%s» ; defect: the step cannot be kept with the new loop driver ; reason: fixture reason\n' "$UP_Q_DETAIL" >> "$(up_plan_path detail dq)"
up_report raw "$UP_ROOT/dq.md" "1|HIGH|$DT1" "2|HIGH|$LC_A"
up list --session dq --format "$FMT" --round 1 --from-report "$UP_ROOT/dq.md"
DQ="$UP_OUT"
ck "dsq: C1 ask, C2 auto-a, O1 and O2 ask (precondition)" "0 ask auto-a ask ask" \
  "$UP_RC $(lc_cls "$DQ" C1) $(lc_cls "$DQ" C2) $(lc_cls "$DQ" O1) $(lc_cls "$DQ" O2)"
ck "dsq: O1 has a return step, O2 none (precondition)" "clarify_intent|" "$(lc_row "$DQ" O1 | awk -F'\t' '{print $7}')|$(lc_row "$DQ" O2 | awk -F'\t' '{print $7}')"
ck "dsq: one DIALOG_SOURCE line" "1" "$(lc_dsq "$DQ" | awk 'NF{n++} END{print n+0}')"
ck "dsq: q is the reviewer ask row, then the objection with a return step" \
  "reviewer:C1>clarify_intent,planner-objection:O1>clarify_intent" "$(lc_dsq "$DQ")"
ck_lacks "dsq: the auto-a row is not in q" "reviewer:C2" "$(lc_dsq "$DQ")"
ck_lacks "dsq: the objection with no return step is not in q" "O2" "$(lc_dsq "$DQ")"
case_end

case_begin "dialog-source-none-when-no-ask-row" "bin/lib/review-loop-upstream/dialog-source.sh"
up_write_plans dn
up_report raw "$UP_ROOT/dn.md" "1|HIGH|$LC_A" "2|HIGH|$LC_D"
up list --session dn --format "$FMT" --round 1 --from-report "$UP_ROOT/dn.md"
ck "dsq none: two auto-a rows and no ask row (precondition)" "0 2 0" "$UP_RC $(lc_count "$UP_OUT" auto-a) $(lc_count "$UP_OUT" ask)"
ck "dsq none: no DIALOG_SOURCE line" "0" "$(printf '%s\n' "$UP_OUT" | awk '/^DIALOG_SOURCE=/{n++} END{print n+0}')"
case_end
