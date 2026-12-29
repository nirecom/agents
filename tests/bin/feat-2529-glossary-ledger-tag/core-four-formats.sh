# tests/bin/feat-2529-glossary-ledger-tag/core-four-formats.sh
# T8-1..T8-4 over every ledger format: (a) reject of a tagged concern exits 4 and
# writes nothing, even once the text is fixed; (b) accept while the drift is still in the text
# exits 4 and writes nothing; (c) accept once the text is fixed closes the concern and labels the
# carrier, and only for the term that is gone; (d) untagged concerns keep reject and refuse accept
# with 2. LT_CORE_FORMATS names the formats one entrypoint runs (split on the time budget); the
# two entrypoints cover LT_FORMATS.

for fmt in $LT_CORE_FORMATS; do
  # (a) reject refused.
  sid="$(lt_sid rj "$fmt")"; lt_ready "$sid" "$fmt" "foo bar"; before="$(lt_snap "$sid" "$fmt")"
  for id in C1 C3 C4; do
    lt_reject "$sid" "$fmt" "$id"
    lt_eq "$fmt: reject $id (tagged) exits 4 though the text is fixed" 4 "$LT_RC"
    lt_has "$fmt: reject $id names the tag" "$LT_MSG_REJECT" "$LT_ERR"
  done
  lt_lacks "$fmt: the reject message names no retired sentinel" "WORKFLOW_GLOSSARY_ACCEPTED" "$LT_ERR"
  lt_eq "$fmt: refused rejects leave ledger and carrier untouched" "$before" "$(lt_snap "$sid" "$fmt")"
  lt_eq "$fmt: C1 stays open after refused reject" open "$(lt_field "$sid" "$fmt" C1 3)"

  # (b) accept while both drifts are in the text.
  sid="$(lt_sid ac "$fmt")"; lt_ready "$sid" "$fmt" "foobar and bazqux"; before="$(lt_snap "$sid" "$fmt")"
  for id in C1 C4; do
    lt_accept "$sid" "$fmt" "$id"
    lt_eq "$fmt: accept $id with the drift in the text exits 4" 4 "$LT_RC"
    lt_has "$fmt: accept $id with the drift in the text says why" "$LT_MSG_ACCEPT" "$LT_ERR"
  done
  lt_lacks "$fmt: the accept message names no retired sentinel" "WORKFLOW_GLOSSARY_ACCEPTED" "$LT_ERR"
  lt_eq "$fmt: refused accepts leave files untouched" "$before" "$(lt_snap "$sid" "$fmt")"

  # (c) the same session after one term is fixed, then the other.
  lt_text "$sid" "$fmt" "foo bar and bazqux"
  for id in C1 C3; do
    lt_accept "$sid" "$fmt" "$id" "section two was reworded"
    lt_eq "$fmt: accept $id once its term is fixed exits 0" 0 "$LT_RC"
    lt_eq "$fmt: accepted $id is rejected-state" rejected "$(lt_field "$sid" "$fmt" "$id" 3)"
  done
  car="$(cat "$(lt_carrier "$sid" "$fmt")" 2>/dev/null)"
  lt_has "$fmt: carrier keeps the earlier line" "dprior00" "$car"
  line="$(printf '%s\n' "$car" | grep -F -- "- $LT_D1 " | head -n1)"
  lt_has "$fmt: carrier line for C1 is labelled accepted(glossary-drift)" "accepted(glossary-drift)" "$line"
  lt_has "$fmt: carrier line for C1 keeps the reason" "section two was reworded" "$line"
  lt_eq "$fmt: C2 untouched by accepts" open "$(lt_field "$sid" "$fmt" C2 3)"
  lt_accept "$sid" "$fmt" C4
  lt_eq "$fmt: accept C4 while its own term still drifts exits 4" 4 "$LT_RC"
  lt_text "$sid" "$fmt" "foo bar and baz qux"
  lt_accept "$sid" "$fmt" C4
  lt_eq "$fmt: accept C4 once its term is fixed exits 0" 0 "$LT_RC"

  # (d) untagged concerns.
  sid="$(lt_sid ut "$fmt")"; lt_build "$sid" "$fmt"
  lt_reject "$sid" "$fmt" C2
  lt_eq "$fmt: reject C2 (untagged) exits 0" 0 "$LT_RC"
  lt_eq "$fmt: rejected C2 is rejected-state" rejected "$(lt_field "$sid" "$fmt" C2 3)"
  sid="$(lt_sid ua "$fmt")"; lt_build "$sid" "$fmt"; before="$(lt_snap "$sid" "$fmt")"
  lt_accept "$sid" "$fmt" C2
  lt_eq "$fmt: accept C2 (untagged) exits 2" 2 "$LT_RC"
  # Exit 2 is also the usage code; the refusal must come from a known subcommand.
  lt_lacks "$fmt: accept is a known subcommand" "unknown subcommand" "$LT_ERR"
  lt_lacks "$fmt: accept takes the documented options" "unknown option" "$LT_ERR"
  lt_eq "$fmt: refused untagged accept leaves files untouched" "$before" "$(lt_snap "$sid" "$fmt")"
done
