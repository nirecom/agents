# Group: `git add` fails after the cut — the original is restored, or the saved copy is kept
# Tests: bin/lib/test-retire-predicate.sh, bin/lib/test-retire-predicate/orphan-removal.sh
# Tags: TL2, bin, case-markers, audit-tests, scope:issue-specific
# Sourced by tests/bin/feature-2502-retire-per-case.sh (BASE, SH_REL, fresh, retire, survivors_kept).
# TL3 gap (what this group does NOT catch):
# - a real `git add` refusal (a PATH stub exits 128 in its place)
# - file mode defects on MSYS, where chmod is mostly a no-op (Linux / macOS only)

# gaf_stub <cmd> [side-effect] — writes $GAF_DIR/<cmd> from the stdin body, with REAL (resolved
# before the stub exists), LOG and SIDE preset.
gaf_stub() {
  local real
  real="$(command -v "$1")"
  { printf '#!/usr/bin/env bash\nREAL=%q\nLOG=%q\nSIDE=%q\n' "$real" "$GAF_DIR/$1.log" "${2:-:}"; cat; } >"$GAF_DIR/$1"
  chmod +x "$GAF_DIR/$1"
}

# gaf_stubs <name> [side-effect] — sets GAF_DIR and GAF_PATH (stub dir first) and builds a git
# stub: every `add` exits 128 and is logged; <side-effect> runs on the first one only.
gaf_stubs() {
  GAF_DIR="$TMPBASE/stub-$1"
  rm -rf "$GAF_DIR"
  mkdir -p "$GAF_DIR"
  gaf_stub git "${2:-}" <<'STUB'
if [ "${1:-}" = add ] || { [ "${1:-}" = -C ] && [ "${3:-}" = add ]; }; then
  [ -e "$LOG" ] || eval "$SIDE"
  printf 'refused: %s\n' "$*" >>"$LOG"
  exit 128
fi
exec "$REAL" "$@"
STUB
  GAF_PATH="$GAF_DIR"
  if command -v cygpath >/dev/null 2>&1; then GAF_PATH="$(cygpath -u "$GAF_DIR")"; fi
  GAF_PATH="$GAF_PATH:$PATH"
}

gaf_lines() { if [ -f "$1" ]; then echo $(($(wc -l <"$1"))); else echo 0; fi; }
gaf_tmpdirs() { echo $(($(compgen -G "$1/tests/bin/.trp-orphan.*" | wc -l))); }
gaf_mode() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1" 2>/dev/null; }

# gaf_warns <label> <message> — stderr of the last retire holds that exact WARNING line.
gaf_warns() {
  if grep -qxF -- "WARNING: trp_remove_orphan_cases: $2 — $SH_REL" "$TMPBASE/retire.err"; then pass "$1: stderr says $2"; else fail "$1: stderr says $2" "$(head -c 600 "$TMPBASE/retire.err")"; fi
}

# gaf_run <label> <checkout> — retire with the stubs, then what every `git add` failure shares:
# rc 1, no name printed, both add paths refused, the index untouched.
gaf_run() {
  local label="$1" co="$2" idx out
  idx="$(git -C "$co" ls-files -s -- "$SH_REL")"
  out="$(umask 022 && retire "$co" "$SH_REL" "$GAF_PATH")"
  has_line "$label: removal rc 1" "$out" "RC=1"
  assert_eq "$label gone names printed: $(printf '%s\n' "$out" | grep -cx 'gone')" "$label gone names printed: 0"
  gaf_warns "$label" "git add failed"
  assert_eq "$label refused add calls: $(gaf_lines "$GAF_DIR/git.log")" "$label refused add calls: 2"
  assert_eq "$label index entry: $(git -C "$co" ls-files -s -- "$SH_REL")" "$label index entry: ${idx:-missing}"
  assert_eq "$label staged: [$(git -C "$co" diff --cached --name-only)]" "$label staged: []"
}

# gaf_copy_kept <label> <checkout> — one temp dir stays, its .orig holds the original bytes, and
# stderr names that copy and asks for its removal before committing.
gaf_copy_kept() {
  local label="$1" n orig
  n="$(gaf_tmpdirs "$2")"
  orig="$(compgen -G "$2/tests/bin/.trp-orphan.*")/.orig"
  assert_eq "$label temp dirs: $n" "$label temp dirs: 1"
  if [ "$n" = 1 ] && cmp -s "$BASE/$SH_REL" "$orig"; then pass "$label: the saved copy is the original"; else fail "$label: the saved copy is the original" "temp dirs: $n, copy: $orig"; fi
  if [ "$n" = 1 ] && grep -qF -- "$orig" "$TMPBASE/retire.err"; then pass "$label: stderr names the saved copy"; else fail "$label: stderr names the saved copy" "temp dirs: $n, copy: $orig"; fi
  if grep -qF 'before committing' "$TMPBASE/retire.err"; then pass "$label: stderr says before committing"; else fail "$label: stderr says before committing" "$(head -c 600 "$TMPBASE/retire.err")"; fi
}

case_begin "git-add-failure-restores-original" "bin/lib/test-retire-predicate/orphan-removal.sh"
CO="$(fresh gaf-restore)"
# 0760: a restore without `chmod <mode>` ends 0740, one with an extra `chmod +x` ends 0771.
chmod 0760 "$CO/$SH_REL"
GAF_MODE="$(gaf_mode "$CO/$SH_REL")"
gaf_stubs restore
gaf_run restore "$CO"
if cmp -s "$BASE/$SH_REL" "$CO/$SH_REL"; then pass "restore: the target is byte-equal to the original"; else fail "restore: the target is byte-equal to the original" "$(diff "$BASE/$SH_REL" "$CO/$SH_REL" | head -c 300)"; fi
assert_eq "restore mode: $(gaf_mode "$CO/$SH_REL")" "restore mode: ${GAF_MODE:-unreadable}"
assert_eq "restore temp dirs: $(gaf_tmpdirs "$CO")" "restore temp dirs: 0"
gaf_warns restore "restored the original"
case_end

case_begin "git-add-failure-keeps-later-edit" "bin/lib/test-retire-predicate/orphan-removal.sh"
CO="$(fresh gaf-later)"
gaf_stubs later "$(printf "echo '# later edit' >>%q" "$CO/$SH_REL")"
gaf_run later "$CO"
{ cat "$BASE/$SH_REL"; echo '# later edit'; } >"$TMPBASE/later-edit.sh"
survivors_kept "later (cut file plus the later line)" "$TMPBASE/later-edit.sh" "$CO/$SH_REL"
gaf_warns later "restore skipped (target changed after the cut)"
gaf_copy_kept later "$CO"
case_end

case_begin "git-add-failure-missing-target-not-recreated" "bin/lib/test-retire-predicate/orphan-removal.sh"
CO="$(fresh gaf-missing)"
gaf_stubs missing "$(printf 'rm -f -- %q' "$CO/$SH_REL")"
gaf_run missing "$CO"
if [ ! -e "$CO/$SH_REL" ]; then pass "missing: the target stays absent"; else fail "missing: the target stays absent" "$CO/$SH_REL exists"; fi
gaf_warns missing "restore skipped (target missing)"
gaf_copy_kept missing "$CO"
case_end

case_begin "git-add-failure-restore-mv-failure-keeps-copy" "bin/lib/test-retire-predicate/orphan-removal.sh"
CO="$(fresh gaf-mvfail)"
gaf_stubs mvfail
# This mv refuses (and logs) only a call naming a saved copy, so the cut's own mv still works.
gaf_stub mv <<'STUB'
for a in "$@"; do
  case "$a" in */.orig) printf 'refused: %s\n' "$*" >>"$LOG"; exit 1 ;; esac
done
exec "$REAL" "$@"
STUB
gaf_run mvfail "$CO"
survivors_kept "mvfail (rewritten target)" "$BASE/$SH_REL" "$CO/$SH_REL"
assert_eq "mvfail refused mv calls: $(gaf_lines "$GAF_DIR/mv.log")" "mvfail refused mv calls: 1"
gaf_warns mvfail "restore failed (mv failed)"
gaf_copy_kept mvfail "$CO"
case_end
