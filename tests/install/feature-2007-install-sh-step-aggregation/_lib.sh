# shellcheck shell=bash
# Tests: install.sh
# Tags: installer, step-aggregation, fixture, scope:issue-specific
# tests/install/feature-2007-install-sh-step-aggregation/_lib.sh — the fake-root sandbox the members share.
# Sourced by the members after tests/lib/harness.sh (the dispatcher skips _*.sh). install.sh runs in a
# fake checkout whose every install/linux step is a recording stub: it appends to <sb>/calls/<step> and
# exits with the number in <sb>/rc/<step> when that file exists.

__LIB_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
# shellcheck source=../../lib/home-userprofile-pin.sh
. "$__LIB_SCRIPT_CHECKOUT_ROOT/tests/lib/home-userprofile-pin.sh"

ROOT="$(make_tmp)"
readonly ROOT
trap 'rm -rf "$ROOT"' EXIT
harness_isolate "$ROOT/iso"
unset CLAUDE_CODE_SESSION_ID GIT_DIR GIT_WORK_TREE

# Derived from install.sh itself, so a step added later never leaves an unstubbed name (exit 127).
STEPS="$(grep -oE 'install/linux/[A-Za-z0-9_-]+\.sh' "$__LIB_SCRIPT_CHECKOUT_ROOT/install.sh" | sed -e 's|install/linux/||' -e 's|\.sh$||' | sort -u | tr '\n' ' ')"

# shellcheck disable=SC2034  # consumed by the member files that source this helper
PWSH_HEADING="Installing pwsh (PowerShell) and Pester"
# shellcheck disable=SC2034
CODEGRAPH_HEADING="Configuring CodeGraph"
# shellcheck disable=SC2034
NIGHTLY_HEADING="Nightly jobs schedule (test debt audit, QCD-KPI)"
# shellcheck disable=SC2034
RERUN_HINT="Fix the cause and re-run install.sh; every step is idempotent."

# make_sandbox <name> [uname-answer] — a fake checkout plus shims: uname / npm in <sb>/shim, claude
# alone in <sb>/shim-claude so a case can leave it off PATH.
make_sandbox() {
  local sb="$ROOT/$1" uname_answer="${2:-Linux}" s
  mkdir -p "$sb/agents/install/linux" "$sb/agents/install/lib" "$sb/agents/bin" \
           "$sb/shim" "$sb/shim-claude" "$sb/home" "$sb/calls" "$sb/rc" "$sb/nvm"
  cp "$__LIB_SCRIPT_CHECKOUT_ROOT/install.sh" "$sb/agents/install.sh"
  cp "$__LIB_SCRIPT_CHECKOUT_ROOT/profile-snippet.sh" "$sb/agents/profile-snippet.sh"
  printf '#!/bin/bash\nexit 0\n' >"$sb/agents/install/lib/wait-cc-exit.sh"
  printf 'process.exit(0);\n' >"$sb/agents/bin/plan-sync-init"
  for s in $STEPS; do
    cat >"$sb/agents/install/linux/$s.sh" <<EOF
#!/bin/bash
printf 'was-called\n' >>"$sb/calls/$s"
if [ -f "$sb/rc/$s" ]; then exit "\$(cat "$sb/rc/$s")"; fi
exit 0
EOF
    chmod +x "$sb/agents/install/linux/$s.sh"
  done
  printf '#!/bin/bash\necho %s\n' "$uname_answer" >"$sb/shim/uname"
  printf '#!/bin/bash\nexit 0\n' >"$sb/shim/npm"
  printf '#!/bin/bash\nexit 0\n' >"$sb/shim-claude/claude"
  chmod +x "$sb/shim/uname" "$sb/shim/npm" "$sb/shim-claude/claude"
  printf '# fake nvm for the installer sandbox\n:\n' >"$sb/nvm/nvm.sh"
  printf '%s' "$sb"
}

# path_without_claude — the caller's PATH minus every directory that holds a claude executable.
path_without_claude() {
  local out="" d
  local IFS=':'
  for d in $PATH; do
    [ -e "$d/claude" ] || [ -e "$d/claude.exe" ] || out="${out:+$out:}$d"
  done
  printf '%s' "$out"
}

# run_install <sb> [no-claude] — runs the sandbox install.sh; stdout+stderr to <sb>/out, rc to <sb>/rc.txt.
run_install() {
  local sb="$1" mode="${2:-}" rc=0 run_path
  if [ "$mode" = "no-claude" ]; then run_path="$sb/shim:$(path_without_claude)"
  else run_path="$sb/shim:$sb/shim-claude:$PATH"; fi
  (
    pin_home_and_userprofile "$sb/home"
    export GIT_CONFIG_GLOBAL="$sb/home/.gitconfig" GIT_CONFIG_NOSYSTEM=1
    env SHELL=/bin/bash NVM_DIR="$sb/nvm" AGENTS_MAIN_ROOT="$sb/agents" PATH="$run_path" \
      bash "$RWT" 120 bash "$sb/agents/install.sh"
  ) >"$sb/out" 2>&1 || rc=$?
  printf '%s' "$rc" >"$sb/rc.txt"
}

out_has() { grep -qF -- "$2" "$1/out"; }
ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$2] got=[$3]"; fi; }
# ck_out <label> <sb> <yes|no> <text> — <text> must (yes) / must not (no) appear in the output.
ck_out() {
  local got=no
  out_has "$2" "$4" && got=yes
  if [ "$got" = "$3" ]; then pass "$1"; else fail "$1" "want $3 [$4]; output tail: $(tail -8 "$2/out" | tr '\n' ' ')"; fi
}
called() { if [ -f "$1/calls/$2" ]; then echo yes; else echo no; fi; }
# failed_list_has <sb> <name> — yes when "  - <name>" appears after the Failed heading.
failed_list_has() {
  if sed -n '/=== Failed (/,$p' "$1/out" | grep -qxF -- "  - $2"; then echo yes; else echo no; fi
}
# failed_list <sb> — the Failed list entries in output order, joined with '|'.
failed_list() { sed -n '/=== Failed (/,$p' "$1/out" | sed -n 's/^  - //p' | tr '\n' '|'; }
# nightly_lines <sb> — how many "Nightly jobs schedule:" status lines the run printed.
nightly_lines() { grep -c '^Nightly jobs schedule:' "$1/out"; }
# line_after <sb> <first> <second> — yes when <second> appears on a line after the first <first> line.
line_after() {
  awk -v a="$2" -v b="$3" 'seen && index($0, b) { found = 1 } index($0, a) { seen = 1 }
    END { print (found ? "yes" : "no") }' "$1/out"
}
