#!/usr/bin/env bash
# bin/sweep-issues/verify-candidate.sh — field verification for ONE tier-2 survivor.
# Usage: verify-candidate.sh --issue N --tokens <csv> [--moves FILE] [--repo-root <dir>] [--timeout-seconds N] [--dry-run] [--apply]
# EVIDENCE ONLY, never a verdict; the issue body's claims are never input.
# Channels: EVIDENCE-PATH — the state of each token in the moved-paths TSV of --moves;
# EVIDENCE-GREP — git grep -F of its basename and derived identifier; the EVIDENCE-* lines of
# run-evidence-test.sh for a tests/ token, which alone decides whether that file may run.
# SECURITY: --tokens derives from attacker-authored text, so the token grammar is re-applied here.
# Exits 0 except on a usage error: a failing verification is evidence, not an error.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# shellcheck source=../lib/sweep-write-mode.sh
source "$BIN_DIR/lib/sweep-write-mode.sh"
sweep_write_mode_init

ISSUE=""
TOKENS=""
MOVES=""
REPO_ROOT="$PWD"
TIMEOUT_SECONDS=120

usage() {
  cat <<'EOF'
Usage: bin/sweep-issues/verify-candidate.sh --issue N --tokens <csv> --moves <file>
                                            [--repo-root <dir>] [--timeout-seconds N]

Emits EVIDENCE-* lines for one tier-2 survivor. No verdict, no writes, exit 0.
--moves is the TSV of moved-paths.js; it may be left out only when --tokens is empty.
EOF
  sweep_write_mode_usage_lines
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --issue) ISSUE="${2:?--issue requires an argument}"; shift 2 ;;
    --tokens) [[ $# -ge 2 ]] || { echo "ERROR: $1 needs a value" >&2; exit 2; }; TOKENS="${2:-}"; shift 2 ;;
    --moves) [[ -n "${2:-}" ]] || { echo "ERROR: $1 needs a value" >&2; exit 2; }; MOVES="$2"; shift 2 ;;
    --repo-root) REPO_ROOT="${2:?--repo-root requires an argument}"; shift 2 ;;
    --timeout-seconds) TIMEOUT_SECONDS="${2:?--timeout-seconds requires an argument}"; shift 2 ;;
    --dry-run) sweep_write_mode_dry_run; shift ;;
    --apply) sweep_write_mode_apply; shift ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'ERROR: unknown argument: %s\n' "$1" >&2; exit 2 ;;
  esac
done

: "${ISSUE:?--issue N is required}"

if [[ ! "$ISSUE" =~ ^[0-9]+$ ]]; then
  printf 'ERROR: --issue must be a positive integer, got: %s\n' "$ISSUE" >&2
  exit 2
fi
if [[ -n "$TOKENS" && ! -r "$MOVES" ]]; then
  printf 'ERROR: --tokens needs a readable --moves file, got: %s\n' "${MOVES:-none}" >&2
  exit 2
fi

printf 'EVIDENCE-ISSUE: issue=%s tokens=%s\n' "$ISSUE" "${TOKENS:--}"

if [[ -z "$TOKENS" ]]; then
  printf 'EVIDENCE-NOTE: issue=%s no path tokens to verify\n' "$ISSUE"
  exit 0
fi

# Re-apply the token grammar at this consumer. SSOT: scan-stale-paths.js.
safe_tokens=()
while IFS=$'\t' read -r verdict token reason; do
  [[ -z "${verdict// /}" ]] && continue
  if [[ "$verdict" == "accept" ]]; then
    safe_tokens+=("$token")
  else
    printf 'EVIDENCE-REJECT: issue=%s token=%s reason=%s\n' \
      "$ISSUE" "$token" "${reason:-invalid}"
  fi
done < <(node "$SCRIPT_DIR/scan-stale-paths.js" --check-tokens "$TOKENS" || true)

if [[ ${#safe_tokens[@]} -eq 0 ]]; then
  printf 'EVIDENCE-NOTE: issue=%s no usable path tokens after validation\n' "$ISSUE"
  exit 0
fi

# path_state <token> — "state=<word> target=<path|->"; a token the TSV does not list is unknown.
path_state() {
  awk -F'\t' -v token="$1" '
    !/^#/ && $1 == token { state = $2; target = $3; exit }
    END { printf "state=%s target=%s", (state == "" ? "unknown" : state), (target == "" ? "-" : target) }
  ' "$MOVES"
}

run_args=(--repo-root "$REPO_ROOT" --issue "$ISSUE" --timeout-seconds "$TIMEOUT_SECONDS")
[[ "$DRY_RUN" == "1" ]] && run_args+=(--dry-run)

for token in "${safe_tokens[@]}"; do
  printf 'EVIDENCE-PATH: issue=%s token=%s %s\n' "$ISSUE" "$token" "$(path_state "$token")"

  # grep for the basename and for the identifier derived from it.
  base="${token##*/}"
  ident="${base%.*}"
  for needle in "$base" "$ident"; do
    [[ -z "$needle" ]] && continue
    hits="$(git -C "$REPO_ROOT" grep -n -F -- "$needle" 2>/dev/null | head -20 || true)"
    if [[ -z "$hits" ]]; then
      printf 'EVIDENCE-GREP: issue=%s needle=%s hits=0\n' "$ISSUE" "$needle"
    else
      while IFS= read -r line; do
        printf 'EVIDENCE-GREP: issue=%s needle=%s %s\n' "$ISSUE" "$needle" "$line"
      done <<< "$hits"
    fi
  done

  if [[ "$token" == tests/* ]]; then
    run_rc=0
    bash "$SCRIPT_DIR/run-evidence-test.sh" --test "$token" "${run_args[@]}" || run_rc=$?
    [[ "$run_rc" -ne 2 ]] || exit 2
  fi
done

exit 0
