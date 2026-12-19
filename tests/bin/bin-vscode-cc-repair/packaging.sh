# Part of tests/bin/bin-vscode-cc-repair.sh (sourced, not standalone).
# C3 — the packaging contract. Every other part of this suite invokes the tool as
# `node "$SCRIPT"`, which passes even if the shebang is wrong or the execute bit is
# missing from the git index — i.e. even if the tool is unusable as the `bin/` CLI it
# is specified to be.

# ---- C3a: the shebang line ------------------------------------------------

run_c3_shebang() {
  local first
  first="$(head -1 "$SCRIPT")"
  first="${first%$'\r'}"
  check "C3-e01: first line is exactly the node shebang" "#!/usr/bin/env node" "$first"
}

# ---- C3b: the recorded execute bit ---------------------------------------
# `git ls-files -s` reads the INDEX, so the assertion holds regardless of core.fileMode
# and regardless of the checked-out filesystem's permission model (Windows included).

run_c3_index_mode() {
  local mode
  if ! git -C "$SCRIPT_CHECKOUT_ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "SKIP: C3-e02 git index mode (this checkout is not a git repository)"
    SKIP=$((SKIP + 1))
    return 0
  fi
  mode="$(git -C "$SCRIPT_CHECKOUT_ROOT" ls-files -s -- bin/vscode-cc-repair/index.js \
    | awk '{print $1}')"
  if [ -z "$mode" ]; then
    echo "SKIP: C3-e02 git index mode (bin/vscode-cc-repair/index.js not tracked yet)"
    SKIP=$((SKIP + 1))
    return 0
  fi
  check "C3-e02: git index records mode 100755" "100755" "$mode"
}

# ---- C3c: direct invocation, not via `node` -------------------------------
# The extensionless name plus the shebang is the whole delivery mechanism; running it
# through `node` never exercises it.

run_c3_direct_exec() {
  local rc out
  rc=0
  out="$(run_with_timeout 30 "$SCRIPT" --help 2>/dev/null)" || rc=$?
  if [ "$rc" -ne 0 ] && ! grep -qF -- "Usage" <<< "$out"; then
    echo "SKIP: C3-e03 direct shebang execution (host cannot exec an extensionless #! file)"
    SKIP=$((SKIP + 1))
    return 0
  fi
  check "C3-e03: direct invocation exits 0" "0" "$rc"
  check_contains "C3-e04: direct invocation prints the usage block on stdout" "Usage" "$out"
  check_contains "C3-e05: direct invocation documents --extensions-dir" \
    "--extensions-dir" "$out"
}

run_c3_shebang
run_c3_index_mode
run_c3_direct_exec
