# shellcheck shell=bash
# tests/bin/bin-run-tests-baseline-decide-corpus/layer-compare.sh
# Tests: bin/run-tests-baseline
# Tags: run-tests, baseline, decide-shadow, corpus, helper, scope:common, pwsh-not-required, TL2
# #3071 C2 per-layer comparison helpers of corpus (1). _lib.sh sources it; not run on its own.
# cps_compare_layer: opt-in (CPS_COMPARE_LAYER=<n>) old=<n>-vs-default 2-run diff (plan C3-C6 common step 1).
# cps_assert_mb_resolved: the CLI's `merge-base resolved rest=<N>` stderr lines, as many as the table declares (#3071 C1 step 7).
# cps_assert_same_classification: two runs' recorded classification entries are identical (#3071 C7 Risks).

# argv: agents default-out old-out(=off*) shadow-log table(rel TAB changed y|n) cls-default cls-old(CLS_JS lines).
# Prints SAME rel / DIFF rel id / UNEXPLAINED what info / STDERR kind count.
LC_JS="$TMPROOT/layer-compare.js"
cat >"$LC_JS" <<'JSCODE'
"use strict";
const fs = require("fs");
const [agents, defOut, offOut, log, table, clsDef, clsOff] = process.argv.slice(2);
const { findRecordForMismatch } = require(agents + "/bin/lib/run-tests-baseline-decide/recorded-discrepancies.js");
const SAME = { branchRecordsAsNormal: "same", branchRecordsAsInterrupted: "same", branchRecordsIgnored: "same" };
const lines = (f) => (f && fs.existsSync(f) ? fs.readFileSync(f, "utf8").split(/\r?\n/) : []);
const say = (...c) => process.stdout.write(`${c.join("\t")}\n`);
// A `BASELINE: ` line the pattern cannot read (a tab in its path) is reported, never dropped.
function baseline(f, run) {
  const m = new Map();
  for (const l of lines(f)) {
    const x = /^BASELINE: (\S+) (\S+)(?: (.*))?$/.exec(l);
    if (x) m.set(x[2], { class: x[1], detail: x[3] || "" });
    else if (l.startsWith("BASELINE: ")) say("UNEXPLAINED", "baseline-unparsed", `${run}: ${JSON.stringify(l)}`);
  }
  return m;
}
// The two side-result JSON columns after the result column (a v2 row id column, wherever it sits, does not parse as one).
function sidesOf(cols) {
  const js = [];
  for (const c of cols.slice(7)) { try { const v = JSON.parse(c); if (v === null || typeof v === "object") js.push(v); } catch { /* not JSON */ } }
  return js.length >= 2 ? { branchResult: js[0], baseResult: js[1] } : null;
}
const rows = new Map(lines(log).map((l) => l.split("\t")).filter((c) => c[0] === "COMPARED").map((c) => [c[1], c]));
const changed = new Map(lines(table).filter(Boolean).map((l) => l.split("\t")));
const d = baseline(defOut, "default"), o = baseline(offOut, "old"), ids = new Map();
for (const rel of new Set([...d.keys(), ...o.keys()])) {
  const dv = d.get(rel), ov = o.get(rel);
  if (dv && ov && dv.class === ov.class && dv.detail === ov.detail) { say("SAME", rel); continue; }
  if (!dv || !ov) { say("UNEXPLAINED", rel, `BASELINE line only in ${dv ? "default" : "old"}`); continue; }
  const c = rows.get(rel), s = c && sidesOf(c);
  if (!s) { say("UNEXPLAINED", rel, "no COMPARED row with both side results in the shadow log"); continue; }
  if (c[4] !== dv.class || c[5] !== dv.detail) { say("UNEXPLAINED", rel, `default ${dv.class} ${dv.detail} is not decide's ${c[4]} ${c[5]}`); continue; }
  const input = Object.assign({}, s, { testFileChange: changed.get(rel) === "y" ? "changed" : "unchanged", caseComparison: SAME });
  const rec = findRecordForMismatch(input, ov);
  if (rec) { ids.set(rel, rec.id); say("DIFF", rel, rec.id); }
  else say("UNEXPLAINED", rel, `old ${ov.class} ${ov.detail} -> default ${dv.class} ${dv.detail}: no record`);
}
// Classification entries: a differing entry is explained only by its path's BASELINE record id.
// Run-bound fields (time, session) differ between any two runs and are left out of the comparison.
const VOLATILE = /(^|_)(at|time|timestamp|session|sid|run_id)$|At$|Time$/;
const entries = (f) => {
  let a = [];
  try { a = JSON.parse(fs.readFileSync(f, "utf8").trim() || "[]"); } catch { return null; }
  return new Map(a.map((e) => [e.path, JSON.stringify(Object.keys(e).sort().filter((k) => !VOLATILE.test(k)).map((k) => [k, e[k]]))]));
};
const eD = entries(clsDef), eO = entries(clsOff);
if (!eD || !eO || eD.size === 0) say("UNEXPLAINED", "classification", `unreadable or empty entries (default ${eD ? eD.size : "?"}, old ${eO ? eO.size : "?"})`);
else {
  for (const p of new Set([...eD.keys(), ...eO.keys()])) {
    if (eD.get(p) === eO.get(p)) continue;
    if (ids.has(p)) say("DIFF", `classification:${p}`, ids.get(p));
    else say("UNEXPLAINED", "classification", `${p}: entry differs without a BASELINE record id`);
  }
}
const grab = (f, re) => lines(f).filter((l) => re.test(l));
const MB = /^run-tests-baseline: merge-base resolved /, RR = /^run-tests-baseline: branch re-run: (\S+) ([0-9]+)s$/;
const mbD = grab(defOut, MB), mbO = grab(offOut, MB);
if (mbD.join("\n") === mbO.join("\n")) say("STDERR", "merge-base-resolved", mbD.length);
else say("UNEXPLAINED", "merge-base-resolved", `${mbD.join("|")} vs ${mbO.join("|")}`);
const rr = (f) => new Map(grab(f, RR).map((l) => { const x = RR.exec(l); return [x[1], Number(x[2])]; }));
const rD = rr(defOut), rO = rr(offOut);
for (const t of new Set([...rD.keys(), ...rO.keys()])) {
  // The applied seconds may differ only by the live reserve (RTB_LIVE_RESERVE, 20 s) the default run keeps back.
  const gap = rO.get(t) - rD.get(t);
  if (!rD.has(t) || !rO.has(t)) say("UNEXPLAINED", "branch-re-run", `${t} only in ${rD.has(t) ? "default" : "old"}`);
  else if (gap === 0) say("STDERR", "branch-re-run", t);
  else if (gap > 0 && gap <= 20) say("DIFF", `branch-re-run:${t}`, "reserve:RTB_LIVE_RESERVE");
  else say("UNEXPLAINED", "branch-re-run", `${t} applied ${rD.get(t)}s (default) vs ${rO.get(t)}s (old)`);
}
JSCODE

# argv: agents sid — prints the sorted classification entries of the sid as one JSON line.
CLS_JS="$TMPROOT/cls.js"
cat >"$CLS_JS" <<'JSCODE'
"use strict";
const [agents, sid] = process.argv.slice(2);
const s = require(agents + "/hooks/workflow-state").readState(sid);
const c = s && s.steps && s.steps.run_tests && s.steps.run_tests.baseline_classification;
const e = ((c && c.entries) || []).slice().sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
process.stdout.write(`${JSON.stringify(e)}\n`);
JSCODE

# cps_mb_lines_ok <want> <got> — the per-run `merge-base resolved` line count the table declares (CPS_MB_LINES:
# 1 by default, 0 for a table whose merge base is never resolved) equals got. Any other want is invalid and fails.
cps_mb_lines_ok() {
  case "$1" in 0 | 1) [ "$2" = "$1" ] ;; *) return 1 ;; esac
}

# cps_assert_mb_resolved <label> — CPS_OUT has exactly CPS_MB_LINES `merge-base resolved rest=<N>` lines. For one line
# (N counts tests still needing the merge base side), a caller that knows N on a fresh cache sets CPS_MB_REST and
# N must equal it; otherwise N is a non-negative integer no larger than the table.
cps_assert_mb_resolved() {
  local lines n count want="${CPS_MB_REST:-}" want_n="${CPS_MB_LINES:-1}"
  lines="$(printf '%s\n' "$CPS_OUT" | grep '^run-tests-baseline: merge-base resolved')"
  count="$(printf '%s\n' "$lines" | grep -c .)"
  if ! cps_mb_lines_ok "$want_n" "$count"; then
    fail "$1: want $want_n merge-base resolved line(s) (CPS_MB_LINES=$want_n, valid 0 or 1), got $count [${lines:-(none)}]"
    return 0
  fi
  if [ "$want_n" = 0 ]; then pass "$1: no merge-base resolved line (CPS_MB_LINES=0)"; return 0; fi
  n="$(printf '%s\n' "$lines" | sed -E -n 's/^run-tests-baseline: merge-base resolved rest=(0|[1-9][0-9]*)$/\1/p')"
  if [ -n "$n" ] && { [ -z "$want" ] || [ "$n" = "$want" ]; } && [ "$n" -le "${#CPS_F[@]}" ]; then
    pass "$1: one merge-base resolved line, rest=$n"
  else
    fail "$1: want one line 'run-tests-baseline: merge-base resolved rest=${want:-<N>}' (0 <= N <= ${#CPS_F[@]}), got [${lines:-(none)}]"
  fi
}

# cps_assert_same_classification <label> <sid-a> <sid-b> — the recorded classification entries are identical.
cps_assert_same_classification() {
  local a b
  a="$(run_with_timeout 30 node "$(np "$CLS_JS")" "$AGENTS_WIN" "$2" 2>&1)" || fail "$1: cannot read the classification of $2: $a"
  b="$(run_with_timeout 30 node "$(np "$CLS_JS")" "$AGENTS_WIN" "$3" 2>&1)" || fail "$1: cannot read the classification of $3: $b"
  if [ -n "$a" ] && [ "$a" != "[]" ] && [ "$a" = "$b" ]; then pass "$1: the classification entries are identical"
  else fail "$1: the classification entries differ" "[$a] vs [$b]"; fi
}

# cps_lc_missing_paths <LC_JS output> <path>... — prints each path no SAME / DIFF / UNEXPLAINED line names as its
# exact second column, one per line (a path the comparer never read must not pass as compared).
cps_lc_missing_paths() {
  local res="$1" p k c hit
  shift
  for p in "$@"; do
    hit=0
    while IFS=$'\t' read -r k c _; do
      case "$k" in SAME | DIFF | UNEXPLAINED) [ "$c" = "$p" ] && hit=1 ;; esac
    done <<<"$res"
    [ "$hit" = 1 ] || printf '%s\n' "$p"
  done
}

# cps_compare_layer <repo> <sid> [<n>:<rel>=<id>...] — opt-in (CPS_COMPARE_LAYER=<n>): the same fixture once under
# RUN_TESTS_BASELINE_DECIDE_LIVE=old=<n> (layer n alone on the old path) and once under the default switch, each with
# a fresh cache. Every BASELINE / stderr / classification difference needs a record id (findRecordForMismatch on the
# shadow log's COMPARED row), and only table rows with an 8th field may show a BASELINE difference: reverting one
# layer can move a subset of them, never a row whose old and new readings agree.
# Each <n>:<rel>=<id> whose <n> is the compared layer must appear as `DIFF <rel> <id>`, so an empty compare cannot pass.
cps_compare_layer() {
  local repo="$1" sid="$2" layer="${CPS_COMPARE_LAYER:-}" keep="$RUN_ALL_CACHE_DIR" def old log res i rel allowed="" got extra="" n_same n_un ids want mb missing rels=()
  shift 2
  if [ -z "$layer" ]; then skip "layer compare: opt-in, set CPS_COMPARE_LAYER=<n> to run it"; return 0; fi
  case "$layer" in [1-4]) ;; *) fail "layer compare: CPS_COMPARE_LAYER=$layer is not a layer 1-4"; return 0 ;; esac
  mkdir -p "$TMPROOT/lc-def" "$TMPROOT/lc-old" "$TMPROOT/lc"
  export RUN_ALL_CACHE_DIR="$(np "$TMPROOT/lc-old")" RUN_TESTS_BASELINE_DECIDE_LIVE="old=$layer"
  cps_run "$repo" "$sid-old"; old="$CPS_OUT"
  unset RUN_TESTS_BASELINE_DECIDE_LIVE
  export RUN_ALL_CACHE_DIR="$(np "$TMPROOT/lc-def")"
  cps_run "$repo" "$sid-def"; def="$CPS_OUT"
  export RUN_ALL_CACHE_DIR="$keep"
  log="$(printf '%s\n%s\n' "$old" "$def" | sed -n 's/^run-tests-baseline: decide shadow: .* log=//p' | head -n 1)"
  printf '%s\n' "$def" >"$TMPROOT/lc/def.out"
  printf '%s\n' "$old" >"$TMPROOT/lc/old.out"
  run_with_timeout 30 node "$(np "$CLS_JS")" "$AGENTS_WIN" "$sid-def" >"$TMPROOT/lc/cls-def.json" 2>&1 || : >"$TMPROOT/lc/cls-def.json"
  run_with_timeout 30 node "$(np "$CLS_JS")" "$AGENTS_WIN" "$sid-old" >"$TMPROOT/lc/cls-old.json" 2>&1 || : >"$TMPROOT/lc/cls-old.json"
  : >"$TMPROOT/lc/table.tsv"
  for i in "${!CPS_F[@]}"; do
    rel="tests/bin/${CPS_F[$i]}"
    printf '%s\t%s\n' "$rel" "${CPS_CH[$i]}" >>"$TMPROOT/lc/table.tsv"
    rels+=("$rel")
    [ "${CPS_NEW[$i]}" = "${CPS_LIVE[$i]}" ] || allowed="$allowed $rel "
  done
  res="$(run_with_timeout 30 node "$(np "$LC_JS")" "$AGENTS_WIN" "$(np "$TMPROOT/lc/def.out")" "$(np "$TMPROOT/lc/old.out")" \
    "$(np "${log:-$TMPROOT/lc/none}")" "$(np "$TMPROOT/lc/table.tsv")" \
    "$(np "$TMPROOT/lc/cls-def.json")" "$(np "$TMPROOT/lc/cls-old.json")" 2>&1)" || { fail "layer $layer: the comparer failed: $res"; return 0; }
  got="$(printf '%s\n' "$res" | awk -F'\t' '$1 == "DIFF" && $2 !~ /:/ {print $2}' | sort)"
  for rel in $got; do [[ "$allowed" == *" $rel "* ]] || extra="$extra $rel"; done
  n_same="$(printf '%s\n' "$res" | grep -c '^SAME')" n_un="$(printf '%s\n' "$res" | grep -c '^UNEXPLAINED')"
  ids="$(printf '%s\n' "$res" | awk -F'\t' '$1 == "DIFF" {c[$3]++} END {for (k in c) printf " %s=%d", k, c[k]}')"
  echo "INFO: layer $layer: match $n_same / diff$ids / unexplained $n_un"
  if [ "$n_un" = 0 ]; then pass "layer $layer: every old=$layer-vs-default difference has a record id"
  else fail "layer $layer: unexplained differences" "$(printf '%s\n' "$res" | grep '^UNEXPLAINED' | tr '\n' '|')"; fi
  missing="$(cps_lc_missing_paths "$res" "${rels[@]}")"
  if [ -z "$missing" ]; then pass "layer $layer: every table path (${#rels[@]}) was compared"
  else fail "layer $layer: table paths with no SAME / DIFF / UNEXPLAINED line: ${missing//$'\n'/, }"; fi
  if [ -z "$extra" ]; then pass "layer $layer: BASELINE differences stay within the 8th-field rows"
  else fail "layer $layer: BASELINE differences outside the 8th-field rows:$extra"; fi
  for want in "${@}"; do
    [ "${want%%:*}" = "$layer" ] || continue
    want="${want#*:}"
    if printf '%s\n' "$res" | grep -qxF "DIFF"$'\t'"${want%%=*}"$'\t'"${want#*=}"; then pass "layer $layer: expected DIFF ${want%%=*} ${want#*=}"
    else fail "layer $layer: expected DIFF ${want%%=*} ${want#*=} is missing" "$(printf '%s\n' "$res" | tr '\n' '|')"; fi
  done
  mb="$(printf '%s\n' "$res" | awk -F'\t' '$1 == "STDERR" && $2 == "merge-base-resolved" {print $3}')"
  if cps_mb_lines_ok "${CPS_MB_LINES:-1}" "$mb"; then pass "layer $layer: ${CPS_MB_LINES:-1} identical merge-base resolved line(s) per run"
  else fail "layer $layer: the merge-base resolved lines are not ${CPS_MB_LINES:-1} identical line(s) per run (CPS_MB_LINES, valid 0 or 1)" "$(printf '%s\n' "$res" | grep merge-base)"; fi
}

# cps_lc_selftest — table-driven check of LC_JS's branches on fixed inputs (no CLI run), then of cps_mb_lines_ok.
# Row: name|default out|old out|cls default|cls old|expected lines (;; between)|shadow log|table (\t, \n by printf %b).
# An expected line matches one whole output line (a trailing * makes it a prefix); a leading ! means no line matches it.
cps_lc_line_ok() {
  local line pat hit=0
  pat="$(printf '%b' "${2#!}")"
  while IFS= read -r line; do
    if [ "${pat: -1}" = "*" ]; then [[ "$line" == "${pat%\*}"* ]] && hit=1; else [ "$line" = "$pat" ] && hit=1; fi
  done <<<"$1"
  if [ "${2:0:1}" = "!" ]; then [ "$hit" = 0 ]; else [ "$hit" = 1 ]; fi
}

cps_lc_selftest() {
  local name d o cd co want lg tb dir="$TMPROOT/lc-self" res rest w bad log one='[{"path":"z"}]'
  mkdir -p "$dir"
  while IFS='|' read -r name d o cd co want lg tb; do
    [ -n "$name" ] || continue
    printf '%b\n' "$d" >"$dir/d.out"; printf '%b\n' "$o" >"$dir/o.out"
    [ -n "$cd" ] || cd="$one"; [ -n "$co" ] || co="$one"
    printf '%s\n' "$cd" >"$dir/cd.json"; printf '%s\n' "$co" >"$dir/co.json"
    log="$dir/none"; [ -z "$lg" ] || { log="$dir/$name.log"; printf '%b\n' "$lg" >"$log"; }
    if [ -n "$tb" ]; then printf '%b\n' "$tb" >"$dir/table.tsv"; else : >"$dir/table.tsv"; fi
    res="$(run_with_timeout 30 node "$(np "$LC_JS")" "$AGENTS_WIN" "$(np "$dir/d.out")" "$(np "$dir/o.out")" "$(np "$log")" \
      "$(np "$dir/table.tsv")" "$(np "$dir/cd.json")" "$(np "$dir/co.json")" 2>&1)" || { fail "lc self-test $name: comparer failed: $res"; continue; }
    rest="$want;;" bad=""
    while [ -n "$rest" ]; do w="${rest%%;;*}"; rest="${rest#*;;}"; cps_lc_line_ok "$res" "$w" || bad="$bad [$w]"; done
    if [ -n "$want" ] && [ -z "$bad" ]; then pass "lc self-test $name"
    else fail "lc self-test $name: want${bad:- (no expected line)} in" "$(printf '%s' "$res" | tr '\n' '|')"; fi
  done <<'ROWS'
rr-gap-0|run-tests-baseline: branch re-run: tests/bin/a.sh 100s|run-tests-baseline: branch re-run: tests/bin/a.sh 100s|||STDERR\tbranch-re-run\ttests/bin/a.sh
rr-gap-20|run-tests-baseline: branch re-run: tests/bin/a.sh 80s|run-tests-baseline: branch re-run: tests/bin/a.sh 100s|||DIFF\tbranch-re-run:tests/bin/a.sh\treserve:RTB_LIVE_RESERVE
rr-gap-21|run-tests-baseline: branch re-run: tests/bin/a.sh 79s|run-tests-baseline: branch re-run: tests/bin/a.sh 100s|||UNEXPLAINED\tbranch-re-run\ttests/bin/a.sh applied 79s (default) vs 100s (old)
rr-gap-negative|run-tests-baseline: branch re-run: tests/bin/a.sh 101s|run-tests-baseline: branch re-run: tests/bin/a.sh 100s|||UNEXPLAINED\tbranch-re-run\ttests/bin/a.sh applied 101s (default) vs 100s (old)
rr-one-side|run-tests-baseline: branch re-run: tests/bin/a.sh 100s||||UNEXPLAINED\tbranch-re-run\ttests/bin/a.sh only in default
bl-same|BASELINE: preexisting tests/bin/a.sh x|BASELINE: preexisting tests/bin/a.sh x|||SAME\ttests/bin/a.sh
bl-one-side|BASELINE: preexisting tests/bin/a.sh x||||UNEXPLAINED\ttests/bin/a.sh\tBASELINE line only in default
bl-tab-path-both|BASELINE: preexisting tests/bin/a\tb.sh x|BASELINE: preexisting tests/bin/a\tb.sh x|||UNEXPLAINED\tbaseline-unparsed\tdefault: "BASELINE: preexisting tests/bin/a\\tb.sh x";;UNEXPLAINED\tbaseline-unparsed\told: *;;!SAME*
bl-summary-not-unparsed|BASELINE_SUMMARY: preexisting=1 broken=0|BASELINE_SUMMARY: preexisting=1 broken=0|||STDERR\tmerge-base-resolved\t0;;!UNEXPLAINED\tbaseline-unparsed*
bl-no-compared-row|BASELINE: preexisting tests/bin/a.sh x|BASELINE: undetermined tests/bin/a.sh y|||UNEXPLAINED\ttests/bin/a.sh\tno COMPARED row with both side results in the shadow log
cmp-one-side-result|BASELINE: preexisting tests/bin/a.sh fails-at-base-exit-1|BASELINE: undetermined tests/bin/a.sh root-decoy-hit-at-base|||UNEXPLAINED\ttests/bin/a.sh\tno COMPARED row with both side results in the shadow log|COMPARED\ttests/bin/a.sh\tundetermined\troot-decoy-hit-at-base\tpreexisting\tfails-at-base-exit-1\tunrecorded\t{"verdict":"FAIL","termination":"completed","exitCode":1,"hitKind":"none"}\t-\t-|tests/bin/a.sh\tn
cmp-not-decide|BASELINE: preexisting tests/bin/a.sh fails-at-base-exit-1|BASELINE: undetermined tests/bin/a.sh root-decoy-hit-at-base|||UNEXPLAINED\ttests/bin/a.sh\tdefault preexisting fails-at-base-exit-1 is not decide's undetermined root-decoy-hit-at-base|COMPARED\ttests/bin/a.sh\tundetermined\troot-decoy-hit-at-base\tundetermined\troot-decoy-hit-at-base\tmatch\t{"verdict":"FAIL","termination":"completed","exitCode":1,"hitKind":"none"}\t{"verdict":"FAIL","termination":"completed","exitCode":1,"hitKind":"command-guard-hit-only"}\tr|tests/bin/a.sh\tn
cmp-no-record|BASELINE: preexisting tests/bin/a.sh fails-at-base-exit-1|BASELINE: undetermined tests/bin/a.sh nothing-recorded|||UNEXPLAINED\ttests/bin/a.sh\told undetermined nothing-recorded -> default preexisting fails-at-base-exit-1: no record|COMPARED\ttests/bin/a.sh\tundetermined\tnothing-recorded\tpreexisting\tfails-at-base-exit-1\tunrecorded\t{"verdict":"FAIL","termination":"completed","exitCode":1,"hitKind":"none"}\t{"verdict":"FAIL","termination":"completed","exitCode":1,"hitKind":"none"}\tr|tests/bin/a.sh\tn
tfc-unchanged-record-6|BASELINE: undetermined tests/bin/a.sh ambiguous-exit-77|BASELINE: preexisting tests/bin/a.sh fails-at-base-exit-1|||DIFF\ttests/bin/a.sh\tdiscrepancy-6|COMPARED\ttests/bin/a.sh\tpreexisting\tfails-at-base-exit-1\tundetermined\tambiguous-exit-77\tunrecorded\t{"verdict":"?","termination":"?","exitCode":77,"hitKind":"none"}\t{"verdict":"FAIL","termination":"completed","exitCode":1,"hitKind":"none"}\tr|tests/bin/a.sh\tn
tfc-changed-no-record|BASELINE: undetermined tests/bin/a.sh ambiguous-exit-77|BASELINE: preexisting tests/bin/a.sh fails-at-base-exit-1|||UNEXPLAINED\ttests/bin/a.sh\told preexisting fails-at-base-exit-1 -> default undetermined ambiguous-exit-77: no record|COMPARED\ttests/bin/a.sh\tpreexisting\tfails-at-base-exit-1\tundetermined\tambiguous-exit-77\tunrecorded\t{"verdict":"?","termination":"?","exitCode":77,"hitKind":"none"}\t{"verdict":"FAIL","termination":"completed","exitCode":1,"hitKind":"none"}\tr|tests/bin/a.sh\ty
cmp-record-3-cls-id-mb-absent|BASELINE: preexisting tests/bin/a.sh fails-at-base-exit-1|BASELINE: undetermined tests/bin/a.sh root-decoy-hit-at-base|[{"path":"tests/bin/a.sh","x":1}]|[{"path":"tests/bin/a.sh","x":2}]|DIFF\ttests/bin/a.sh\tdiscrepancy-3;;DIFF\tclassification:tests/bin/a.sh\tdiscrepancy-3;;STDERR\tmerge-base-resolved\t0|COMPARED\ttests/bin/a.sh\tundetermined\troot-decoy-hit-at-base\tpreexisting\tfails-at-base-exit-1\trecorded:discrepancy-3\t{"verdict":"FAIL","termination":"completed","exitCode":1,"hitKind":"none"}\t{"verdict":"FAIL","termination":"completed","exitCode":1,"hitKind":"command-guard-hit-only"}\tr|tests/bin/a.sh\tn
mb-differs|run-tests-baseline: merge-base resolved rest=1|run-tests-baseline: merge-base resolved rest=2|||UNEXPLAINED\tmerge-base-resolved\trun-tests-baseline: merge-base resolved rest=1 vs run-tests-baseline: merge-base resolved rest=2
mb-same|run-tests-baseline: merge-base resolved rest=1|run-tests-baseline: merge-base resolved rest=1|||STDERR\tmerge-base-resolved\t1;;!STDERR\tmerge-base-resolved
cls-no-id|||[{"path":"p","x":1}]|[{"path":"p","x":2}]|UNEXPLAINED\tclassification\tp: entry differs without a BASELINE record id
cls-volatile-only|||[{"path":"p","recorded_at":1}]|[{"path":"p","recorded_at":2}]|!UNEXPLAINED\tclassification*
cls-empty|||[]|[]|UNEXPLAINED\tclassification\tunreadable or empty entries (default 0, old 0)
cls-unreadable|||not json|[{"path":"p"}]|UNEXPLAINED\tclassification\tunreadable or empty entries (default ?, old 1)
ROWS
  local mw mg mo got
  while IFS='|' read -r name mw mg mo; do
    [ -n "$name" ] || continue
    if cps_mb_lines_ok "$mw" "$mg"; then got=ok; else got=not-ok; fi
    if [ "$got" = "$mo" ]; then pass "mb lines self-test $name"; else fail "mb lines self-test $name: want $mo, got $got"; fi
  done <<'ROWS'
want1-one|1|1|ok
want1-zero|1|0|not-ok
want0-zero|0|0|ok
want0-one|0|1|not-ok
want-invalid-2|2|2|not-ok
want-invalid-word|x|x|not-ok
want-empty||0|not-ok
ROWS
  # Row: name|LC_JS output (\t, \n by printf %b)|table paths (,)|want missing paths (,).
  local mr mp mm paths
  while IFS='|' read -r name mr mp mm; do
    [ -n "$name" ] || continue
    IFS=',' read -r -a paths <<<"$mp"
    got="$(cps_lc_missing_paths "$(printf '%b' "$mr")" "${paths[@]}")"
    got="${got//$'\n'/,}"
    if [ "$got" = "$mm" ]; then pass "missing paths self-test $name"; else fail "missing paths self-test $name: want [$mm], got [$got]"; fi
  done <<'ROWS'
all-present|SAME\ta.sh\nDIFF\tb.sh\tdiscrepancy-3\nUNEXPLAINED\tc.sh\tno record|a.sh,b.sh,c.sh|
one-missing|SAME\ta.sh\nSAME\tc.sh|a.sh,b.sh,c.sh|b.sh
reported-longer|SAME\ta.sh.x|a.sh|a.sh
reported-truncated|SAME\ttests/bin/a|tests/bin/a b.sh|tests/bin/a b.sh
stderr-or-cls-only|STDERR\ta.sh\t1\nDIFF\tclassification:a.sh\tdiscrepancy-3|a.sh|a.sh
unparsed-only|UNEXPLAINED\tbaseline-unparsed\tdefault: "BASELINE: p a\\tb.sh x"|a\tb.sh|a\tb.sh
ROWS
}
