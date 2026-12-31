# Sourced by tests/install/install-path-exposed-commands.sh: the rows about the list itself (T0-T2, T5, T6) and,
# for the second list, T9.
[ "${TEST_FIXTURE_GROUP:-}" = "install-path-exposed-commands" ] || { echo "run through the install-path-exposed-commands entry" >&2; exit 1; }

t0_list_exists() {
  check "T0: $SSOT_REL exists (absent means every row below reports against an empty list)" \
    "1" "$SSOT_PRESENT"
}

# ---- T1: every bare-name gate is on the list --------------------------------

t1_invocations_covered() {
  local n missing
  n="$(printf '%s\n' "$DERIVED" | grep -c . || true)"
  # An empty $DERIVED is not read as parser breakage: T7's canary proves the parser, and
  # T5c owns "the SSOT list is non-empty".
  if [ "$n" -eq 0 ]; then
    echo "INFO: T1: the parse found zero bare-name bin/ invocations in skills/**/scripts/*.sh (T1b is vacuously satisfied)"
  fi
  missing="$(minus "$DERIVED" "$ENTRIES")"
  if [ "$SSOT_PRESENT" -eq 0 ]; then
    fail "T1b: every bare-name bin/ command a skill script invokes is on the list -- $SSOT_REL does not exist; uncovered: $missing"
    return 0
  fi
  check "T1b: every bare-name bin/ command a skill script invokes is on the list" "" "$missing"
}

# ---- T2: every entry is a real, executable bin/ command ---------------------

t2_entries_are_executable() {
  local e missing_files bad_modes mode
  if [ "$SSOT_PRESENT" -eq 0 ]; then
    fail "T2a: every list entry names a file under bin/ -- $SSOT_REL does not exist"
    fail "T2b: every list entry is recorded 100755 in the git index -- $SSOT_REL does not exist"
    return 0
  fi
  missing_files=""
  bad_modes=""
  while IFS= read -r e; do
    [ -n "$e" ] || continue
    if [ ! -f "$SCRIPT_CHECKOUT_ROOT/bin/$e" ]; then
      missing_files="$missing_files $e"
      continue
    fi
    # rules/coding.md: the execute bit is recorded in the INDEX, so the assertion holds on
    # Windows and regardless of core.fileMode. A shim pointing at a non-executable file
    # fails at run time with a permission error, which `|| true` would swallow just as
    # quietly as `command not found`.
    mode="$(git -C "$SCRIPT_CHECKOUT_ROOT" ls-files -s -- "bin/$e" 2>/dev/null | awk '{print $1}')"
    [ "$mode" = "100755" ] || bad_modes="$bad_modes $e:${mode:-untracked}"
  done <<< "$ENTRIES"
  check "T2a: every list entry names a file under bin/" "" "${missing_files# }"
  check "T2b: every list entry is recorded 100755 in the git index" "" "${bad_modes# }"
}

# ---- T5: the list file's own format ----------------------------------------

t5_format() {
  local raw bad dups
  if [ "$SSOT_PRESENT" -eq 0 ]; then
    fail "T5a: every list entry matches the conservative command-name charset -- $SSOT_REL does not exist"
    fail "T5b: the list holds no duplicate entry -- $SSOT_REL does not exist"
    fail "T5c: the list is non-empty -- $SSOT_REL does not exist"
    return 0
  fi
  raw="$ENTRIES"
  # A command name, not a path and not a shell fragment: an entry that could be read as an
  # option, a path segment, or a glob would be interpolated straight into a `ln -sf` and a
  # PowerShell path by the loops that consume it.
  bad="$(printf '%s\n' "$raw" | grep -vE '^[A-Za-z0-9][A-Za-z0-9._-]*$' | tr '\n' ' ' || true)"
  check "T5a: every list entry matches the conservative command-name charset" "" "${bad% }"
  dups="$(printf '%s\n' "$raw" | grep -v '^$' | sort | uniq -d | tr '\n' ' ' || true)"
  check "T5b: the list holds no duplicate entry" "" "${dups% }"
  if [ -n "$(printf '%s\n' "$raw" | grep -c . || true)" ] && [ "$(printf '%s\n' "$raw" | grep -c . || true)" -gt 0 ]; then
    pass "T5c: the list is non-empty"
  else
    fail "T5c: the list is non-empty -- no entries survived comment/blank stripping"
  fi
}

# ---- T6: the regression pin -------------------------------------------------

# T1 would catch these too. They are named here so a future reader meets the incident
# itself rather than a set-difference message: these three gates ran as `command not found`
# inside a `|| true`, and the security review reported eight-of-eight regardless.
t6_regression_pin() {
  local c present
  for c in check-inline-procedures review-e2e-coverage review-bare-python; do
    present="$(printf '%s\n' "$ENTRIES" | grep -cx -- "$c" || true)"
    check "T6[$c]: the silently-unshimmed quality gate is on the list" "1" "$present"
  done
}

# ---- T9: the list of native terminal commands (#3380) -----------------------

# A second list, because its launchers must not pass through the older list's `wsl bash -c`
# hop. The rows of T0, T2 and T5 hold for it too. That both installers read it is shown by
# running them: feature-3380-session-env.sh and feature-3380-session-env.Tests.ps1.
# It re-points the list globals, so it runs last.
t9_native_list() {
  local older="$ENTRIES" cmd
  SSOT_REL="install/native-path-commands.txt"
  SSOT="$SCRIPT_CHECKOUT_ROOT/$SSOT_REL"
  SSOT_PRESENT=0
  [ -f "$SSOT" ] && SSOT_PRESENT=1
  ENTRIES="$(ssot_entries)"
  t0_list_exists
  t2_entries_are_executable
  t5_format
  for cmd in wf-spawn pm-spawn; do
    check "T9a[$cmd]: the command is on $SSOT_REL" "1" "$(pinned_in_list "$ENTRIES" "$cmd")"
    # On both lists, it would have two launchers written to one path.
    check "T9b[$cmd]: the command is not on the older list" "0" "$(pinned_in_list "$older" "$cmd")"
  done
}
