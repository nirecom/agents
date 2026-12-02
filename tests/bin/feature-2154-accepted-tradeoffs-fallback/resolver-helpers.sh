# Tests: bin/resolve-accepted-tradeoffs-file
# Tags: codex, review, accepted-tradeoffs, security, scope:issue-specific
# The resolver files' shared S0 guard and helpers: RESOLVER_READY, resolve_e,
# assert_contained, canon / canon_verdict. Sourced after common.sh and
# merged-helpers.sh by tests/bin/feature-2154-accepted-tradeoffs-resolver-edge.sh
# and tests/bin/feature-2154-accepted-tradeoffs-resolver-args.sh, before any resolver-*.sh.

# --- S0: guard. Without an executable resolver every resolver case would "pass"
# on exit 127 — the empty-stdout assertions and the injection canaries most of
# all, since nothing ran at all.
RESOLVER_READY=0
if [[ -x "$RESOLVER" ]]; then
  RESOLVER_READY=1
  pass "S0: bin/resolve-accepted-tradeoffs-file exists and is executable"
else
  fail "S0: bin/resolve-accepted-tradeoffs-file missing or not executable — S1-S30/I1 cannot exercise it"
fi

# resolve_e <args...> — same as `resolve`, but KEEPS stderr in RES_ERR instead of
# discarding it. Every row that judges a diagnostic (S1/S2 usage errors) or a
# content leak (S9-leak, S13) must use this: a resolver that printed the secret
# on fd 2 satisfies a stdout-only leak check while still handing the operator's
# terminal — and any log capturing it — the very bytes containment exists to keep
# out of the review channel.
RES_ERR=""
resolve_e() {
  local errf="$TMPROOT/res-stderr.txt"
  rm -f "$errf"
  RES_OUT="$(with_timeout bash "$RESOLVER" "$@" 2>"$errf")"
  RES_RC=$?
  RES_ERR="$(cat "$errf" 2>/dev/null || true)"
}

# assert_contained <name> <plans-dir> — the emitted path must either be refused
# (non-zero exit) or stay inside PLANS_DIR with no traversal segment left in it.
assert_contained() {
  local name="$1" dir="$2"
  if [[ "$RES_RC" -eq 127 ]]; then
    fail "$name — the resolver was never executed (exit 127); containment is unproven"
    return
  fi
  if [[ "$RES_RC" -ne 0 ]]; then
    pass "$name — refused with exit $RES_RC"
    return
  fi
  # Judge SEGMENTS, not substrings. `*".."*` also matches an in-directory name
  # that merely CONTAINS two dots (`plans..archive`, `notes..bak`), so the old
  # form over-blocked a legitimate path and, worse, was not testing traversal at
  # all — it was testing for a dot pair. Wrapping in slashes makes a leading or
  # trailing `..` segment match too. S17 is the sanctioned-lookalike allow case.
  case "/$RES_OUT/" in
    */../*)
      fail "$name — emitted a path with a '..' traversal SEGMENT: [$RES_OUT]"
      return
      ;;
  esac
  # #2924: the merged file lives in the state control dir; either spelling may match
  # (cygpath rewrites an over-long path, so the raw one is checked as well).
  case "$RES_OUT|$(norm "$RES_OUT")" in
    "$dir"/*|"$WORKFLOW_STATE_DIR"/*.control/accepted-tradeoffs.*.md"|"*|*"|$WORKFLOW_STATE_DIR"/*.control/accepted-tradeoffs.*.md) pass "$name — contained inside PLANS_DIR or the merged control file" ;;
    *) fail "$name — emitted a path outside PLANS_DIR: [$RES_OUT]" ;;
  esac
}

# CANONICAL containment (S9). assert_contained above judges the emitted path
# LEXICALLY, so an in-directory symlink whose target is an external secret would
# pass it — the precise false green tests/hooks/fix-2108-subagent-artifact-write-path/
# cases-symlink-containment.sh exists to close (its A22 rows resolve the link
# before judging). Both sides go through the SAME tool so an msys `/c/...` vs
# `C:/...` mismatch cannot masquerade as an escape.
CANON_TOOL=""
if command -v realpath >/dev/null 2>&1; then CANON_TOOL="realpath"
elif readlink -f / >/dev/null 2>&1; then CANON_TOOL="readlink -f"; fi
canon() { if [[ -n "$CANON_TOOL" ]]; then $CANON_TOOL "$1" 2>/dev/null; fi; }

# canon_verdict <path> <plans-dir> → inside | outside | unknown.
# `unknown` when no canonicalizer exists — the caller must SKIP rather than fall
# back to a lexical verdict, which is the false green being removed.
canon_verdict() {
  local real_out real_dir
  [[ -n "$CANON_TOOL" ]] || { printf 'unknown'; return; }
  real_out="$(canon "$1")"; real_dir="$(canon "$2")"
  [[ -n "$real_out" && -n "$real_dir" ]] || { printf 'unknown'; return; }
  case "$real_out" in "$real_dir"/*) printf 'inside' ;; *) printf 'outside' ;; esac
}
