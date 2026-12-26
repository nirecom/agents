#!/usr/bin/env bash
# tests/skills/feature-2303-1076-detect-restart.sh
# Tests: skills/worktree-end/scripts/detect-restart.sh, install/deployed-sources.txt
# Tags: scope:issue-specific, TL2, worktree-end, detect-restart, post-merge, settings, skill-md, deployed-sources, pwsh-not-required, rules-injection
#
# #2303: any settings(-extension).json change → cc_restart and installer_rerun both required; Stage C
# reads the PR side's install/deployed-sources.txt (#3353: its other rules are in
# feature-3353-detect-restart-installer.sh). #1076: a SKILL.md add/delete/frontmatter change → cc_restart
# required (gh pr diff fetched only when a SKILL.md is in the PR). Always exit 0 (fail-safe).
# TL3 gap: the real `gh` against a merged PR is stubbed; checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: skill-orchestration.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
_ISOLATION_TMP_ROOT="$(make_tmp)"; readonly _ISOLATION_TMP_ROOT
harness_isolate "$_ISOLATION_TMP_ROOT"
trap 'rm -rf "$_ISOLATION_TMP_ROOT"' EXIT

# shellcheck source=../lib/detect-restart-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/detect-restart-fixture.sh"
DETECT="$SCRIPT_CHECKOUT_ROOT/skills/worktree-end/scripts/detect-restart.sh"
DATA="$_ISOLATION_TMP_ROOT/data"
mkdir -p "$DATA"
dr_init "$_ISOLATION_TMP_ROOT" || exit 1

# Every path a case names; each exists before and after the PR and is reported as modified.
FIXTURE_PATHS=(CLAUDE.md CLAUDE.local.md settings.json settings-extension.json keybindings.json .vscode/settings.json
  install.sh install.ps1 sub/install.sh install/lib/x.js install/lib/settings-assembly.js rules/workflow-off.md
  skills/foo/SKILL.md bin/some-tool.js docs/unrelated.md extra/deployed.conf legacy/old.json
  install/readonly-command-classes.json install/settings-allow-commands.txt)

# fixture_tree <name> <declaration-file|none|dir> — a committed PR-side worktree with FIXTURE_PATHS
# and the rules policy; the declaration is copied, absent, or a directory. Prints its path.
fixture_tree() {
  local fx="$_ISOLATION_TMP_ROOT/fx-$1" f
  mkdir -p "$fx/hooks/lib"
  dr_git_init "$fx" || return 1
  for f in "${FIXTURE_PATHS[@]}"; do mkdir -p "$fx/$(dirname "$f")"; printf 'fixture\n' > "$fx/$f"; done
  cp "$SCRIPT_CHECKOUT_ROOT/hooks/lib/rules-injection-policy.js" "$fx/hooks/lib/"
  cp "$SCRIPT_CHECKOUT_ROOT/install/path-exposed-commands.txt" "$fx/install/"
  case "$2" in
    none) ;;
    dir) mkdir -p "$fx/install/deployed-sources.txt"; : > "$fx/install/deployed-sources.txt/keep" ;;
    *) cp "$2" "$fx/install/deployed-sources.txt" ;;
  esac
  dr_commit "$fx" > /dev/null || return 1
  printf '%s' "$fx"
}

DECL_STD="$DATA/decl-std.txt"
cat > "$DECL_STD" <<'DECL'
# fixture declaration
settings-base settings.json required
settings-extension settings-extension.json optional
DECL

DECL_EXTRA="$DATA/decl-extra.txt"
cat > "$DECL_EXTRA" <<'DECL'
# legacy legacy/old.json required
settings-base settings.json required
settings-extension settings-extension.json optional
custom-role extra/deployed.conf optional
DECL

DECL_CRLF="$DATA/decl-crlf.txt"
printf '# fixture declaration\r\nsettings-base settings.json required\r\nsettings-extension settings-extension.json optional\r\n' > "$DECL_CRLF"

# Built in parallel to stay inside the file's time budget; each prints its path into fx-out.
mkdir -p "$DATA/fx-out"
FX_PIDS=()
start_fixture() { fixture_tree "$1" "$2" > "$DATA/fx-out/$1" & FX_PIDS+=("$!"); }
start_fixture std "$DECL_STD"
start_fixture crlf "$DECL_CRLF"
start_fixture extra "$DECL_EXTRA"
start_fixture nodecl none
start_fixture dirdecl dir
start_fixture real "$SCRIPT_CHECKOUT_ROOT/install/deployed-sources.txt"
for pid in "${FX_PIDS[@]}"; do wait "$pid" || { echo "fixture is broken" >&2; exit 1; }; done
FX_STD="$(cat "$DATA/fx-out/std")" FX_CRLF="$(cat "$DATA/fx-out/crlf")" FX_EXTRA="$(cat "$DATA/fx-out/extra")"
FX_NODECL="$(cat "$DATA/fx-out/nodecl")" FX_DIRDECL="$(cat "$DATA/fx-out/dirdecl")" FX_REAL="$(cat "$DATA/fx-out/real")"

export TEST_FIXTURE_GROUP=feature-2303-1076-detect-restart
# shellcheck source=feature-2303-1076-detect-restart/diffs.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-2303-1076-detect-restart/diffs.sh"
EMPTY="$DATA/empty.txt"
: > "$EMPTY"

RUN_OUT=""
RUN_RC=0
GH_LOG=""
RUN_SEQ=0
# run_detect <PR worktree> <files-list> <diff-file> [fail-mode] — runs detect-restart.sh with the stub
# gh first on PATH and the worktree's HEAD as merge-base; sets RUN_OUT, RUN_RC, GH_LOG (log path).
run_detect() {
  local st
  RUN_SEQ=$((RUN_SEQ + 1))
  st="$DATA/run-$RUN_SEQ"
  GH_LOG="$st/gh.log"
  mkdir -p "$st"
  : > "$GH_LOG"
  printf '%s\n' "$2" > "$st/view.txt"
  sed 's/.*/{"filename":"&","status":"modified"}/' "$st/view.txt" > "$st/files.jsonl"
  cp "$3" "$st/diff.txt"
  dr_answers "$st" "$(git -C "${1:?}" rev-parse HEAD)"
  dr_run "$DETECT" "$(np "$1")" "$st" "${4:-}" 999
  RUN_OUT="$(cat "$st/out")" RUN_RC="$(cat "$st/rc")"
}

# line_of <key> — the output line for one category.
line_of() { printf '%s\n' "$RUN_OUT" | grep -E "^$1=" | head -1; }

check_eq() { # <name> <want> <got>
  if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "$3")"; fi
}
check_prefix() { # <name> <prefix> <got>
  case "$3" in "$2"*) pass "$1" ;; *) fail "$1" "want prefix=$(printf '%q' "$2") got=$(printf '%q' "$3")" ;; esac
}
diff_calls() { grep -c '^pr diff' "$GH_LOG" 2>/dev/null || true; }

INSTALLER_DECL_REASON="installer_rerun=required|installer-deployed source modified in PR"
CANNOT_JUDGE="installer_rerun=required|installer rerun could not be judged"
SKILL_REASON="cc_restart=required|SKILL.md added, removed or frontmatter changed"

case_begin "settings-json-permissions-only" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "settings.json" "$DIFF_PERMS"
check_eq "settings.json: exit 0" "0" "$RUN_RC"
check_prefix "settings.json permissions-only: cc_restart required" "cc_restart=required|" "$(line_of cc_restart)"
check_eq "settings.json permissions-only: installer_rerun required by declaration" "$INSTALLER_DECL_REASON" "$(line_of installer_rerun)"
case_end

case_begin "settings-extension-json-change" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "settings-extension.json" "$DIFF_PERMS"
check_eq "settings-extension.json: exit 0" "0" "$RUN_RC"
check_prefix "settings-extension.json: cc_restart required" "cc_restart=required|" "$(line_of cc_restart)"
check_eq "settings-extension.json: installer_rerun required (optional entry still detected)" "$INSTALLER_DECL_REASON" "$(line_of installer_rerun)"
case_end

case_begin "real-declaration-settings-json" "install/deployed-sources.txt"
run_detect "$SCRIPT_CHECKOUT_ROOT" "settings.json" "$DIFF_PERMS"
check_eq "real checkout declaration: settings.json → installer_rerun required" "$INSTALLER_DECL_REASON" "$(line_of installer_rerun)"
case_end

# FX_REAL holds the working-tree declaration on both sides, so an uncommitted row counts too.
case_begin "real-declaration-runtime-data" "install/deployed-sources.txt"
for rel in install/readonly-command-classes.json install/settings-allow-commands.txt; do
  run_detect "$FX_REAL" "$rel" "$EMPTY"
  check_eq "real checkout declaration: $rel → installer_rerun not_required" "installer_rerun=not_required|" "$(line_of installer_rerun)"
done
case_end

case_begin "declared-extra-entry-detected" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_EXTRA" "extra/deployed.conf" "$EMPTY"
check_eq "extra declared path: installer_rerun required" "$INSTALLER_DECL_REASON" "$(line_of installer_rerun)"
check_eq "extra declared path: cc_restart not_required" "cc_restart=not_required|" "$(line_of cc_restart)"
run_detect "$FX_EXTRA" "legacy/old.json" "$EMPTY"
check_eq "commented-out declaration line is not an entry" "installer_rerun=not_required|" "$(line_of installer_rerun)"
case_end

case_begin "crlf-declaration-settings-json" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_CRLF" "settings.json" "$DIFF_PERMS"
check_eq "CRLF declaration: exit 0" "0" "$RUN_RC"
check_eq "CRLF declaration: settings.json → installer_rerun required" "$INSTALLER_DECL_REASON" "$(line_of installer_rerun)"
case_end

case_begin "skill-md-added" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "skills/foo/SKILL.md" "$DIFF_SKILL_NEW"
check_eq "SKILL.md added: cc_restart required" "$SKILL_REASON" "$(line_of cc_restart)"
check_eq "SKILL.md added: gh pr diff fetched once" "1" "$(diff_calls)"
case_end

case_begin "skill-md-deleted" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "skills/foo/SKILL.md" "$DIFF_SKILL_DEL"
check_eq "SKILL.md deleted: cc_restart required" "$SKILL_REASON" "$(line_of cc_restart)"
case_end

case_begin "skill-md-frontmatter-changed" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "skills/foo/SKILL.md" "$DIFF_SKILL_FM"
check_eq "SKILL.md frontmatter changed: cc_restart required" "$SKILL_REASON" "$(line_of cc_restart)"
check_eq "SKILL.md frontmatter changed: gh pr diff fetched once" "1" "$(diff_calls)"
case_end

case_begin "skill-md-body-only" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "skills/foo/SKILL.md" "$DIFF_SKILL_BODY"
check_eq "SKILL.md body-only: exit 0" "0" "$RUN_RC"
check_eq "SKILL.md body-only: cc_restart not_required" "cc_restart=not_required|" "$(line_of cc_restart)"
case_end

case_begin "no-skill-md-no-diff-call" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "bin/some-tool.js" "$DIFF_SKILL_NEW"
check_eq "unrelated file: gh pr diff not called" "0" "$(diff_calls)"
check_eq "unrelated file: cc_restart not_required" "cc_restart=not_required|" "$(line_of cc_restart)"
check_eq "unrelated file: installer_rerun not_required" "installer_rerun=not_required|" "$(line_of installer_rerun)"
check_eq "unrelated file: vscode_reload not_required" "vscode_reload=not_required|" "$(line_of vscode_reload)"
case_end

case_begin "existing-rows-still-required" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "CLAUDE.md" "$EMPTY"
check_eq "CLAUDE.md row unchanged" "cc_restart=required|CLAUDE.md modified in PR" "$(line_of cc_restart)"
run_detect "$FX_STD" "rules/workflow-off.md" "$EMPTY"
check_eq "rules/ row unchanged" "cc_restart=required|rules/ unconditional rule modified in PR (loaded at session start, no paths: key)" "$(line_of cc_restart)"
run_detect "$FX_STD" "install.sh" "$EMPTY"
check_eq "install.sh row unchanged" "installer_rerun=required|install.sh modified in PR" "$(line_of installer_rerun)"
run_detect "$FX_STD" "install/lib/settings-assembly.js" "$EMPTY"
check_eq "install/ row unchanged" "installer_rerun=required|installer script modified in PR" "$(line_of installer_rerun)"
case_end

case_begin "declaration-missing-fail-safe" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_NODECL" "$(printf 'settings.json\nkeybindings.json')" "$DIFF_PERMS"
check_eq "no declaration: exit 0" "0" "$RUN_RC"
check_prefix "no declaration: cc_restart still judged" "cc_restart=required|" "$(line_of cc_restart)"
check_eq "no declaration: vscode_reload still judged" "vscode_reload=required|keybindings.json modified" "$(line_of vscode_reload)"
check_eq "no declaration: installer_rerun cannot be judged" "$CANNOT_JUDGE" "$(line_of installer_rerun)"
run_detect "$FX_NODECL" "install.sh" "$EMPTY"
check_eq "no declaration: installer body rows still judged" "installer_rerun=required|install.sh modified in PR" "$(line_of installer_rerun)"
run_detect "$FX_DIRDECL" "settings.json" "$DIFF_PERMS"
check_eq "unreadable declaration (a directory): exit 0" "0" "$RUN_RC"
check_eq "unreadable declaration: installer_rerun cannot be judged" "$CANNOT_JUDGE" "$(line_of installer_rerun)"
case_end

case_begin "gh-failure-fail-safe" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "settings.json" "$DIFF_PERMS" view
check_eq "gh pr view failure: exit 0" "0" "$RUN_RC"
check_eq "gh pr view failure: three not_required lines" "3" "$(printf '%s\n' "$RUN_OUT" | grep -cE '^(cc_restart|vscode_reload|os_reboot)=not_required\|$')"
check_eq "gh pr view failure: installer_rerun still judged" "$INSTALLER_DECL_REASON" "$(line_of installer_rerun)"
run_detect "$FX_STD" "$(printf 'skills/foo/SKILL.md\nkeybindings.json')" "$DIFF_SKILL_NEW" diff
check_eq "gh pr diff failure: exit 0" "0" "$RUN_RC"
check_eq "gh pr diff failure: the failing call was made" "1" "$(diff_calls)"
check_eq "gh pr diff failure: SKILL.md row fails safe" "cc_restart=not_required|" "$(line_of cc_restart)"
check_eq "gh pr diff failure: other rows still judged" "vscode_reload=required|keybindings.json modified" "$(line_of vscode_reload)"
case_end

SETTINGS_REASON="cc_restart=required|settings.json or settings-extension.json modified in PR"

# Rows: <single PR path> TAB <diff fixture> TAB <category key> TAB <expected line>.
SINGLE_PATH_TABLE=(
  $'CLAUDE.local.md\t'"$EMPTY"$'\tcc_restart\tcc_restart=required|CLAUDE.md modified in PR'
  $'settings.json\t'"$DIFF_PERMS"$'\tcc_restart\t'"$SETTINGS_REASON"
  $'settings-extension.json\t'"$DIFF_PERMS"$'\tcc_restart\t'"$SETTINGS_REASON"
  $'skills/foo/SKILL.md\t'"$DIFF_SKILL_FM"$'\tcc_restart\t'"$SKILL_REASON"
  $'.vscode/settings.json\t'"$EMPTY"$'\tvscode_reload\tvscode_reload=required|vscode settings modified'
  $'install.ps1\t'"$EMPTY"$'\tinstaller_rerun\tinstaller_rerun=required|install.ps1 modified in PR'
  $'sub/install.sh\t'"$EMPTY"$'\tinstaller_rerun\tinstaller_rerun=required|install.sh modified in PR'
  $'install/lib/x.js\t'"$EMPTY"$'\tinstaller_rerun\tinstaller_rerun=required|installer script modified in PR'
  $'docs/unrelated.md\t'"$EMPTY"$'\tcc_restart\tcc_restart=not_required|'
  $'docs/unrelated.md\t'"$EMPTY"$'\tinstaller_rerun\tinstaller_rerun=not_required|'
)

case_begin "single-path-reason-table" "skills/worktree-end/scripts/detect-restart.sh"
# Row i runs in the background as run-<1001+i>, then the rows are checked in order.
for i in "${!SINGLE_PATH_TABLE[@]}"; do
  IFS=$'\t' read -r t_path t_diff t_key t_want <<< "${SINGLE_PATH_TABLE[$i]}"
  (RUN_SEQ=$((1000 + i)); run_detect "$FX_STD" "$t_path" "$t_diff") &
done
wait
for i in "${!SINGLE_PATH_TABLE[@]}"; do
  IFS=$'\t' read -r t_path t_diff t_key t_want <<< "${SINGLE_PATH_TABLE[$i]}"
  RUN_OUT="$(cat "$DATA/run-$((1001 + i))/out")" RUN_RC="$(cat "$DATA/run-$((1001 + i))/rc")"
  check_eq "table $t_path: exit 0" "0" "$RUN_RC"
  check_eq "table $t_path: $t_key line" "$t_want" "$(line_of "$t_key")"
done
case_end

case_begin "precedence-install-ps1-and-settings" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "$(printf 'settings.json\ninstall.ps1')" "$DIFF_PERMS"
check_eq "install.ps1 + settings.json: install.ps1 wins installer_rerun over the declaration" "installer_rerun=required|install.ps1 modified in PR" "$(line_of installer_rerun)"
check_eq "install.ps1 + settings.json: cc_restart by settings" "$SETTINGS_REASON" "$(line_of cc_restart)"
case_end

case_begin "precedence-settings-before-skill-md" "skills/worktree-end/scripts/detect-restart.sh"
run_detect "$FX_STD" "$(printf 'skills/foo/SKILL.md\nsettings.json')" "$DIFF_SKILL_FM"
check_eq "settings.json + SKILL.md: cc_restart by settings" "$SETTINGS_REASON" "$(line_of cc_restart)"
check_eq "settings.json + SKILL.md: gh pr diff not called" "0" "$(diff_calls)"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
