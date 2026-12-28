#!/usr/bin/env bash
# d-pwsh-guidance.sh — the real install/linux/pwsh.sh paths: exit 1 plus manual-install guidance, and the
# package-manager log (tee to a mktemp file, tail + path on failure, removed on success) (#2007).
# Tests: install/linux/pwsh.sh
# Tags: TL2, installer, pwsh-install, fail-safe, scope:issue-specific, pwsh-not-required, install-log
set -uo pipefail
_D_PWSH_GUIDANCE_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
. "$_D_PWSH_GUIDANCE_SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=./_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

# PATH holds only the shim dir: a dev host's real pwsh would otherwise make `command -v pwsh` exit 0
# early. bash is launched by absolute path; the few real tools pwsh.sh needs get wrapper shims.
BASH_ABS="$(command -v bash)"
PWSH_SH="$_D_PWSH_GUIDANCE_SCRIPT_CHECKOUT_ROOT/install/linux/pwsh.sh"
REAL_TOOLS="mktemp tee tail rm chmod"

# real_tool <name> — absolute path of the system's own tool. A wrapper earlier on PATH that looks up
# the next <name> on PATH would find the shim again and loop, so the system directories come first.
real_tool() {
  local d
  for d in /usr/bin /bin; do
    if [ -x "$d/$1" ]; then printf '%s\n' "$d/$1"; return 0; fi
  done
  command -v "$1"
}

# make_shim <dir> <uname-answer> — <dir>/shim with uname plus wrappers that exec the real tools by
# absolute path (no symlinks, so Git Bash works) and record each call in <dir>/calls/<tool>.
make_shim() {
  local d="$1" t p
  mkdir -p "$d/shim" "$d/calls" "$d/home" "$d/tmp"
  printf '#!/bin/bash\necho %s\n' "$2" >"$d/shim/uname"
  chmod +x "$d/shim/uname"
  for t in $REAL_TOOLS; do
    p="$(real_tool "$t")"
    cat >"$d/shim/$t" <<EOF
#!/bin/bash
printf 'was-called\n' >>"$d/calls/$t"
exec "$p" "\$@"
EOF
    chmod +x "$d/shim/$t"
  done
  # BSD mktemp (macOS) substitutes only trailing Xs, so the shim refuses any other template.
  cat >"$d/shim/mktemp" <<EOF
#!/bin/bash
printf 'was-called\n' >>"$d/calls/mktemp"
case "\$1" in *XXXXXX) ;; *) exit 1 ;; esac
exec "$(real_tool mktemp)" "\$@"
EOF
}

# fail_pm <dir> <name> <marker> — a package-manager stub that prints an early line, 45 filler lines and
# <marker> last to stdout, then exits 1 (so a 40-line tail holds the marker but not the early line).
fail_pm() {
  cat >"$1/shim/$2" <<EOF
#!/bin/bash
printf 'was-called\n' >>"$1/calls/$2"
echo EARLY-LINE-01
for i in {1..45}; do echo "filler line \$i"; done
echo $3
exit 1
EOF
  chmod +x "$1/shim/$2"
}

# ok_pm <dir> <name> — a package-manager stub that "installs" a pwsh stub into the shim dir and exits 0.
ok_pm() {
  cat >"$1/shim/$2" <<EOF
#!/bin/bash
printf 'was-called\n' >>"$1/calls/$2"
echo installing-powershell-ok
printf '#!/bin/bash\ncase "\$1" in --version) echo "PowerShell 7.4.0" ;; esac\nexit 0\n' >"$1/shim/pwsh"
chmod +x "$1/shim/pwsh"
exit 0
EOF
  chmod +x "$1/shim/$2"
}

# run_pwsh_sh <dir> — runs pwsh.sh with <dir>/shim as the whole PATH and TMPDIR inside the fixture.
run_pwsh_sh() {
  local d="$1" rc=0
  run_with_timeout 60 env -i PATH="$d/shim" HOME="$d/home" TMPDIR="$d/tmp" "$BASH_ABS" "$PWSH_SH" \
    >"$d/stdout" 2>"$d/stderr" || rc=$?
  printf '%s' "$rc" >"$d/rc.txt"
}
err_has() { if grep -qF -- "$2" "$1/stderr"; then echo yes; else echo no; fi; }
out_has_s() { if grep -qF -- "$2" "$1/stdout"; then echo yes; else echo no; fi; }
was_called() { if [ -f "$1/calls/$2" ]; then echo yes; else echo no; fi; }
# logs_in <dir> — the pwsh-install.* log files left in <dir>/tmp, one per line.
logs_in() { find "$1/tmp" -maxdepth 1 -name 'pwsh-install.*' 2>/dev/null | sort; }
log_count() { logs_in "$1" | grep -c . ; }

# check_failure_log <label> <dir> <marker> — the failure-path log contract shared by C7 and L6.
check_failure_log() {
  local l="$1" d="$2" m="$3" log
  ck "$l: the package manager's output is still shown on stdout" "yes" "$(out_has_s "$d" "$m")"
  ck "$l: stderr repeats the last output line (log tail)" "yes" "$(err_has "$d" "$m")"
  ck "$l: the tail is 40 lines (the early line is not repeated)" "no" "$(err_has "$d" 'EARLY-LINE-01')"
  ck "$l: exactly one pwsh-install log is kept" "1" "$(log_count "$d")"
  log="$(logs_in "$d" | head -n 1)"
  if [ -n "$log" ]; then
    ck "$l: stderr names the kept log's path" "yes" "$(err_has "$d" "$log")"
    if grep -qF -- "$m" "$log"; then pass "$l: the kept log holds the last line"; else fail "$l: the kept log holds the last line" "missing $m"; fi
    if grep -qF -- 'EARLY-LINE-01' "$log"; then pass "$l: the kept log holds the whole output"; else fail "$l: the kept log holds the whole output" "missing EARLY-LINE-01"; fi
  else
    fail "$l: stderr names the kept log's path" "no log file in $d/tmp"
  fi
}

case_begin "pwsh-macos-failure-guidance" "install/linux/pwsh.sh"
D="$ROOT/darwin"
make_shim "$D" Darwin
fail_pm "$D" brew BREW-FAIL-MARKER
run_pwsh_sh "$D"
ck "C7: pwsh.sh exits 1 when brew fails and no pwsh is present" "1" "$(cat "$D/rc.txt")"
ck "C7: harness: the shims ran (no command-not-found)" "no" "$(err_has "$D" 'command not found')"
ck "C7: harness: brew was called" "yes" "$(was_called "$D" brew)"
ck "C7: stderr names the manual 'brew install powershell'" "yes" "$(err_has "$D" 'brew install powershell')"
ck "C7: stderr links the macOS install guide" "yes" "$(err_has "$D" 'learn.microsoft.com/en-us/powershell/scripting/install/installing-powershell-on-macos')"
ck "C7: stderr tells to re-run install.sh" "yes" "$(err_has "$D" 'Then re-run install.sh.')"
check_failure_log "C7" "$D" BREW-FAIL-MARKER
case_end

case_begin "pwsh-macos-success-removes-log" "install/linux/pwsh.sh"
D="$ROOT/darwin-ok"
make_shim "$D" Darwin
ok_pm "$D" brew
run_pwsh_sh "$D"
ck "C7s: pwsh.sh exits 0 when brew succeeds" "0" "$(cat "$D/rc.txt")"
ck "C7s: harness: brew was called (not the already-installed early exit)" "yes" "$(was_called "$D" brew)"
ck "C7s: brew's output is shown on stdout" "yes" "$(out_has_s "$D" 'installing-powershell-ok')"
ck "C7s: a log file was created through mktemp" "yes" "$(was_called "$D" mktemp)"
ck "C7s: no pwsh-install log is left behind" "0" "$(log_count "$D")"
ck "C7s: success reports the installed pwsh" "yes" "$(out_has_s "$D" 'pwsh installed: PowerShell 7.4.0')"
case_end

case_begin "pwsh-linux-failure-guidance" "install/linux/pwsh.sh"
D="$ROOT/linux"
make_shim "$D" Linux
fail_pm "$D" sudo APT-FAIL-MARKER
run_pwsh_sh "$D"
ck "L6: pwsh.sh exits 1 when apt fails and no pwsh is present" "1" "$(cat "$D/rc.txt")"
ck "L6: harness: the shims ran (no command-not-found)" "no" "$(err_has "$D" 'command not found')"
ck "L6: harness: sudo was called" "yes" "$(was_called "$D" sudo)"
ck "L6: stderr links the Ubuntu install guide" "yes" "$(err_has "$D" 'learn.microsoft.com/en-us/powershell/scripting/install/install-ubuntu')"
ck "L6: stderr tells to re-run install.sh" "yes" "$(err_has "$D" 'Then re-run install.sh.')"
check_failure_log "L6" "$D" APT-FAIL-MARKER
case_end

case_begin "pwsh-linux-success-removes-log" "install/linux/pwsh.sh"
D="$ROOT/linux-ok"
make_shim "$D" Linux
ok_pm "$D" sudo
run_pwsh_sh "$D"
ck "L6s: pwsh.sh exits 0 when apt succeeds" "0" "$(cat "$D/rc.txt")"
ck "L6s: harness: sudo was called" "yes" "$(was_called "$D" sudo)"
ck "L6s: a log file was created through mktemp" "yes" "$(was_called "$D" mktemp)"
ck "L6s: no pwsh-install log is left behind" "0" "$(log_count "$D")"
case_end

case_begin "pwsh-mktemp-failure-falls-back" "install/linux/pwsh.sh"
D="$ROOT/darwin-nomktemp"
make_shim "$D" Darwin
printf '#!/bin/bash\nprintf "was-called\\n" >>"%s/calls/mktemp"\nexit 1\n' "$D" >"$D/shim/mktemp"
fail_pm "$D" brew BREW-FAIL-MARKER
run_pwsh_sh "$D"
ck "M1: pwsh.sh still exits 1 when mktemp fails" "1" "$(cat "$D/rc.txt")"
ck "M1: harness: the failing mktemp was called" "yes" "$(was_called "$D" mktemp)"
ck "M1: brew still runs without a log" "yes" "$(was_called "$D" brew)"
ck "M1: brew's output is still shown on stdout" "yes" "$(out_has_s "$D" BREW-FAIL-MARKER)"
ck "M1: no command-not-found or crash" "no" "$(err_has "$D" 'command not found')"
ck "M1: the manual-install guidance is still printed" "yes" "$(err_has "$D" 'brew install powershell')"
ck "M1: the re-run guidance is still printed" "yes" "$(err_has "$D" 'Then re-run install.sh.')"
ck "M1: no log path is printed" "no" "$(err_has "$D" 'pwsh-install.')"
ck "M1: no pwsh-install log exists" "0" "$(log_count "$D")"
case_end

case_begin "pwsh-mktemp-failure-still-succeeds" "install/linux/pwsh.sh"
D="$ROOT/darwin-nomktemp-ok"
make_shim "$D" Darwin
printf '#!/bin/bash\nprintf "was-called\\n" >>"%s/calls/mktemp"\nexit 1\n' "$D" >"$D/shim/mktemp"
ok_pm "$D" brew
run_pwsh_sh "$D"
ck "M2: pwsh.sh exits 0 when mktemp fails but brew succeeds" "0" "$(cat "$D/rc.txt")"
ck "M2: harness: the failing mktemp was called" "yes" "$(was_called "$D" mktemp)"
ck "M2: brew ran without a log" "yes" "$(was_called "$D" brew)"
ck "M2: success reports the installed pwsh" "yes" "$(out_has_s "$D" 'pwsh installed: PowerShell 7.4.0')"
ck "M2: no failure guidance" "no" "$(err_has "$D" 'Then re-run install.sh.')"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
