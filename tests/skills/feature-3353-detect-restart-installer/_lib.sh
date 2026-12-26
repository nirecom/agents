#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_lib.sh: source only" >&2; exit 1; fi
# Scenario builder for tests/skills/feature-3353-detect-restart-installer.sh.
# A scenario starts as a copy of one committed template repo; base_commit re-commits a changed
# "before" side, put/add/del/ren change the worktree and record the PR's file list, judge runs it.

INSTALLER_REASON="installer_rerun=required|installer script modified in PR"
SOURCE_REASON="installer_rerun=required|installer-deployed source modified in PR"
CANNOT_JUDGE="installer_rerun=required|installer rerun could not be judged"
NOT_REQUIRED="installer_rerun=not_required|"
DECL_REL="install/deployed-sources.txt"

DECL_STD='# fixture declaration
settings-base settings.json required
settings-extension settings-extension.json optional
copy-source conf/app.conf required
copy-source install/win/template.xml required
symlink-source CLAUDE.md required
symlink-source skills/ required
symlink-source extra.conf optional
symlink-source install/win/profile.ps1 required
launcher-source tools/launch required
launcher-list install/path-exposed-commands.txt required
runtime-data install/deployed-sources.txt required
runtime-data install/data/ required
docs install/README.md required
unreached install/tools/probe.js required'

# write_file <root> <rel> [<text>]
write_file() {
  mkdir -p "$(dirname "$1/$2")"
  printf '%s\n' "${3:-body of $2}" > "$1/$2"
}

# decl_text [-<regex>|+<line>]... — DECL_STD without the lines matching -<regex>, plus each +<line>.
decl_text() {
  local text="$DECL_STD" a
  for a in "$@"; do
    case "$a" in
      -*) text="$(printf '%s\n' "$text" | grep -vE -- "${a#-}")" ;;
      +*) text="$text"$'\n'"${a#+}" ;;
    esac
  done
  printf '%s' "$text"
}

# make_template <dir> — the committed base repo; sets TEMPLATE and TEMPLATE_SHA.
make_template() {
  local f
  TEMPLATE="$1"
  mkdir -p "$TEMPLATE" "$FX/no-hooks"
  GIT_TEMPLATE_DIR="$FX/no-hooks" dr_git_init "$TEMPLATE" || return 1
  for f in install.sh install.ps1 CLAUDE.md conf/app.conf conf/other.conf notes.md old.conf \
    install/win/template.xml install/win/profile.ps1 install/data/a.json install/README.md \
    install/tools/probe.js install/undeclared.sh skills/a/SKILL.md; do
    write_file "$TEMPLATE" "$f"
  done
  write_file "$TEMPLATE" settings.json '{}'
  write_file "$TEMPLATE" tools/launch $'#!/usr/bin/env bash\necho one'
  write_file "$TEMPLATE" bin/cmd-one $'#!/usr/bin/env bash\necho one'
  write_file "$TEMPLATE" bin/cmd-two $'#!/usr/bin/env node\nconsole.log(2)'
  write_file "$TEMPLATE" bin/unlisted $'#!/usr/bin/env bash\necho x'
  write_file "$TEMPLATE" install/path-exposed-commands.txt $'# exposed commands\n\ncmd-one\ncmd-two'
  write_file "$TEMPLATE" "$DECL_REL" "$(decl_text)"
  TEMPLATE_SHA="$(dr_commit "$TEMPLATE")" || return 1
  # One pack instead of loose objects: every scenario copies this repo.
  git -C "${TEMPLATE:?}" gc -q
}

SCN_SEQ=0
SCN_LABELS=() SCN_WANTS=() SCN_STATES=() SCN_PIDS=()

# start_groups <t_function>... — runs the scenario groups in parallel, a few at a time; each writes
# its results to $FX/result-<t_function>, and report turns them into pass/fail inside the case.
start_groups() {
  local fn n=0
  for fn in "$@"; do
    # A run left unsettled was never compared, so the group does not count as finished.
    ( SCN_GROUP="$fn"; : > "$FX/result-$fn"; "$fn"; [ "${#SCN_LABELS[@]}" -ne 0 ] || echo "done" > "$FX/end-$fn" ) &
    n=$((n + 1))
    [ $((n % 5)) -ne 0 ] || wait
  done
  wait
}
_ok() { printf 'ok\t%s\t\n' "$1" >> "$FX/result-$SCN_GROUP"; }
_ng() { printf 'ng\t%s\t%s\n' "$1" "$2" >> "$FX/result-$SCN_GROUP"; }
report() { # <t_function>
  local state label detail
  while IFS=$'\t' read -r state label detail; do
    if [ "$state" = ok ]; then pass "$label"; else fail "$label" "$detail"; fi
  done < "$FX/result-$1"
  [ -s "$FX/result-$1" ] || fail "$1" "the scenario group checked nothing"
  [ -f "$FX/end-$1" ] || fail "$1" "the scenario group stopped early or left a run unsettled"
}

# scn — a fresh scenario: WT (worktree), ST (stub answers), and the per-run overrides at defaults.
scn() {
  SCN_SEQ=$((SCN_SEQ + 1))
  WT="$FX/wt-$SCN_GROUP-$SCN_SEQ" ST="$FX/st-$SCN_GROUP-$SCN_SEQ"
  cp -r "$TEMPLATE" "$WT"
  mkdir -p "$ST"
  : > "$ST/files.jsonl"
  : > "$ST/view.txt"
  MERGE_BASE="$TEMPLATE_SHA" FAIL_MODE="" COUNT="" PR=999 SCRIPT="$CHECKOUT_SCRIPT" WT_ARG="$(np "$WT")"
}

_fixture_check() { "$@" || _ng "fixture is broken" "scenario $SCN_SEQ: $*"; }

# base_commit — the current worktree content becomes the PR's merge-base.
base_commit() {
  MERGE_BASE="$(dr_commit "$WT")"
  _fixture_check [ "${#MERGE_BASE}" -eq 40 ]
}

# _record <status> <path> [<previous path>]
_record() {
  local prev=""
  [ -z "${3:-}" ] || prev=",\"previous_filename\":\"$3\""
  printf '{"filename":"%s","status":"%s"%s}\n' "$2" "$1" "$prev" >> "$ST/files.jsonl"
  printf '%s\n' "$2" >> "$ST/view.txt"
}
put() { _fixture_check [ -f "$WT/$1" ]; write_file "$WT" "$1" "${2:-edited $1}"; _record modified "$1"; }
add() { _fixture_check [ ! -e "$WT/$1" ]; write_file "$WT" "$1" "${2:-new $1}"; _record added "$1"; }
# git keeps no empty directory, so a removal drops the parents it empties.
_drop() { rm "$WT/$1"; (cd "$WT" && rmdir -p "$(dirname "$1")" 2>/dev/null) || true; }
del() { _fixture_check [ -f "$WT/$1" ]; _drop "$1"; _record removed "$1"; }
ren() {
  _fixture_check [ -f "$WT/$1" ]
  mkdir -p "$(dirname "$WT/$2")"
  cp "$WT/$1" "$WT/$2"
  _drop "$1"
  _record renamed "$2" "$1"
}
# decl <side: before|after> <decl_text args...> — before commits the base; after is a PR change.
decl() {
  local side="$1"
  shift
  if [ "$side" = before ]; then write_file "$WT" "$DECL_REL" "$(decl_text "$@")"; base_commit
  else put "$DECL_REL" "$(decl_text "$@")"; fi
}

# judge <label> <expected installer_rerun line> — starts the run; settle collects it.
judge() {
  dr_answers "$ST" "$MERGE_BASE" "$COUNT"
  dr_run "$SCRIPT" "$WT_ARG" "$ST" "$FAIL_MODE" "$PR" &
  SCN_PIDS+=("$!") SCN_LABELS+=("$1") SCN_WANTS+=("$2") SCN_STATES+=("$ST")
}

# settle — waits for the started runs and checks each line, the exit code and the line order.
settle() {
  local i got keys
  wait "${SCN_PIDS[@]}"
  for i in "${!SCN_LABELS[@]}"; do
    got="$(grep '^installer_rerun=' "${SCN_STATES[i]}/out")"
    keys="$(cut -d= -f1 "${SCN_STATES[i]}/out" | tr '\n' ' ')$(cat "${SCN_STATES[i]}/rc")"
    if [ "$keys" != "cc_restart vscode_reload installer_rerun os_reboot 0" ]; then
      _ng "${SCN_LABELS[i]}" "output contract broken: $keys"
    elif [ "$got" != "${SCN_WANTS[i]}" ]; then
      _ng "${SCN_LABELS[i]}" "want=${SCN_WANTS[i]} got=$got"
    else
      _ok "${SCN_LABELS[i]}"
    fi
  done
  SCN_PIDS=() SCN_LABELS=() SCN_WANTS=() SCN_STATES=()
}
