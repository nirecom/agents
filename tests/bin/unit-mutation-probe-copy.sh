#!/usr/bin/env bash
# tests/bin/unit-mutation-probe-copy.sh
# Tests: bin/mutation-probe.sh, bin/lib/mutation-probe-copy.sh
# Tags: TL2, bin, mutation-probe, scope:common
# The probe mutates a copy in its own temp root, never the checkout (#2488).
# TL3 gap (what this test does NOT catch):
# - cleanup of the temp root on INT / TERM (only a normal EXIT is exercised);
# - copy time and disk use on a real-size checkout (fixtures hold a few files).
# Closest-to-action mitigation: none in bin/check-verification-gate.sh; the scheduled audit runs it.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

if ! command -v node >/dev/null 2>&1; then
  echo "SKIP: node not available"
  exit 77
fi

TMPBASE="$(make_tmp)"
trap 'rm -rf "$TMPBASE"' EXIT
harness_isolate "$TMPBASE/iso"
export RUN_ALL_DURATIONS_LIB=/nonexistent RUN_ALL_PROGRESS=off

# shellcheck source=test-language-registry/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/test-language-registry/_lib.sh"

# The test-cmd records where it ran and what it saw, then kills a mutant only when the
# copy it was handed carries the mutation. Single-quoted: it expands inside the probe's bash -c.
# shellcheck disable=SC2016
TC_RECORD='printf "pwd=%s\nroot=%s\ntarget=%s\norig=%s\n" "$(pwd)" "${MUTATION_PROBE_ROOT:-}" "${MUTATION_PROBE_TARGET:-}" "$(cksum < "$MPC_ORIG")" >> "$MPC_MARK"; ! grep -q MUTATED "${MUTATION_PROBE_TARGET:-/nonexistent}"'

# mpc <probe> <tmpdir> <orig> <mark> <args...> — sets MP_RC / MP_OUT / MP_ERR.
mpc() {
  local probe="$1" ptmp="$2" orig="$3" mark="$4"
  shift 4
  MP_RC=0
  run_with_timeout 180 env TMPDIR="$ptmp" MPC_ORIG="$orig" MPC_MARK="$mark" \
    bash "$probe" "$@" >"$TMPBASE/mp.out" 2>"$TMPBASE/mp.err" || MP_RC=$?
  MP_OUT="$(cat "$TMPBASE/mp.out")"
  MP_ERR="$(cat "$TMPBASE/mp.err")"
}

# vals <key> <mark> — every value recorded under <key>, one per line.
vals() { sed -n "s/^$1=//p" "$2" 2>/dev/null; }

# no_backup <label> <dir> — no *.probe-backup anywhere under <dir>.
no_backup() {
  assert_eq "$1 probe-backup files=$(find "$2" -name '*.probe-backup' | wc -l | tr -d ' ')" "$1 probe-backup files=0"
}

# root_gone <label> <root> <ptmp> — the recorded temp root sat under <ptmp> and is gone.
root_gone() {
  local label="$1" root="$2" ptmp="$3"
  if [ -z "$root" ]; then
    fail "$label: temp root recorded" "the test-cmd saw no MUTATION_PROBE_ROOT"
  else
    case "$(np "$root")" in
      "$(np "$ptmp")"/mutation-probe.*) pass "$label: temp root under TMPDIR ($root)" ;;
      *) fail "$label: temp root under TMPDIR" "root='$root' ptmp='$(np "$ptmp")'" ;;
    esac
  fi
  if [ -n "$root" ] && [ -e "$root" ]; then
    fail "$label: temp root removed after the run" "still there: $root"
  else
    pass "$label: temp root removed after the run"
  fi
  assert_eq "$label TMPDIR left entries=$(find "$ptmp" -mindepth 1 | wc -l | tr -d ' ')" "$label TMPDIR left entries=0"
}

# runs_off <mark> <relpath> — counts recorded runs whose pwd is not the root
# (RUNS_BAD_PWD) or whose target is not <root>/<relpath> (RUNS_BAD_TARGET).
runs_off() {
  local mark="$1" n i r bad_pwd=0 bad_target=0
  n="$(grep -c '^pwd=' "$mark" 2>/dev/null)"
  for i in $(seq 1 "${n:-0}"); do
    r="$(vals root "$mark" | sed -n "${i}p")"
    [ -n "$r" ] && [ "$(np "$(vals pwd "$mark" | sed -n "${i}p")")" = "$(np "$r")" ] || bad_pwd=$((bad_pwd + 1))
    [ -n "$r" ] && [ "$(vals target "$mark" | sed -n "${i}p")" = "$r/$2" ] || bad_target=$((bad_target + 1))
  done
  RUNS_BAD_PWD="$bad_pwd"
  RUNS_BAD_TARGET="$bad_target"
}

FX_TC="$TMPBASE/fx tc"
fx_checkout "$FX_TC"
printf '%s\n' 'const ALPHA = /alpha/;' 'const BETA = /beta/;' 'module.exports = { ALPHA, BETA };' >"$FX_TC/hooks/lib/x.js"
TC_ORIG="$FX_TC/hooks/lib/x.js"
TC_BEFORE="$(cksum <"$TC_ORIG")"

case_begin "test-cmd-runs-in-temp-root-copy" "bin/mutation-probe.sh"
PTMP="$TMPBASE/p tmp 1"
mkdir -p "$PTMP"
MARK="$TMPBASE/mark1"
mpc "$FX_TC/bin/mutation-probe.sh" "$PTMP" "$TC_ORIG" "$MARK" --test-cmd "$TC_RECORD" "$TC_ORIG"
has_line "ALPHA is KILLED on the copy" "$MP_OUT" "KILLED: ALPHA (line 1)"
has_line "BETA is KILLED on the copy" "$MP_OUT" "KILLED: BETA (line 2)"
assert_eq "copy full score rc=$MP_RC" "copy full score rc=0"
assert_eq "test-cmd runs=$(grep -c '^pwd=' "$MARK" 2>/dev/null)" "test-cmd runs=2"
ROOT1="$(vals root "$MARK" | head -n 1)"
runs_off "$MARK" "hooks/lib/x.js"
assert_eq "runs whose pwd is not MUTATION_PROBE_ROOT=$RUNS_BAD_PWD" "runs whose pwd is not MUTATION_PROBE_ROOT=0"
assert_eq "runs whose target is not <root>/hooks/lib/x.js=$RUNS_BAD_TARGET" "runs whose target is not <root>/hooks/lib/x.js=0"
assert_eq "original changed during a run=$(vals orig "$MARK" | grep -cvxF -- "$TC_BEFORE")" "original changed during a run=0"
assert_eq "original after the run: $(cksum <"$TC_ORIG")" "original after the run: $TC_BEFORE"
no_backup "test-cmd" "$FX_TC"
root_gone "test-cmd" "$ROOT1" "$PTMP"
case_end

case_begin "test-cmd-target-outside-checkout" "bin/mutation-probe.sh"
OUT_DIR="$TMPBASE/out dir"
mkdir -p "$OUT_DIR"
printf '%s\n' 'const GAMMA = /gamma/;' 'module.exports = { GAMMA };' >"$OUT_DIR/y z.js"
OUT_BEFORE="$(cksum <"$OUT_DIR/y z.js")"
PTMP="$TMPBASE/p tmp 2"
mkdir -p "$PTMP"
MARK="$TMPBASE/mark2"
mpc "$FX_TC/bin/mutation-probe.sh" "$PTMP" "$OUT_DIR/y z.js" "$MARK" --test-cmd "$TC_RECORD" "$OUT_DIR/y z.js"
has_line "GAMMA is KILLED on the copy" "$MP_OUT" "KILLED: GAMMA (line 1)"
assert_eq "outside full score rc=$MP_RC" "outside full score rc=0"
assert_eq "outside test-cmd runs=$(grep -c '^pwd=' "$MARK" 2>/dev/null)" "outside test-cmd runs=1"
runs_off "$MARK" "y z.js"
assert_eq "outside runs not at <root>/<basename>=$RUNS_BAD_TARGET" "outside runs not at <root>/<basename>=0"
assert_eq "outside original after the run: $(cksum <"$OUT_DIR/y z.js")" "outside original after the run: $OUT_BEFORE"
no_backup "outside" "$OUT_DIR"
root_gone "outside" "$(vals root "$MARK" | head -n 1)" "$PTMP"
case_end

case_begin "test-cmd-failing-still-cleans-up" "bin/mutation-probe.sh"
PTMP="$TMPBASE/p tmp 3"
mkdir -p "$PTMP"
MARK="$TMPBASE/mark3"
# shellcheck disable=SC2016
mpc "$FX_TC/bin/mutation-probe.sh" "$PTMP" "$TC_ORIG" "$MARK" \
  --test-cmd 'printf "root=%s\n" "${MUTATION_PROBE_ROOT:-}" >> "$MPC_MARK"; exit 3' "$TC_ORIG"
assert_eq "always-failing test KILLED lines=$(printf '%s\n' "$MP_OUT" | grep -c '^KILLED: [A-Za-z_]')" "always-failing test KILLED lines=2"
assert_eq "always-failing original: $(cksum <"$TC_ORIG")" "always-failing original: $TC_BEFORE"
root_gone "always-failing" "$(vals root "$MARK" | head -n 1)" "$PTMP"
case_end

case_begin "copy-lib-missing-exits-2" "bin/mutation-probe.sh"
FX_NL="$TMPBASE/fx nolib"
fx_checkout "$FX_NL"
rm -f "$FX_NL/bin/lib/mutation-probe-copy.sh"
cp "$TC_ORIG" "$FX_NL/hooks/lib/x.js"
PTMP="$TMPBASE/p tmp 4"
mkdir -p "$PTMP"
mpc "$FX_NL/bin/mutation-probe.sh" "$PTMP" "$FX_NL/hooks/lib/x.js" "$TMPBASE/mark4" --test-cmd 'exit 1' "$FX_NL/hooks/lib/x.js"
assert_eq "no copy lib rc=$MP_RC" "no copy lib rc=2"
assert_eq "no copy lib KILLED lines=$(printf '%s\n' "$MP_OUT" | grep -c '^KILLED: [A-Za-z_]')" "no copy lib KILLED lines=0"
assert_eq "no copy lib original: $(cksum <"$FX_NL/hooks/lib/x.js")" "no copy lib original: $TC_BEFORE"
no_backup "no copy lib" "$FX_NL"
case_end

# Auto-detect: the discovered test runs from the same relative path under the temp root.
FX_AD="$TMPBASE/fx ad"
fx_checkout "$FX_AD"
mkdir -p "$FX_AD/tests/hooks" "$FX_AD/big" "$FX_AD/.worktree-backup"
printf 'big/\n' >"$FX_AD/.gitignore"
printf 'x\n' >"$FX_AD/big/x"
printf 'y\n' >"$FX_AD/.worktree-backup/y"
printf '%s\n' 'const CHI = /chi/;' 'module.exports = { CHI };' >"$FX_AD/hooks/lib/mpc.js"
AD_MARK="$TMPBASE/mark-ad"
printf '%s\n' '#!/usr/bin/env bash' '# Tests: hooks/lib/mpc.js' 'root="$(cd "$(dirname "$0")/../.." && pwd)"' \
  "printf 'root=%s\n' \"\$root\" >>\"$AD_MARK\"" \
  "[ -e \"\$root/.git\" ] && echo git=yes >>\"$AD_MARK\" || echo git=no >>\"$AD_MARK\"" \
  "[ -e \"\$root/big/x\" ] && echo big=yes >>\"$AD_MARK\" || echo big=no >>\"$AD_MARK\"" \
  "[ -e \"\$root/.worktree-backup\" ] && echo wb=yes >>\"$AD_MARK\" || echo wb=no >>\"$AD_MARK\"" \
  "grep -q '^const CHI = /chi/;' \"\$root/hooks/lib/mpc.js\" || exit 1" >"$FX_AD/tests/hooks/mpc-test.sh"
AD_BEFORE="$(cksum <"$FX_AD/hooks/lib/mpc.js")"
FX_AD_REAL="$(cd "$FX_AD" && pwd)"

case_begin "auto-detect-runs-test-in-temp-root" "bin/mutation-probe.sh"
PTMP="$TMPBASE/p tmp 5"
mkdir -p "$PTMP"
mpc "$FX_AD/bin/mutation-probe.sh" "$PTMP" "$FX_AD/hooks/lib/mpc.js" "$AD_MARK" "$FX_AD/hooks/lib/mpc.js"
has_line "CHI is KILLED" "$MP_OUT" "KILLED: CHI (line 1)"
assert_eq "auto-detect full score rc=$MP_RC" "auto-detect full score rc=0"
AD_ROOT="$(vals root "$AD_MARK" | head -n 1)"
if [ -n "$AD_ROOT" ] && [ "$(np "$AD_ROOT")" != "$(np "$FX_AD_REAL")" ]; then
  pass "auto-detect test ran outside the checkout ($AD_ROOT)"
else
  fail "auto-detect test ran outside the checkout" "root='$AD_ROOT' checkout='$FX_AD_REAL'"
fi
assert_eq "copy has .git=$(vals git "$AD_MARK" | head -n 1)" "copy has .git=no"
assert_eq "copy has gitignored big/=$(vals big "$AD_MARK" | head -n 1)" "copy has gitignored big/=yes"
assert_eq "copy has .worktree-backup=$(vals wb "$AD_MARK" | head -n 1)" "copy has .worktree-backup=no"
assert_eq "auto-detect original: $(cksum <"$FX_AD/hooks/lib/mpc.js")" "auto-detect original: $AD_BEFORE"
no_backup "auto-detect" "$FX_AD"
root_gone "auto-detect" "$AD_ROOT" "$PTMP"
case_end

case_begin "auto-detect-target-outside-checkout-exits-2" "bin/mutation-probe.sh"
mkdir -p "$TMPBASE/outside-ad"
printf '%s\n' 'const OMEGA = /omega/;' 'module.exports = { OMEGA };' >"$TMPBASE/outside-ad/mpo.js"
printf '%s\n' '#!/usr/bin/env bash' '# Tests: mpo.js' 'exit 1' >"$FX_AD/tests/hooks/mpo-test.sh"
MPO_BEFORE="$(cksum <"$TMPBASE/outside-ad/mpo.js")"
PTMP="$TMPBASE/p tmp 6"
mkdir -p "$PTMP"
mpc "$FX_AD/bin/mutation-probe.sh" "$PTMP" "$TMPBASE/outside-ad/mpo.js" "$TMPBASE/mark6" "$TMPBASE/outside-ad/mpo.js"
assert_eq "auto-detect outside rc=$MP_RC" "auto-detect outside rc=2"
has_line "auto-detect outside names --test-cmd" "$MP_ERR" "ERROR: auto-detect needs a target inside the checkout; use --test-cmd"
assert_eq "auto-detect outside KILLED lines=$(printf '%s\n' "$MP_OUT" | grep -c '^KILLED: [A-Za-z_]')" "auto-detect outside KILLED lines=0"
assert_eq "auto-detect outside original: $(cksum <"$TMPBASE/outside-ad/mpo.js")" "auto-detect outside original: $MPO_BEFORE"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
