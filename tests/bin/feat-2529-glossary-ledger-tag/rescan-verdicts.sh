[ "${TEST_FIXTURE_GROUP:-}" = "feat-2529-glossary-ledger-tag" ] || { echo "run through the feat-2529-glossary-ledger-tag entry" >&2; exit 1; }
# tests/bin/feat-2529-glossary-ledger-tag/rescan-verdicts.sh
# #3314 S4: how the ledger reads each answer of bin/check-glossary-ledger-rescan. The ledger CLIs run
# from a checkout copy whose rescan is a stub, so every exit code is reachable: only 0 closes, 1 and 2
# (and anything else) refuse with rc 4, and the stub's stderr reaches the user. What the real rescan
# answers is in feature-3314-ledger-rescan.js.

LT_RV="$LT_ROOT/stub-checkout"; mkdir -p "$LT_RV/bin"
cp -R "$SCRIPT_CHECKOUT_ROOT/hooks" "$LT_RV/hooks"
cp -R "$SCRIPT_CHECKOUT_ROOT/bin/lib" "$LT_RV/bin/lib"
cp "$SCRIPT_CHECKOUT_ROOT/bin/concern-ledger" "$SCRIPT_CHECKOUT_ROOT/bin/review-loop-upstream" "$SCRIPT_CHECKOUT_ROOT/bin/workflow-control-dir" "$LT_RV/bin/"
cat > "$LT_RV/bin/check-glossary-ledger-rescan" <<'JS'
#!/usr/bin/env node
"use strict";
const args = process.argv.slice(2);
const pairs = [];
for (let i = 0; i < args.length; i += 2) pairs.push(`${args[i]}=${args[i + 1]}`);
require("node:fs").appendFileSync(process.env.LT_RV_LOG, `${pairs.sort().join("|")}\n`);
process.stderr.write("stub rescan: stage the file, then retry\n");
process.exit(Number(process.env.LT_RV_RC));
JS
export LT_RV_LOG LT_RV_RC=0
LT_RV_LOG="$(np "$LT_ROOT")/rescan.log"
LT_RV_REAL_CLI="$LT_CLI"; LT_CLI="$LT_RV/bin/concern-ledger"
lt_rv_log() { cat "$LT_RV_LOG" 2>/dev/null; }

fmt=detail-plan
sid="$(lt_sid rv "$fmt")"; lt_build "$sid" "$fmt"; lt_session "$sid" "$fmt"; before="$(lt_snap "$sid" "$fmt")"
for LT_RV_RC in 1 2 3 127; do
  lt_accept "$sid" "$fmt" C1
  lt_eq "rescan exit $LT_RV_RC: accept exits 4" 4 "$LT_RC"
  lt_eq "rescan exit $LT_RV_RC: accept writes nothing" "$before" "$(lt_snap "$sid" "$fmt")"
  [ "$LT_RV_RC" -ne 2 ] || lt_has "rescan exit 2: its cause and way out reach the user" "stub rescan: stage the file, then retry" "$LT_ERR"
done
LT_RV_RC=0
: > "$LT_RV_LOG"
lt_accept "$sid" "$fmt" C2
lt_eq "an untagged concern exits 2 whatever the rescan says" 2 "$LT_RC"
lt_reject "$sid" "$fmt" C1
lt_eq "reject of a tagged concern exits 4 though the rescan would pass" 4 "$LT_RC"
lt_eq "neither asked the rescan" "" "$(lt_rv_log)"
lt_eq "neither wrote anything" "$before" "$(lt_snap "$sid" "$fmt")"
lt_accept "$sid" "$fmt" C1 "section two was reworded"
lt_eq "rescan exit 0: accept exits 0" 0 "$LT_RC"
lt_eq "rescan exit 0: C1 is closed" rejected "$(lt_field "$sid" "$fmt" C1 3)"
line="$(grep -F -- "- $LT_D1 " "$(lt_carrier "$sid" "$fmt")" 2>/dev/null)"
lt_has "rescan exit 0: the carrier line is labelled" "accepted(glossary-drift)" "$line"
lt_has "rescan exit 0: the carrier line keeps the reason" "section two was reworded" "$line"
lt_eq "the rescan is asked once, for this session, format and term" "--format=$fmt|--session=$sid|--term=foo bar" "$(lt_rv_log)"

# A concern that also carries the upstream-inconsistency tag closes only when both conditions hold.
LT_RV_BOTH='[glossary-drift term=foo bar] [upstream-inconsistency cause=upstream-gap recommend=C source=intent] section: Scope ; quote: «x» ; downstream: «y» ; defect: z ; reason: r'
LT_RV_HASH="$(lt cl_upstream_text_hash "[HIGH] $LT_RV_BOTH")"
# lt_rv_both <tag> — a session whose C1 carries both tags, listed in round 1. Sets sid, before, dec.
lt_rv_both() {
  local led
  sid="$(lt_sid "$1" "$fmt")"; led="$(lt_ledger "$sid" "$fmt")"; lt_session "$sid" "$fmt"
  printf '#concern-ledger-v2|%s|%s|cycle=1\n' "$fmt" "$sid" > "$led"; lt_row "$led" C1 HIGH open "$LT_RV_BOTH"
  printf '1\t1\tC1\t%s\n' "$LT_RV_HASH" > "${led%-concern-ledger.txt}-upstream-seen.tsv"
  dec="${led%-concern-ledger.txt}-upstream-decisions.tsv"; before="$(lt_snap "$sid" "$fmt")"
}
# lt_rv_decide — the user's recorded C through the real decide. Sets LT_RC and LT_ERR.
lt_rv_decide() {
  LT_RC=0
  run_with_timeout 60 bash "$LT_RV/bin/review-loop-upstream" decide --session "$sid" --format "$fmt" --id C1 --text-hash "$LT_RV_HASH" --choice C --reason "kept as designed" > /dev/null 2> "$LT_ROOT/dec.err" || LT_RC=$?
  LT_ERR="$(tr -d '\r' < "$LT_ROOT/dec.err")"
}
lt_rv_both rvb
lt_accept "$sid" "$fmt" C1
lt_eq "both tags, text fixed, no recorded C: accept exits 4" 4 "$LT_RC"
lt_eq "both tags, text fixed, no recorded C: nothing written" "$before" "$(lt_snap "$sid" "$fmt")"
for LT_RV_RC in 1 2; do
  rm -f -- "$dec"
  lt_rv_decide
  lt_eq "both tags, rescan exit $LT_RV_RC: decide C is recorded (0)" 0 "$LT_RC"
  lt_has "both tags, rescan exit $LT_RV_RC: the C row stays" "$LT_RV_HASH"$'\tC\t' "$(cat "$dec" 2>/dev/null)"
  lt_has "both tags, rescan exit $LT_RV_RC: the user is told what still holds C1" "glossary-drift" "$LT_ERR"
  lt_lacks "both tags, rescan exit $LT_RV_RC: no retired sentinel is named" "WORKFLOW_GLOSSARY_ACCEPTED" "$LT_ERR"
  lt_accept "$sid" "$fmt" C1
  lt_eq "both tags, C recorded, rescan exit $LT_RV_RC: accept exits 4" 4 "$LT_RC"
  lt_eq "both tags, rescan exit $LT_RV_RC: the concern stays open" "$before" "$(lt_snap "$sid" "$fmt")"
done
LT_RV_RC=0
lt_reject "$sid" "$fmt" C1
lt_eq "both tags and both conditions met: reject still exits 4" 4 "$LT_RC"
lt_accept "$sid" "$fmt" C1
lt_eq "both tags and both conditions met: accept exits 0" 0 "$LT_RC"
lt_eq "both tags and both conditions met: C1 is closed" rejected "$(lt_field "$sid" "$fmt" C1 3)"
lt_rv_both rvd
lt_rv_decide
lt_eq "both tags, text fixed: decide C exits 0" 0 "$LT_RC"
lt_eq "both tags, text fixed: decide C closes C1" rejected "$(lt_field "$sid" "$fmt" C1 3)"

LT_CLI="$LT_RV_REAL_CLI"
