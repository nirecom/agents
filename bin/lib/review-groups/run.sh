#!/usr/bin/env bash
# shellcheck disable=SC2034  # the RG_* results are read by the callers
# bin/lib/review-groups/run.sh — runs codex once per file group and merges the answers (#3337 Steps 13-14).
# Source only, after lib/codex-reviewer.sh and the files chunks.sh names. Order: rg_chunks_* <wd>, rg_plan <wd>, rg_run <wd>.
# Every function returns 1 with the reason in RG_ERR. The caller removes <wd> on exit and on a signal.
# Reads: REPO_ROOT, RG_FORMAT (security-code | test-review), RG_MAX_LINES; optional RG_PLAN_FILES (array of
#   lists written by build-codex-context --plan-refs), RG_PRIOR (file with prior concerns), RG_TARGETS + RG_READ_LOG_OUT (test review).
# Calls: rg_prompt <group text> — prints the full prompt of one group; it may use CXR_PROMPT_NOTE.

RG_FORMAT="" RG_MAX_LINES="" RG_PRIOR="" RG_TARGETS="" RG_READ_LOG_OUT=""
RG_PLAN_FILES=()
# rg_plan sets the groups and what they leave out.
RG_GROUPS=0 RG_LINES=0
RG_SENT=() RG_OVERSIZE=()
# rg_run sets the report (merge.js), the MODEL / UNREAD lines, and the files that did or did not come back.
RG_REPORT="" RG_SCOPE_LINES="" RG_KIND=""
RG_RETURNED=() RG_UNSERVED=() RG_DROPPED=()
_RG_PLAN_READS=""

# shellcheck source=chunks.sh
source "${BASH_SOURCE[0]%/*}/chunks.sh" || return 1

# _rg_node <script> <args...> — runs one part of this directory; its stderr becomes RG_ERR when it fails.
_rg_node() {
  local name="$1" said
  shift
  if said="$(node "$_RG_DIR/$name" "$@" 2>&1 >/dev/null)"; then
    [[ -z "$said" ]] || printf '%s\n' "$said" >&2
    return 0
  fi
  RG_ERR="${said#"$name: "}"
  RG_ERR="${RG_ERR:-$name did not finish}"
  return 1
}

_rg_read_list() { # <NUL-separated file> ; fills _RG_LIST
  local item
  _RG_LIST=()
  while IFS= read -r -d '' item; do _RG_LIST+=("$item"); done <"$1"
}

rg_plan() { # <workdir>
  local wd="$1" lines
  RG_ERR="" RG_GROUPS=0 RG_LINES=0
  mkdir -p "$wd/lists" "$wd/answers" || { RG_ERR="the work directory cannot be written"; return 1; }
  _rg_node plan.js --chunks "$wd/chunks.json" --max-lines "$RG_MAX_LINES" --out "$wd/plan.json" || return 1
  _rg_node manifest.js --plan "$wd/plan.json" --format "$RG_FORMAT" --out "$wd/manifest.json" --lists "$wd/lists" \
    ${RG_PLAN_FILES[@]+"${RG_PLAN_FILES[@]}"} || return 1
  while IFS=$'\t' read -r _ _ _ lines; do
    RG_GROUPS=$(( RG_GROUPS + 1 )) RG_LINES=$(( RG_LINES + lines ))
  done <"$wd/lists/groups"
  _rg_read_list "$wd/lists/sent"; RG_SENT=( ${_RG_LIST[@]+"${_RG_LIST[@]}"} )
  _rg_read_list "$wd/lists/oversize"; RG_OVERSIZE=( ${_RG_LIST[@]+"${_RG_LIST[@]}"} )
}

# _rg_group <workdir> <id> <files> — one codex run, from the prompt to the reconciled answer.
_rg_group() {
  local wd="$1" id="$2" text rc=0 names line
  local log="$wd/answers/$id.jsonl" answer="$wd/answers/$id.txt" err="$wd/answers/$id.err"
  CXR_READ_LOG_OUT="$log"
  cxr_prepare "$REPO_ROOT" || { RG_ERR="$CXR_REASON" RG_KIND="${CXR_REASON%%:*}"; return 1; }
  text="$(node "$_RG_DIR/prompt.js" --manifest "$wd/manifest.json" --group "$id" ${RG_PRIOR:+--prior "$wd/prior"} 2>"$err")" \
    || { RG_ERR="$(<"$err")"; return 1; }
  rg_prompt "$text" >"$wd/prompt" || { RG_ERR="the prompt cannot be written"; return 1; }
  RG_ERR="$(cli_exec_guard_input_size "$wd/prompt" "$CODEX_INPUT_CHAR_LIMIT")" || return 1

  cxr_exec "$wd/prompt" "$answer" "$err" || rc=$?
  case $rc in
    0) ;;
    1) RG_ERR="$(codex_core_exit_reason "$CXR_EXIT" "$CXR_SECS" "$err")" RG_KIND="exit code $CXR_EXIT"; return 1 ;;
    *) RG_ERR="$CXR_REASON" RG_KIND="$CXR_KIND"; return 1 ;;
  esac
  while IFS= read -r line; do
    [[ $'\n'"$RG_SCOPE_LINES"$'\n' == *$'\n'"$line"$'\n'* ]] || RG_SCOPE_LINES+="${RG_SCOPE_LINES:+$'\n'}$line"
  done <<<"$CXR_SCOPE_LINES"
  cxr_cleanup

  _rg_node reconcile.js --manifest "$wd/manifest.json" --group "$id" --read-log "$log" --answer "$answer" --out "$wd/answers/$id.json" || return 1
  if (( $3 > 0 )) && grep -q '"returned":\[\]' "$wd/answers/$id.json"; then RG_ERR="no assigned diff was read"; return 1; fi
  names="$(sed -n 's/^{"kind":"served-plan","name":"\([^"]*\)".*/\1/p' "$log" | sort -u | paste -sd ' ' -)"
  [[ -z "$names" ]] || echo "review-groups: group $id/$RG_GROUPS: plan files read: $names" >&2
  _RG_PLAN_READS+="- group $id/$RG_GROUPS: ${names:-none}"$'\n'
  [[ -z "$RG_READ_LOG_OUT" ]] || cat -- "$log" >>"$RG_READ_LOG_OUT" || { RG_ERR="the read record cannot be written"; return 1; }
}

# _rg_add_plan_reads — the plan files each group read, inside the codex output block: the part of a round that is saved.
_rg_add_plan_reads() {
  local report end="<!-- end-codex-output -->"
  report="$(<"$RG_REPORT")" && [[ "$report" == *"$end" ]] || return 1
  printf '%s\n## Plan file reads\n%s%s\n' "${report%"$end"}" "$_RG_PLAN_READS" "$end" >"$RG_REPORT"
}

rg_run() { # <workdir>
  local wd="$1" id files chars started
  RG_ERR="" RG_KIND="" RG_SCOPE_LINES="" _RG_PLAN_READS=""
  RG_REPORT="$wd/report"
  CXR_REVIEW_MANIFEST="$wd/manifest.json"
  # Copied: Git Bash does not convert a path argument that holds a ";" for node.
  [[ -z "$RG_PRIOR" ]] || cat -- "$RG_PRIOR" >"$wd/prior" || { RG_ERR="the prior concerns cannot be read"; return 1; }
  [[ -z "$RG_READ_LOG_OUT" ]] || : >"$RG_READ_LOG_OUT" || { RG_ERR="the read record cannot be written"; return 1; }

  # fd 3: codex and the parts read their own stdin.
  while IFS=$'\t' read -r -u 3 id files chars _; do
    started=$SECONDS
    echo "review-groups: group $id/$RG_GROUPS: start, $files file(s), $chars characters of diff" >&2
    if ! _rg_group "$wd" "$id" "$files"; then
      cxr_cleanup
      RG_ERR="group $id/$RG_GROUPS: $RG_ERR"
      echo "review-groups: $RG_ERR" >&2
      return 1
    fi
    echo "review-groups: group $id/$RG_GROUPS: done in $(( SECONDS - started ))s" >&2
  done 3<"$wd/lists/groups"

  _rg_node merge.js --manifest "$wd/manifest.json" --answers "$wd/answers" --format "$RG_FORMAT" --out "$RG_REPORT" || return 1
  _rg_add_plan_reads || { RG_ERR="the plan file reads cannot be added to the report"; return 1; }
  _rg_node settle.js --manifest "$wd/manifest.json" --answers "$wd/answers" --lists "$wd/lists" \
    ${RG_TARGETS:+--targets "$RG_TARGETS" --read-log "$RG_READ_LOG_OUT"} || return 1
  _rg_read_list "$wd/lists/returned"; RG_RETURNED=( ${_RG_LIST[@]+"${_RG_LIST[@]}"} )
  _rg_read_list "$wd/lists/unserved"; RG_UNSERVED=( ${_RG_LIST[@]+"${_RG_LIST[@]}"} )
  _rg_read_list "$wd/lists/dropped"; RG_DROPPED=( ${_RG_LIST[@]+"${_RG_LIST[@]}"} )
}

# rg_print_dropped — the TRUNCATED lines for RG_RETURNED and RG_DROPPED; nothing when no file was dropped.
rg_print_dropped() {
  (( ${#RG_DROPPED[@]} > 0 )) || return 0
  echo "## Codex Review Scope: TRUNCATED — ${#RG_RETURNED[@]}/$(( ${#RG_RETURNED[@]} + ${#RG_DROPPED[@]} )) changed files were reviewed. Coverage is INCOMPLETE — a \"nothing concerning\" verdict is unverified beyond them."
  echo "Reviewed (${#RG_RETURNED[@]}): $(cp_format_paths 20 ${RG_RETURNED[@]+"${RG_RETURNED[@]}"})"
  echo "Dropped (${#RG_DROPPED[@]}): $(cp_format_paths 20 "${RG_DROPPED[@]}")"
  (( ${#RG_OVERSIZE[@]} == 0 )) || echo "oversize: $(cp_format_paths 20 "${RG_OVERSIZE[@]}")"
  (( ${#RG_UNSERVED[@]} == 0 )) || echo "unserved: $(cp_format_paths 20 "${RG_UNSERVED[@]}")"
}
