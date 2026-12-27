#!/usr/bin/env bash
# bin/lib/review-code-codex/input-out.sh — the --input-out file of bin/review-code-codex (sourced, not
# executed): every diff chunk that is not oversize, in one piece and without groups, as the input of the
# security-code fallback reviewer (#2929 Step 12, #3337). Reads CP_WITHHELD, RG_OVERSIZE and SCOPE_WARNING;
# needs cp_format_paths. Unlike the codex prompt it names the withheld paths, because the fallback reviewer
# can Read the working tree itself.

# rcc_write_input <workdir> <file> — returns 1 when the file cannot be written.
rcc_write_input() {
  local chunk has_change=0
  {
    printf 'Review only the changes below; merge-incoming changes are left out.\n\n'
    if [[ -n "$SCOPE_WARNING" ]]; then
      printf '%s' "$SCOPE_WARNING"
      (( ${#RG_OVERSIZE[@]} > 0 )) &&
        printf 'Dropped, not shown (%s): %s\n' "${#RG_OVERSIZE[@]}" "$(cp_format_paths 20 "${RG_OVERSIZE[@]}")"
      printf '\n'
    fi
    (( ${#CP_WITHHELD[@]} > 0 )) &&
      printf 'Content not shown (credential-shaped path or untracked symlink), do not Read: %s\n\n' "$(cp_format_paths 20 "${CP_WITHHELD[@]}")"
    while IFS= read -r -d '' chunk; do
      [[ -s "$chunk" ]] || continue
      has_change=1
      cat -- "$chunk" || return 1
    done <"$1/lists/chunks"
    (( has_change )) || printf '(no change to show)\n'
  } 2>/dev/null >"$2"
}
