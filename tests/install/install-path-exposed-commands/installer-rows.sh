# Sourced by tests/install/install-path-exposed-commands.sh: the rows that read both installers (T3, T4).
[ "${TEST_FIXTURE_GROUP:-}" = "install-path-exposed-commands" ] || { echo "run through the install-path-exposed-commands entry" >&2; exit 1; }

# ---- T3: the installers consume the list instead of transcribing it ---------

# A per-command hand-written block is what made the drift possible; the assertion is that
# the COUNT of them is zero, not that they are consistent. Together with "each installer
# names the list file", that means the only way a command reaches PATH is through the loop —
# which is what makes a half-added command structurally impossible rather than unlucky.
count_literal_shims() { # <installer-file> <needle-prefix>
  local f="$1" prefix="$2" e total hits
  total=0
  while IFS= read -r e; do
    [ -n "$e" ] || continue
    hits="$(grep -cF -- "${prefix}${e}" "$f" 2>/dev/null || true)"
    total=$((total + hits))
  done <<< "$ENTRIES"
  printf '%s' "$total"
}

t3_installers_loop() {
  if [ "$SSOT_PRESENT" -eq 0 ]; then
    fail "T3a: install/win/dotfileslink.ps1 holds no per-command shim block -- $SSOT_REL does not exist, so there is no list to loop over"
    fail "T3b: install/linux/dotfileslink.sh holds no per-command shim block -- $SSOT_REL does not exist, so there is no list to loop over"
  else
    # Windows: `Write-Launcher "$LocalBin\<name>...` — matches both the .cmd and the bash
    # shim line of each hand-written pair.
    check "T3a: install/win/dotfileslink.ps1 holds no per-command shim block for a list entry" \
      "0" "$(count_literal_shims "$WIN" '$LocalBin\')"
    # Linux: `ln -sf "$AGENTS_ROOT/bin/<name>" ...`
    check "T3b: install/linux/dotfileslink.sh holds no per-command shim block for a list entry" \
      "0" "$(count_literal_shims "$LINUX" '/bin/')"
  fi
  if grep -qF -- "path-exposed-commands.txt" "$WIN" 2>/dev/null; then
    pass "T3c: install/win/dotfileslink.ps1 reads the list file"
  else
    fail "T3c: install/win/dotfileslink.ps1 reads the list file -- no reference to path-exposed-commands.txt"
  fi
  if grep -qF -- "path-exposed-commands.txt" "$LINUX" 2>/dev/null; then
    pass "T3d: install/linux/dotfileslink.sh reads the list file"
  else
    fail "T3d: install/linux/dotfileslink.sh reads the list file -- no reference to path-exposed-commands.txt"
  fi
}

# ---- T4: both platforms expose the same set (CPR-ORTH) -------------------------

# What an installer exposes = the list, if it reads the list, PLUS whatever it still
# hand-writes. Computed the same way for both scripts so no platform can silently ship a
# subset — the exact failure mode that put three gates on neither platform.
exposed_set() { # <installer-file> <needle-prefix>
  local f="$1" prefix="$2" e
  if grep -qF -- "path-exposed-commands.txt" "$f" 2>/dev/null; then
    printf '%s\n' "$ENTRIES"
  fi
  while IFS= read -r e; do
    [ -n "$e" ] || continue
    grep -qF -- "${prefix}${e}" "$f" 2>/dev/null && printf '%s\n' "$e"
  done <<< "$ENTRIES"
}

t4_platform_symmetry() {
  local w l
  if [ "$SSOT_PRESENT" -eq 0 ]; then
    fail "T4: Windows and Linux expose the same command set -- $SSOT_REL does not exist, so neither installer has a set to compare"
    return 0
  fi
  w="$(exposed_set "$WIN" '$LocalBin\' | sort -u | grep -v '^$' | tr '\n' ' ')"
  l="$(exposed_set "$LINUX" '/bin/' | sort -u | grep -v '^$' | tr '\n' ' ')"
  check "T4: Windows and Linux expose the same command set" "$w" "$l"
}
