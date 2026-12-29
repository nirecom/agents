#!/usr/bin/env bash
# bin/lib/review-code-codex/input-out.sh — the part every group input of --group-inputs-out shares (sourced, not
# executed): what the diffs leave out (#2929 Step 12, #3373). fallback-plan.js adds the diffs of each group.
# Reads CP_WITHHELD, RG_OVERSIZE and SCOPE_WARNING; needs cp_format_paths. Unlike the codex prompt it names the
# withheld paths, because the fallback reviewer can Read the working tree itself.

# rcc_write_common <workdir> — writes <workdir>/common.md; returns 1 when it cannot be written.
rcc_write_common() {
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
      if [[ -s "$chunk" ]]; then has_change=1; break; fi
    done <"$1/lists/chunks" || return 1
    (( has_change )) || printf '(no change to show)\n'
  } 2>/dev/null >"$1/common.md"
}
