#!/usr/bin/env bash
# Tests: tests/lib/tl3-fixture-home.sh
# Tags: TL2, tl3-support, claude-config-dir, credentials, fixture-isolation, file-permission, scope:common, pwsh-not-required
# tl3-fixture-home.sh (#3008) is the SSOT for the fixture settings home that TL3 tests run claude under. init copies only the
# credentials (700/600) from the real settings home (resolved by hooks/lib/claude-config-dir.js); apply points CLAUDE_CONFIG_DIR
# at the fixture; transcript lookups search only the fixture projects dir. The real HOME is swapped for a mktemp fake HOME.
# TL3 gap (what this test does NOT catch):
# - Whether a real claude -p gets through one turn on the copied credentials (the eight target TL3-hook-*.sh files check that in a real run).
# - Behavior on platforms that keep credentials outside files, such as an OS keychain.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMP_ROOT="$(make_tmp)"
readonly TMP_ROOT
trap 'chmod -R u+rwx "$TMP_ROOT" >/dev/null 2>&1; rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT/state"
unset CLAUDE_CODE_SESSION_ID CLAUDE_CONFIG_DIR
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMP_ROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR" "$TMP_ROOT/work"
cd "$TMP_ROOT/work" || exit 1
TL3_LAUNCH_LEDGER="$(np "$TMP_ROOT")/ledger.jsonl"
TL3_TRANSCRIPT_COPY_BASE="$(np "$TMP_ROOT")/copy-base"
export TL3_LAUNCH_LEDGER TL3_TRANSCRIPT_COPY_BASE

HELPER="$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-fixture-home.sh"
CFG_JS="$(np "$SCRIPT_CHECKOUT_ROOT/hooks/lib/claude-config-dir.js")"
CRED_BODY="fake-credential-for-tl3-fixture-home-test"

# mk_home <dir> [nocred|creddir] — fake HOME; .claude gets credentials, settings.json and a real transcript under projects.
mk_home() {
  local h="$1" mode="${2:-}"
  mkdir -p "$h/.claude/projects/proj-real" "$h/.claude/plugins"
  printf '{"model":"real"}\n' >"$h/.claude/settings.json"
  printf '{"real":true}\n' >"$h/.claude/projects/proj-real/sid-real.jsonl"
  printf '{"shared":"real"}\n' >"$h/.claude/projects/proj-real/sid-both.jsonl"
  printf 'x\n' >"$h/.claude/plugins/p.txt"
  case "$mode" in
    nocred) ;;
    creddir) mkdir -p "$h/.claude/.credentials.json" ;;
    *) printf '%s\n' "$CRED_BODY" >"$h/.claude/.credentials.json" ;;
  esac
}
mk_home "$TMP_ROOT/home"
mk_home "$TMP_ROOT/home-nocred" nocred
mk_home "$TMP_ROOT/home-creddir" creddir

# cfg_sh <home> <script> [<settings-home>] — source the helper in a subshell under the fake HOME and eval <script>.
# CLAUDE_CONFIG_DIR is unset by default; it is exported (after np conversion) only when <settings-home> is passed.
# If the helper cannot be sourced, print "source-failed" and exit 97.
cfg_sh() {
  local h c=""
  h="$(np "$1")"
  if [ -n "${3:-}" ]; then c="$(np "$3")"; fi
  (
    export HOME="$h" USERPROFILE="$h"
    unset CLAUDE_CONFIG_DIR
    if [ -n "$c" ]; then export CLAUDE_CONFIG_DIR="$c"; fi
    # shellcheck source=tests/lib/tl3-fixture-home.sh
    . "$HELPER" 2>/dev/null || { echo "source-failed"; exit 97; }
    eval "$2"
  ) 2>"$TMP_ROOT/cfg-err"
}

# list_files <dir> — relative paths of the files under <dir>, sorted and space-separated.
list_files() { if [ -d "$1" ]; then (cd "$1" && find . -type f | sed 's|^\./||' | sort | tr '\n' ' '); fi; }
norm() { _harness_norm_path "$1"; }

if [ ! -f "$HELPER" ]; then
  fail "helper present" "tests/lib/tl3-fixture-home.sh not implemented yet"
fi

case_begin "init-copies-only-the-credentials-file" "tests/lib/tl3-fixture-home.sh"
R1="$TMP_ROOT/r1"
mkdir -p "$R1"
OUT="$(cfg_sh "$TMP_ROOT/home" "tl3_cfg_init '$R1'; echo \"rc=\$?\"")"
assert_eq "init: $OUT" "init: rc=0"
assert_eq "fixture files: $(list_files "$R1/claude-config")" "fixture files: .credentials.json "
assert_eq "credential body: $(cat "$R1/claude-config/.credentials.json" 2>/dev/null)" "credential body: $CRED_BODY"
case_end

case_begin "init-reads-credentials-from-claude-config-dir-when-set" "tests/lib/tl3-fixture-home.sh"
CFG_X="$TMP_ROOT/config-x"
mkdir -p "$CFG_X/projects/proj-x"
printf '%s\n' "credential-from-settings-home-x" >"$CFG_X/.credentials.json"
printf '{"model":"x"}\n' >"$CFG_X/settings.json"
printf '{}\n' >"$CFG_X/projects/proj-x/sid-x.jsonl"
R1X="$TMP_ROOT/r1x"
mkdir -p "$R1X"
OUT="$(cfg_sh "$TMP_ROOT/home" "tl3_cfg_init '$R1X'; echo \"rc=\$?\"" "$CFG_X")"
assert_eq "init with CLAUDE_CONFIG_DIR set: $OUT" "init with CLAUDE_CONFIG_DIR set: rc=0"
assert_eq "fixture files: $(list_files "$R1X/claude-config")" "fixture files: .credentials.json "
assert_eq "credential body (from CLAUDE_CONFIG_DIR, not the home one): $(cat "$R1X/claude-config/.credentials.json" 2>/dev/null)" "credential body (from CLAUDE_CONFIG_DIR, not the home one): credential-from-settings-home-x"
case_end

case_begin "apply-points-claude-config-dir-at-the-fixture" "tests/lib/tl3-fixture-home.sh"
R2="$TMP_ROOT/r2"
mkdir -p "$R2"
OUT="$(cfg_sh "$TMP_ROOT/home" "tl3_cfg_init '$R2' || echo init-failed; tl3_cfg_apply; node -e 'process.stdout.write(require(process.argv[1]).claudeConfigDir())' '$CFG_JS'")"
assert_eq "resolved settings home: $(norm "$OUT")" "resolved settings home: $(norm "$R2/claude-config")"
OUT="$(cfg_sh "$TMP_ROOT/home" "tl3_cfg_init '$R2' >/dev/null 2>&1; tl3_cfg_apply; printf '%s' \"\${CLAUDE_CONFIG_DIR:-unset}\"")"
assert_eq "exported CLAUDE_CONFIG_DIR: $(norm "$OUT")" "exported CLAUDE_CONFIG_DIR: $(norm "$R2/claude-config")"
case_end

case_begin "transcript-returns-the-fixture-session-file-or-empty" "tests/lib/tl3-fixture-home.sh"
R3="$TMP_ROOT/r3"
mkdir -p "$R3"
OUT="$(cfg_sh "$TMP_ROOT/home" "tl3_cfg_init '$R3' || echo init-failed; tl3_cfg_apply; mkdir -p '$R3/claude-config/projects/proj-a'; echo '{}' >'$R3/claude-config/projects/proj-a/sid-abc.jsonl'; printf '%s' \"\$(tl3_cfg_transcript sid-abc)\"")"
assert_eq "transcript of sid-abc: $(norm "$OUT")" "transcript of sid-abc: $(norm "$R3/claude-config/projects/proj-a/sid-abc.jsonl")"
OUT="$(cfg_sh "$TMP_ROOT/home" "tl3_cfg_init '$R3' >/dev/null 2>&1; tl3_cfg_apply; printf '[%s]' \"\$(tl3_cfg_transcript sid-none)\"")"
assert_eq "transcript of a missing sid: $OUT" "transcript of a missing sid: []"
case_end

case_begin "transcript-never-returns-the-real-dir-file" "tests/lib/tl3-fixture-home.sh"
R4="$TMP_ROOT/r4"
mkdir -p "$R4"
OUT="$(cfg_sh "$TMP_ROOT/home" "tl3_cfg_init '$R4' || echo init-failed; tl3_cfg_apply; printf '[%s]' \"\$(tl3_cfg_transcript sid-real)\"")"
assert_eq "real-only sid: $OUT" "real-only sid: []"
OUT="$(cfg_sh "$TMP_ROOT/home" "tl3_cfg_init '$R4' >/dev/null 2>&1; tl3_cfg_apply; mkdir -p '$R4/claude-config/projects/proj-f'; echo '{}' >'$R4/claude-config/projects/proj-f/sid-both.jsonl'; printf '%s' \"\$(tl3_cfg_transcript sid-both)\"")"
assert_eq "sid in both dirs: $(norm "$OUT")" "sid in both dirs: $(norm "$R4/claude-config/projects/proj-f/sid-both.jsonl")"
case_end

case_begin "init-returns-nonzero-without-a-copyable-credential" "tests/lib/tl3-fixture-home.sh"
R5="$TMP_ROOT/r5"
mkdir -p "$R5"
OUT="$(cfg_sh "$TMP_ROOT/home-nocred" "tl3_cfg_init '$R5' >/dev/null 2>&1; rc=\$?; [ \"\$rc\" -ne 0 ] && [ \"\$rc\" -ne 77 ] && echo nonzero-return; echo reached-after-init")"
assert_eq "no credential: $(printf '%s' "$OUT" | tr '\n' ' ')" "no credential: nonzero-return reached-after-init"
R5B="$TMP_ROOT/r5b"
mkdir -p "$R5B"
OUT="$(cfg_sh "$TMP_ROOT/home-creddir" "tl3_cfg_init '$R5B' >/dev/null 2>&1; rc=\$?; [ \"\$rc\" -ne 0 ] && [ \"\$rc\" -ne 77 ] && echo nonzero-return; echo reached-after-init")"
assert_eq "credential not copyable: $(printf '%s' "$OUT" | tr '\n' ' ')" "credential not copyable: nonzero-return reached-after-init"
case_end

# On NTFS (Git Bash) chmod may not show in the mode; verify only where a set 700 reads back.
PERM_PROBE="$TMP_ROOT/perm-probe"
mkdir -p "$PERM_PROBE"
chmod 700 "$PERM_PROBE"
PERM_OK=""
if [ "$(stat -c %a "$PERM_PROBE" 2>/dev/null)" = "700" ]; then PERM_OK=1; fi

case_begin "init-creates-dir-700-and-credential-600-under-a-loose-umask" "tests/lib/tl3-fixture-home.sh"
if [ -n "$PERM_OK" ]; then
  R6="$TMP_ROOT/r6"
  mkdir -p "$R6"
  OUT="$(cfg_sh "$TMP_ROOT/home" "umask 022; tl3_cfg_init '$R6' >/dev/null 2>&1; echo \"rc=\$? umask=\$(umask)\"")"
  assert_eq "init under loose umask: $OUT" "init under loose umask: rc=0 umask=0022"
  assert_eq "fixture dir mode: $(stat -c %a "$R6/claude-config" 2>/dev/null)" "fixture dir mode: 700"
  assert_eq "credential mode: $(stat -c %a "$R6/claude-config/.credentials.json" 2>/dev/null)" "credential mode: 600"
else
  skip "chmod 700 does not read back as 700 on this filesystem (e.g. NTFS under Git Bash); mode check not verifiable here"
fi
case_end

case_begin "second-init-on-the-same-root-gives-the-same-result" "tests/lib/tl3-fixture-home.sh"
R7="$TMP_ROOT/r7"
mkdir -p "$R7"
OUT="$(cfg_sh "$TMP_ROOT/home" "tl3_cfg_init '$R7' >/dev/null 2>&1; echo \"first=\$?\"; tl3_cfg_init '$R7' >/dev/null 2>&1; echo \"second=\$?\"")"
assert_eq "two inits: $(printf '%s' "$OUT" | tr '\n' ' ')" "two inits: first=0 second=0"
assert_eq "fixture files after two inits: $(list_files "$R7/claude-config")" "fixture files after two inits: .credentials.json "
assert_eq "credential body after two inits: $(cat "$R7/claude-config/.credentials.json" 2>/dev/null)" "credential body after two inits: $CRED_BODY"
case_end

case_begin "trust-marks-each-dir-trusted-and-keeps-existing-keys" "tests/lib/tl3-fixture-home.sh"
R8="$TMP_ROOT/r8"
mkdir -p "$R8/repo-a" "$R8/repo-b"
OUT="$(cfg_sh "$TMP_ROOT/home" "tl3_cfg_init '$R8' || echo init-failed; printf '{\"keep\":1,\"projects\":{\"x\":{\"a\":2}}}' >'$R8/claude-config/.claude.json'; tl3_cfg_trust '$R8/repo-a' '$R8/repo-b'; echo \"rc=\$?\"")"
assert_eq "trust: $OUT" "trust: rc=0"
TRUST_JSON="$(np "$R8/claude-config/.claude.json")"
# shellcheck disable=SC2016  # the single-quoted body is JavaScript, not shell
OUT="$(node -e '
const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const n = (p) => p.replace(/\\/g, "/").toLowerCase();
const want = process.argv.slice(2).map(n);
const ok = want.every((w) => Object.entries(j.projects).some(([k, v]) => n(k) === w && v.hasTrustDialogAccepted === true));
process.stdout.write(`trusted=${ok} keep=${j.keep} other=${j.projects.x && j.projects.x.a}`);
' "$TRUST_JSON" "$(np "$R8/repo-a")" "$(np "$R8/repo-b")")"
assert_eq "trust result: $OUT" "trust result: trusted=true keep=1 other=2"
OUT="$(cfg_sh "$TMP_ROOT/home" "unset _TL3_CFG_DIR; tl3_cfg_trust '$R8/repo-a' 2>/dev/null; echo \"rc=\$?\"")"
assert_eq "trust before init: $OUT" "trust before init: rc=1"
case_end

case_begin "sourcing-alone-has-no-side-effect" "tests/lib/tl3-fixture-home.sh"
SE_DIR="$TMP_ROOT/side-effect"
mkdir -p "$SE_DIR"
HOME_BEFORE="$(list_files "$TMP_ROOT/home")"
OUT="$(cd "$SE_DIR" && bash -c 'h="$1"; export HOME="$h" USERPROFILE="$h"; unset CLAUDE_CONFIG_DIR; a="$(env | sort)"; . "$2" 2>/dev/null || { echo source-failed; exit 97; }; b="$(env | sort)"; [ "$a" = "$b" ] && echo env-unchanged; [ -z "${CLAUDE_CONFIG_DIR:-}" ] && echo claude-config-dir-unset' se "$(np "$TMP_ROOT/home")" "$HELPER" 2>/dev/null)"
assert_eq "after source: $(printf '%s' "$OUT" | tr '\n' ' ')" "after source: env-unchanged claude-config-dir-unset"
assert_eq "cwd files after source: [$(list_files "$SE_DIR")]" "cwd files after source: []"
assert_eq "fake home after source: $(list_files "$TMP_ROOT/home")" "fake home after source: $HOME_BEFORE"
case_end

case_begin "helper-holds-no-home-literal-outside-comments" "tests/lib/tl3-fixture-home.sh"
LIT_HOME='$'"HOME/.claude"
# shellcheck disable=SC2016  # the literal being searched for; it must not expand
LIT_CFG='${CLAUDE_CONFIG_DIR:-$'"HOME/.claude}"
if [ -f "$HELPER" ]; then
  HITS="$(grep -v '^[[:space:]]*#' "$HELPER" | grep -cF -e "$LIT_HOME" -e "$LIT_CFG")"
  assert_eq "home literals on non-comment lines: $HITS" "home literals on non-comment lines: 0"
else
  fail "home literal scan" "tests/lib/tl3-fixture-home.sh not implemented yet"
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
