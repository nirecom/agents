# tests/bin/feature-3077-upstream-list-classify/recommend-history.sh
# Tests: bin/lib/concern-ledger/upstream-recommend.sh, bin/lib/concern-ledger/upstream-tag.sh, bin/review-loop-upstream
# Tags: upstream-inconsistency, concern-ledger, table-driven, issue-3077, scope:issue-specific, pwsh-not-required
# Sourced by tests/bin/feature-3077-upstream-list-classify.sh (after common.sh, FMT and yn).
# #3077 S2: the effective recommend reads the decision history. A choice=A for the same cycle and
# id whose concern comes back unresolved is never A again: B when the quote check passes, C when it
# does not, for deviation-* and upstream-gap alike. Another id with the same quote, an A of another
# cycle and a first-time deviation stay A. upstream-infeasible gets upstream-gap's B check; an
# unknown cause is A with a reason. Observed through `list` column 6 (effective_recommend).

# rh_eff <tsv> <id> — "<effective_recommend>|<downgrade_reason>" of one row, "<no-row>" when absent.
rh_eff() { printf '%s\n' "$1" | awk -F'\t' -v k="C${2#C}" '$2==k {print $6 "|" $8; f=1; exit} END{if(!f) printf "<no-row>"}'; }

RH_DEF="the detail plan changes the stop of the loop"
# id|cause|recommend|quote var|defect|decided A in round 1|want effective recommend in round 2
RH_ROWS=(
  "1|deviation-add|A|UP_Q_LINE|$RH_DEF one|yes|B"
  "2|deviation-remove|A|UP_Q_ABSENT|$RH_DEF two|yes|C"
  "3|upstream-gap|C|UP_Q_LINE|$RH_DEF three|yes|B"
  "4|upstream-gap|C|UP_Q_ABSENT|$RH_DEF four|yes|C"
  "5|upstream-gap|B|UP_Q_ABSENT|$RH_DEF five|yes|C"
  "6|deviation-add|A|UP_Q_LINE|$RH_DEF six|no|A"
  "7|deviation-relax|A|UP_Q_LINE|$RH_DEF seven|other-cycle|A"
)

case_begin "history-a-then-unresolved-is-not-a" "bin/lib/concern-ledger/upstream-recommend.sh"
up_write_plans rh
RH_SPECS=(); RH_REP=()
for row in "${RH_ROWS[@]}"; do
  IFS='|' read -r id cause rec qv def _ _ <<< "$row"
  RH_SPECS+=("$id|HIGH|$(up_tag "$cause" "$rec" intent "${!qv}" "$def")")
done
up_ledger_r1 rh "$FMT" "${RH_SPECS[@]}"
up_report raw "$UP_ROOT/rh1.md" "${RH_SPECS[@]}"
up list --session rh --format "$FMT" --round 1 --from-report "$UP_ROOT/rh1.md"
RH1="$UP_OUT"
ck "history: round 1 lists every concern (precondition)" "0 ${#RH_ROWS[@]}" "$UP_RC $(up_rows "$RH1")"
ck "history: a first-time deviation-add is A in round 1" "A" "$(rh_eff "$RH1" 1 | cut -d'|' -f1)"
ck "history: a first-time deviation-remove is A in round 1" "A" "$(rh_eff "$RH1" 2 | cut -d'|' -f1)"
for row in "${RH_ROWS[@]}"; do
  IFS='|' read -r id _ _ _ _ dec _ <<< "$row"
  h="$(up_hash_of "$RH1" "$id")"
  case "$dec" in
    yes) up decide --session rh --format "$FMT" --id "C$id" --text-hash "$h" --choice A --reason "revise the detail plan"
         ck "history: decide A for C$id exits 0 (precondition)" "0" "$UP_RC" ;;
    other-cycle) printf '2\tC%s\t%s\tA\trevise the detail plan\tledger=present\n' "$id" "$h" >> "$(dec_file rh "$FMT")" ;;
  esac
done
RH_R2=()
for row in "${RH_ROWS[@]}"; do IFS='|' read -r id _ <<< "$row"; RH_R2+=("C$id: unresolved — still not revised"); done
up_ledger_r2 rh "$FMT" "${RH_R2[@]}"
up list --session rh --format "$FMT" --round 2 --from-report "$UP_ROOT/rh1.md"
RH2="$UP_OUT"
ck "history: round 2 lists every concern again (precondition)" "0 ${#RH_ROWS[@]}" "$UP_RC $(up_rows "$RH2")"
for row in "${RH_ROWS[@]}"; do
  IFS='|' read -r id cause rec qv _ dec want <<< "$row"
  ck "history C$id ($cause rec=$rec quote=$qv decided=$dec): round 2 effective recommend is $want" "$want" "$(rh_eff "$RH2" "$id" | cut -d'|' -f1)"
done
case_end

case_begin "infeasible-and-unknown-cause" "bin/lib/concern-ledger/upstream-recommend.sh"
up_write_plans ri
# id|cause|recommend|quote var|defect|want effective recommend|want a downgrade reason
RI_ROWS=(
  "1|upstream-infeasible|B|UP_Q_LINE|the stop cannot be kept with the new loop driver|B|no"
  "2|upstream-infeasible|B|UP_Q_ABSENT|the stop cannot be kept with the new loop driver|A|yes"
  "3|upstream-infeasible|B|UP_Q_LINE|too short|A|yes"
  "4|bogus-cause|B|UP_Q_LINE|the stop cannot be kept with the new loop driver|A|yes"
)
RI_SPECS=()
for row in "${RI_ROWS[@]}"; do
  IFS='|' read -r id cause rec qv def _ _ <<< "$row"
  RI_SPECS+=("$id|HIGH|$(up_tag "$cause" "$rec" intent "${!qv}" "$def")")
done
up_report raw "$UP_ROOT/ri1.md" "${RI_SPECS[@]}"
up list --session ri --format "$FMT" --round 1 --from-report "$UP_ROOT/ri1.md"
RI1="$UP_OUT"
for row in "${RI_ROWS[@]}"; do
  IFS='|' read -r id cause rec qv def want why <<< "$row"
  got="$(rh_eff "$RI1" "$id")"
  ck "cause C$id ($cause quote=$qv): effective recommend is $want" "$want" "${got%%|*}"
  ck "cause C$id ($cause): a downgrade reason is given = $why" "$why" "$(if [ "${got#*|}" != "$got" ] && [ -n "${got#*|}" ]; then printf yes; else printf no; fi)"
done
ck_has "cause: an unknown cause names itself in the reason" "unknown cause" "$(rh_eff "$RI1" 4)"
for id in 1 2 3; do
  ck_lacks "cause C$id: upstream-infeasible is a known cause" "unknown cause" "$(rh_eff "$RI1" "$id")"
done
ck "cause: upstream-infeasible keeps column 4 as the cause" "upstream-infeasible" "$(printf '%s\n' "$RI1" | awk -F'\t' '$2=="C1"{print $4; exit}')"
case_end

case_begin "recommend-functions-after-sourcing" "bin/lib/concern-ledger/upstream-recommend.sh"
RF_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/concern-ledger/upstream-recommend.sh"
ck "source: bin/lib/concern-ledger/upstream-recommend.sh exists" "yes" "$(yn test -f "$RF_LIB")"
ck "source: upstream-recommend.sh defines _cl_upstream_reco" "yes" "$(yn grep -qE '^_cl_upstream_reco\(\)' "$RF_LIB")"
ck "source: upstream-recommend.sh defines cl_upstream_effective_recommend" "yes" "$(yn grep -qE '^cl_upstream_effective_recommend\(\)' "$RF_LIB")"
ck "source: both functions are defined after sourcing concern-ledger.sh" "0" \
  "$(run_with_timeout 30 bash -c '. "$1" >/dev/null 2>&1 || exit 9; declare -F cl_upstream_effective_recommend _cl_upstream_reco >/dev/null; printf "%s" "$?"' _ "$UP_LIB" 2>/dev/null)"
case_end
