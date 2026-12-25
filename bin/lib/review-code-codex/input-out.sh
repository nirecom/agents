#!/usr/bin/env bash
# bin/lib/review-code-codex/input-out.sh — the --input-out file of bin/review-code-codex (sourced, not
# executed): the diff the codex prompt would carry, as the input of the security-code fallback reviewer
# (#2929 Step 12). Reads the CP_* globals and SCOPE_WARNING; needs cp_format_paths. Unlike the prompt it
# names the withheld paths, because the fallback reviewer can Read the working tree itself.

# rcc_write_input <file> — returns 1 when the file cannot be written.
rcc_write_input() {
  local text="Review only the changes below; merge-incoming changes are left out."$'\n\n'
  if [[ -n "$SCOPE_WARNING" ]]; then
    text+="$SCOPE_WARNING"
    [[ -n "$CP_PARTIAL" ]] &&
      text+="Partially shown (cut at the budget): $(cp_format_paths 1 "$CP_PARTIAL")"$'\n'
    (( ${#CP_DROPPED[@]} > 0 )) &&
      text+="Dropped, not shown (${#CP_DROPPED[@]}): $(cp_format_paths 20 "${CP_DROPPED[@]}")"$'\n'
    text+=$'\n'
  fi
  (( ${#CP_WITHHELD[@]} > 0 )) &&
    text+="Content not shown (credential-shaped path or untracked symlink), do not Read: $(cp_format_paths 20 "${CP_WITHHELD[@]}")"$'\n\n'
  printf '%s%s\n' "$text" "${CP_DIFF:-(no change to show)}" 2>/dev/null >"$1"
}
