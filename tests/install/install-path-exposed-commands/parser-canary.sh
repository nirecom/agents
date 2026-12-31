# Sourced by tests/install/install-path-exposed-commands.sh: T7, the canary for derive_bare_invocations() of lib.sh.
[ "${TEST_FIXTURE_GROUP:-}" = "install-path-exposed-commands" ] || { echo "run through the install-path-exposed-commands entry" >&2; exit 1; }

# T1 only proves things about the CURRENT derived set, which is empty because
# run-quality-gates.sh's gates all moved to full-path form; a parser that stopped matching would
# leave T1 vacuously green. T7 feeds it a throwaway tree holding one bare-name line and one
# full-path line, modeled on the form run-quality-gates.sh used, and asserts it tells them apart.
t7_parser_canary() {
  local fixture bare_name full_name got
  fixture="$(mktemp -d "${TMPDIR:-/tmp}/path-exposed-canary.XXXXXX")" || {
    fail "T7: fixture setup -- mktemp -d failed"
    return 0
  }
  trap 'rm -rf "$fixture"' RETURN
  bare_name="canary-bare-gate"
  full_name="canary-full-gate"
  mkdir -p "$fixture/bin" "$fixture/skills/canary/scripts"
  : > "$fixture/bin/$bare_name"
  : > "$fixture/bin/$full_name"
  canary_skill_script "$bare_name" "$full_name" > "$fixture/skills/canary/scripts/run-canary-gates.sh"
  got="$(derive_bare_invocations "$fixture")"
  check "T7a canary-positive: a bare-name bin/ invocation is detected" \
    "1" "$(printf '%s\n' "$got" | grep -cx -- "$bare_name" || true)"
  check "T7b canary-negative: a full-path bin/ invocation is NOT detected" \
    "0" "$(printf '%s\n' "$got" | grep -cx -- "$full_name" || true)"
}
