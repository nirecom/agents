# tests/bin/feature-2814-course-correction-decide/dialog-source.sh
# #3170 S4-5 case bodies of ../feature-2814-course-correction-decide.sh (sourced after its pins and
# common.sh; the caller owns the case markers): `list` ends with one DIALOG_SOURCE=<value> line per
# group of up to 4 rows whose prior_choice is empty; the value is the upstream-b-source v1 payload.

DS_SRC_MOD="$(np "$SCRIPT_CHECKOUT_ROOT")/hooks/lib/upstream-b-source.js"
DS_RR="$(np "$SCRIPT_CHECKOUT_ROOT")/bin/review-rounds"

# ds_lines <out> — the DIALOG_SOURCE values, one per line, in output order.
ds_lines() { printf '%s\n' "$1" | awk '/^DIALOG_SOURCE=/{sub(/^DIALOG_SOURCE=/,""); sub(/\r$/,""); print}'; }
ds_count() { ds_lines "$1" | awk 'NF{n++} END{print n+0}'; }
# ds_tail_ok <out> — yes when no TSV row follows the first DIALOG_SOURCE line (they close the output).
ds_tail_ok() { printf '%s\n' "$1" | awk 'NF && /^DIALOG_SOURCE=/{s=1; next} NF && s{bad=1} END{print (bad ? "no" : "yes")}'; }
# ds_expect_q <out> — the q the pending rows imply: <kind>:<id>><col7>, grouped 4 per line.
ds_expect_q() {
  printf '%s\n' "$1" | awk -F'\t' 'NF && !/^DIALOG_SOURCE=/ && $9=="" {q = q (n%4 ? "," : (n ? "\n" : "")) "reviewer:" $2 ">" $7; n++} END{if (n) print q}'
}
# ds_decode <value> — "f c e r q" of the decoded payload, "null" when decode refuses, "missing" without the module.
ds_decode() {
  run_with_timeout 30 node -e '
    let m; try { m = require(process.argv[1]); } catch (_e) { process.stdout.write("missing"); process.exit(0); }
    const o = m.decode(process.argv[2]);
    if (!o) { process.stdout.write("null"); process.exit(0); }
    const q = o.items.map((i) => `${i.kind}:${i.id}>${i.step}`).join(",");
    process.stdout.write([o.format, o.cycle, o.reentry, o.round, q].join(" "));
  ' "$DS_SRC_MOD" "$1" 2>/dev/null || printf 'error'
}
# ds_next_reentry <sid> — the reentry `bin/review-rounds next-round` reports for detail-plan.
ds_next_reentry() { run_with_timeout 30 node "$DS_RR" next-round --session "$1" --format "$FMT" 2>/dev/null | awk -F= '$1=="reentry"{print $2}' | tr -d '\r'; }
# ds_specs <n> — n report specs with distinct tags (same quote, different defect).
ds_specs() { local i; for ((i = 1; i <= $1; i++)); do printf '%s|HIGH|%s\n' "$i" "$(up_tag upstream-gap B intent "$UP_Q_LINE" "defect number $i")"; done; }

# ds_five_rows — 5 pending rows: 2 lines (4 + 1), after every row, values round-trip through decode.
ds_five_rows() {
  local specs=() out vals v i=0 want_q round=3
  mapfile -t specs < <(ds_specs 5)
  up_write_plans ds5
  up_report test "$UP_ROOT/ds5.md" "${specs[@]}"
  # Without a ledger, a round > 1 lists only rows an earlier round listed: list round 1 first.
  up list --session ds5 --format "$FMT" --round 1 --from-report "$UP_ROOT/ds5.md"
  up list --session ds5 --format "$FMT" --round "$round" --from-report "$UP_ROOT/ds5.md"
  out="$UP_OUT"
  ck "ds 5 rows: list exits 0 with 5 TSV rows (precondition)" "0 5" "$UP_RC $(up_rows "$out")"
  ck "ds 5 rows: two DIALOG_SOURCE lines" "2" "$(ds_count "$out")"
  ck "ds 5 rows: the DIALOG_SOURCE lines close the output" "yes" "$(ds_tail_ok "$out")"
  local cyc reent
  cyc="$(up_col 1 "$out")"
  reent="$(ds_next_reentry ds5)"
  ck "ds 5 rows: next-round reports a reentry (precondition)" "yes" "$([[ "$reent" =~ ^[0-9]+$ ]] && printf yes || printf "no($reent)")"
  mapfile -t want_q < <(ds_expect_q "$out")
  mapfile -t vals < <(ds_lines "$out")
  for v in "${vals[@]}"; do
    ck_has "ds 5 rows: value $i starts with the dialog id and v1" "codex-review-loop.upstream-inconsistency~v1;" "$v"
    ck "ds 5 rows: value $i is f=$FMT c=<ledger cycle> e=<next-round reentry> r=--round q=<rows in order>" \
      "codex-review-loop.upstream-inconsistency~v1;f=$FMT;c=$cyc;e=$reent;r=$round;q=${want_q[$i]:-<none>}" "$v"
    ck "ds 5 rows: value $i round-trips through decode" "$FMT $cyc $reent $round ${want_q[$i]:-<none>}" "$(ds_decode "$v")"
    i=$((i + 1))
  done
}

# ds_no_rows — no pending row, no DIALOG_SOURCE line.
ds_no_rows() {
  up_write_plans ds0
  up_report test "$UP_ROOT/ds0.md"
  up list --session ds0 --format "$FMT" --round 1 --from-report "$UP_ROOT/ds0.md"
  ck "ds 0 rows: list lists no row (precondition)" "0" "$(up_rows "$UP_OUT")"
  ck "ds 0 rows: no DIALOG_SOURCE line" "0" "$(ds_count "$UP_OUT")"
}

# ds_choice_excluded — a row that already has a prior_choice is not in q.
ds_choice_excluded() {
  local specs=() first second
  mapfile -t specs < <(ds_specs 2)
  up_write_plans dsx
  up_report test "$UP_ROOT/dsx1.md" "${specs[@]}"
  listed dsx 1 "$UP_ROOT/dsx1.md"
  first="$LID"
  second="$(printf '%s\n' "$UP_OUT" | awk -F'\t' 'NF && !/^DIALOG_SOURCE=/{n++; if (n == 2) {print $2; exit}}')"
  up decide --session dsx --format "$FMT" --id "$first" --text-hash "$LH" --choice C --reason "keep it as is"
  ck "ds choice: the C decide exits 0 (precondition)" "0" "$UP_RC"
  up_report test "$UP_ROOT/dsx2.md" "${specs[@]}"
  up list --session dsx --format "$FMT" --round 2 --from-report "$UP_ROOT/dsx2.md"
  ck "ds choice: the decided row carries prior_choice C (precondition)" "C" "$(printf '%s\n' "$UP_OUT" | awk -F'\t' -v k="$first" '$2==k{print $9; exit}')"
  ck "ds choice: one DIALOG_SOURCE line" "1" "$(ds_count "$UP_OUT")"
  ck_lacks "ds choice: the decided row is not in q" "reviewer:$first>" "$(ds_lines "$UP_OUT")"
  ck_has "ds choice: the pending row is in q" "reviewer:$second>" "$(ds_lines "$UP_OUT")"
}
