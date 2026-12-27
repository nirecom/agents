#!/usr/bin/env bash
# Review criteria + severity definition emitter (#2814), sourced by lib/codex-core.sh.
# Both the codex path and bin/review-criteria-block (CC reviewers) call
# codex_core_review_criteria_block, so the two paths receive byte-equal text.

# _codex_core_strip_markers <file> <keep_code_review>
# Prints <file> with CRs removed, every <!-- example --> … <!-- /example --> block dropped, and
# every <!-- code-review-only --> … <!-- /code-review-only --> block dropped unless
# keep_code_review is 1 (its body kept). Marker lines never print. A nested, unmatched, or
# unclosed marker prints nothing and returns 1, so a malformed file never leaks into a prompt.
_codex_core_strip_markers() {
  awk -v keep="$2" '
    { sub(/\r$/, "") }
    $0 == "<!-- example -->" || $0 == "<!-- code-review-only -->" {
      if (blk != "") { bad = 1; exit }
      blk = ($0 == "<!-- example -->") ? "ex" : "cr"; next
    }
    $0 == "<!-- /example -->" || $0 == "<!-- /code-review-only -->" {
      if (blk != (($0 == "<!-- /example -->") ? "ex" : "cr")) { bad = 1; exit }
      blk = ""; next
    }
    blk == "" || (blk == "cr" && keep == "1") { buf = buf $0 "\n" }
    END { if (bad || blk != "") exit 1; printf "%s", buf }
  ' "$1"
}

# _codex_core_strip_examples <file> — the default delivery (code-review-only section dropped).
_codex_core_strip_examples() {
  _codex_core_strip_markers "$1" 0
}

# _codex_core_criteria_readable <file> — rc 0, or one stderr line and return 1.
_codex_core_criteria_readable() {
  [[ -f "$1" && -r "$1" ]] && return 0
  printf 'codex_core_review_criteria_block: file unreadable: %s\n' "$1" >&2
  return 1
}

# _codex_core_prompt_body <file>
# Echoes <file> without CRs and its leading YAML frontmatter, or one stderr line and return 1
# (an unclosed frontmatter or an empty body included).
_codex_core_prompt_body() {
  _codex_core_criteria_readable "$1" || return 1
  awk '
    { sub(/\r$/, "") }
    NR == 1 && $0 == "---" { fm = 1; next }
    fm { if ($0 == "---") fm = 0; next }
    { if ($0 != "") seen = 1; print }
    END { exit (fm || !seen) }
  ' "$1" && return 0
  printf 'codex_core_review_criteria_block: malformed frontmatter or empty body: %s\n' "$1" >&2
  return 1
}

# _codex_core_criteria_body <file> [keep_code_review]
# Echoes the stripped body of <file>, or one stderr line and return 1.
_codex_core_criteria_body() {
  local f="$1" keep="${2:-0}" body
  _codex_core_criteria_readable "$f" || return 1
  # The trailing x keeps the body's final newline through command substitution.
  if ! body="$(_codex_core_strip_markers "$f" "$keep" && printf x)"; then
    printf 'codex_core_review_criteria_block: malformed marker block: %s\n' "$f" >&2
    return 1
  fi
  printf '%s' "${body%x}"
}

# codex_core_review_criteria_section <heading>
# Prints the lines between `## <heading>` and the next `## ` heading of the marker-stripped
# review-criteria.md (leading and trailing blank lines dropped). A missing or blank section returns 1 with one
# stderr line, so a caller never delivers an empty bar.
codex_core_review_criteria_section() {
  local heading="$1" _dir body sect
  _dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
  body="$(_codex_core_criteria_body "$_dir/../../skills/_shared/review-criteria.md")" || return 1
  sect="$(printf '%s\n' "$body" | awk -v h="## $heading" '
    f && /^## / { exit }
    f && !s && /^[[:space:]]*$/ { next }
    f { s = 1; print }
    $0 == h { f = 1 }
  ')"
  if [[ -z "${sect//[[:space:]]/}" ]]; then
    printf 'codex_core_review_criteria_section: section missing or empty: %s\n' "$heading" >&2
    return 1
  fi
  printf '%s\n' "$sect"
}

# codex_core_sha12 — the first 12 hex of the sha256 of stdin (#2020 criteria hash).
codex_core_sha12() {
  local h
  if command -v sha256sum >/dev/null 2>&1; then h="$(sha256sum)"; else h="$(shasum -a 256)"; fi
  printf '%s\n' "${h:0:12}"
}

# _codex_core_boundary_version <block> — the first `Version: v<N>` line after `## Threat boundary`
# (#2020 boundary version), else `unknown`.
_codex_core_boundary_version() {
  local v
  v="$(printf '%s\n' "$1" | awk '$0 == "## Threat boundary" { f = 1; next } f && /^Version: v[0-9]+$/ { print $2; exit }')"
  printf '%s\n' "${v:-unknown}"
}

# codex_core_review_criteria_block [project-root] [format]
# Echoes the REVIEW CRITERIA, SEVERITY DEFINITION and PROMPT CRITERIA (rules/prompt.md) blocks,
# then (root given) the PROJECT NFR block. Only format security-code keeps the code-review-only
# section. Returns 1 when any source is unreadable or malformed, or when the PROJECT NFR could not be read (a review without it would judge the boundary without the NFR).
# With REVIEW_CRITERIA_HASH_OUT set, also writes to that file codex_core_sha12 of the output
# (line 1), the boundary version (line 2) and whether a PROJECT NFR block was delivered
# (line 3: nfr:present | nfr:absent).
codex_core_review_criteria_block() {
  local root="${1:-}" keep=0 _dir crit sev prompt_crit nfr="x" out
  [[ "${2:-}" == "security-code" ]] && keep=1
  _dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
  crit="$(_codex_core_criteria_body "$_dir/../../skills/_shared/review-criteria.md" "$keep" && printf x)" || return 1
  sev="$(_codex_core_criteria_body "$_dir/../../skills/_shared/severity.md" && printf x)" || return 1
  prompt_crit="$(_codex_core_prompt_body "$_dir/../../rules/prompt.md" && printf x)" || return 1
  if [[ -n "$root" ]] && ! nfr="$(_codex_core_project_nfr_fetch "$root" && printf x)"; then
    printf 'codex_core_review_criteria_block: PROJECT_NFR could not be read under %s\n' "$root" >&2
    return 1
  fi
  out="$(printf '[REVIEW CRITERIA START]\n%s[REVIEW CRITERIA END]\n\n[SEVERITY DEFINITION START]\n%s[SEVERITY DEFINITION END]\n\n[PROMPT CRITERIA START]\n%s[PROMPT CRITERIA END]\n\n%sx' \
    "${crit%x}" "${sev%x}" "${prompt_crit%x}" "${nfr%x}")"
  out="${out%x}"
  printf '%s' "$out"
  if [[ -n "${REVIEW_CRITERIA_HASH_OUT:-}" ]]; then
    { printf '%s' "$out" | codex_core_sha12; _codex_core_boundary_version "$out"
      if [[ -n "${nfr%x}" ]]; then printf 'nfr:present\n'; else printf 'nfr:absent\n'; fi; } \
      > "$REVIEW_CRITERIA_HASH_OUT" 2>/dev/null || true
  fi
  return 0
}
