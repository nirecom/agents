#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "limits.sh: source only" >&2; exit 1; fi
# Missing or partial information. Every "cannot judge" scenario changes only notes.md (and the
# declaration under test), which reads as not_required once all the information is there.

t_fetch_failure() {
  local mode
  for mode in pull compare files; do
    scn; put notes.md; FAIL_MODE="$mode"; judge "gh call fails: $mode" "$CANNOT_JUDGE"
  done
  scn; put notes.md; COUNT=2; judge "fewer files returned than changed_files" "$CANNOT_JUDGE"
  scn; put notes.md; MERGE_BASE="$DR_HEAD"; judge "merge-base commit absent from the worktree" "$CANNOT_JUDGE"
  scn; put notes.md; WT_ARG="$(np "$FX/no-such-worktree")"; judge "PR worktree does not exist" "$CANNOT_JUDGE"
  scn; put notes.md; WT_ARG=""; judge "PR worktree not given" "$CANNOT_JUDGE"
  scn; put notes.md; judge "control: the same change with nothing missing" "$NOT_REQUIRED"
  settle
}

t_paginated_file_list() {
  local i
  scn
  for i in {1..34}; do add "docs/page-$i.md"; done
  put conf/app.conf
  judge "deployed source after the first page of files" "$SOURCE_REASON"
  settle
}

t_declaration_missing() {
  scn; rm "$WT/$DECL_REL"; base_commit; add "$DECL_REL" "$(decl_text)"; judge "declaration missing before" "$CANNOT_JUDGE"
  scn; del "$DECL_REL"; judge "declaration missing after" "$CANNOT_JUDGE"
  scn; rm "$WT/$DECL_REL"; base_commit; put notes.md; judge "declaration missing on both sides" "$CANNOT_JUDGE"
  settle
}

t_declaration_unreadable() {
  scn; rm "$WT/$DECL_REL"; write_file "$WT" "$DECL_REL/keep"; base_commit; rm -r "${WT:?}/$DECL_REL"
  add "$DECL_REL" "$(decl_text)"; judge "declaration is a directory before" "$CANNOT_JUDGE"
  scn; rm "$WT/$DECL_REL"; mkdir "$WT/$DECL_REL"; put notes.md; judge "declaration is a directory after" "$CANNOT_JUDGE"
  settle
}

t_declaration_malformed() {
  local bad
  for bad in "docs notes.md" "docs notes.md maybe" "docs notes.md required extra"; do
    scn; decl before "+$bad"; put notes.md; decl after; judge "malformed before: $bad" "$CANNOT_JUDGE"
    scn; put notes.md; decl after "+$bad"; judge "malformed after: $bad" "$CANNOT_JUDGE"
  done
  settle
}

# Each change lies at or under the badly spelled path, outside install/, so a row that silently
# matches nothing would read as not_required.
t_declaration_malformed_path() {
  local spec row changed
  for spec in 'conf|conf/other.conf' 'notes.md/|notes.md' 'conf\other.conf|conf/other.conf' \
    './notes.md|notes.md' 'conf//other.conf|conf/other.conf' '/notes.md|notes.md' 'conf/../notes.md|notes.md'; do
    row="copy-source ${spec%|*} required" changed="${spec#*|}"
    scn; decl before "+$row"; put "$changed"; decl after; judge "bad path before: $row" "$CANNOT_JUDGE"
    scn; put "$changed"; decl after "+$row"; judge "bad path after: $row" "$CANNOT_JUDGE"
  done
  settle
}

# The rename of a symlink source, with one field of its PR file entry lost.
t_file_entry_incomplete() {
  local spec
  for spec in 'no status|"previous_filename":"CLAUDE.md"' \
    'null status|"status":null,"previous_filename":"CLAUDE.md"' \
    'rename without previous_filename|"status":"renamed"'; do
    scn; ren CLAUDE.md notes-old.md
    printf '{"filename":"notes-old.md",%s}\n' "${spec#*|}" > "$ST/files.jsonl"
    judge "PR file entry: ${spec%%|*}" "$CANNOT_JUDGE"
  done
  settle
}

t_judged_reason_wins() {
  scn; put conf/app.conf; del "$DECL_REL"; judge "copy source edited, declaration missing after" "$CANNOT_JUDGE"
  scn; put install.sh; del "$DECL_REL"; judge "install.sh modified, declaration missing after" "installer_rerun=required|install.sh modified in PR"
  settle
}

t_helper_gives_no_line() {
  local absent="$FX/checkout-absent" silent="$FX/checkout-silent" d
  for d in "$absent" "$silent"; do
    mkdir -p "$d/$(dirname "$SCRIPT_REL")"
    cp "$CHECKOUT_SCRIPT" "$d/$SCRIPT_REL"
  done
  write_file "$silent" "$(dirname "$SCRIPT_REL")/detect-restart-installer.js" 'process.exit(0);'
  scn; put notes.md; SCRIPT="$absent/$SCRIPT_REL"; judge "helper file missing" "$CANNOT_JUDGE"
  scn; put notes.md; SCRIPT="$silent/$SCRIPT_REL"; judge "helper prints nothing" "$CANNOT_JUDGE"
  settle
}

t_view_failure_keeps_stage_c() {
  local st
  scn; FAIL_MODE=view; put settings.json '{"a":1}'; st="$ST"; judge "shared file list fails, deployed source changed" "$SOURCE_REASON"
  scn; FAIL_MODE=view; put CLAUDE.md; judge "shared file list fails, no-rerun path changed" "$NOT_REQUIRED"
  settle
  if [ "$(grep -v '^installer_rerun=' "$st/out")" = $'cc_restart=not_required|\nvscode_reload=not_required|\nos_reboot=not_required|' ]; then
    _ok "shared file list fails: the other three lines stay not_required"
  else
    _ng "shared file list fails: the other three lines stay not_required" "$(tr '\n' ' ' < "$st/out")"
  fi
}
