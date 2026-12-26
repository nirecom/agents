#!/usr/bin/env bash
# bin/sweep-issues.sh — the entry of /sweep-issues (#2708): lists the open issues, scans tier 1 and
# tier 2, and hands both to `pipeline.js begin`, which prints the next ACTION=. It writes nothing to
# GitHub: only sweep-issues/close-batch.sh does, after an approval (its header owns the axis table).
# Issues come from --repo, the state of a path from the checkout of --repo-root.
# Exit: 0; 1 when a sub-step failed (sweep-issues/summary.sh owns it); 2 on a usage error.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SI_DIR="$SCRIPT_DIR/sweep-issues"

# shellcheck source=lib/sweep-write-mode.sh
source "$SCRIPT_DIR/lib/sweep-write-mode.sh"
sweep_write_mode_init
# shellcheck source=lib/sweep-band-loop.sh
source "$SCRIPT_DIR/lib/sweep-band-loop.sh"
# shellcheck source=lib/native-path.sh
source "$SCRIPT_DIR/lib/native-path.sh"
# shellcheck source=./sweep-issues/summary.sh
source "$SI_DIR/summary.sh"

# The --limit of list-band.sh: a list this long may have been cut off.
LIST_LIMIT=1000

# shellcheck disable=SC2034  # read by summary.sh
CI_MODE=0
BAND_SIZE=100
BAND_INDEX=0
ALL_BANDS=1
MAX_BANDS=0
REPO=""
REPO_ROOT=""
STORE_DIR=""
BEGIN_FLAGS=()

scanned=0
tier2_count=0
tier1_count=0
tier1_pending=0
errors=0
bands_swept=0
total_bands=0

usage() {
  cat <<'EOF'
Usage: bin/sweep-issues.sh [--light] [--survey-only] [--deep-count N] [--dry-run]
                           [--repo OWNER/REPO] [--repo-root DIR] [--store-dir ABS]
                           [--band-size N] [--band-index K] [--max-bands N] [--ci-mode]

Normally invoked as /sweep-issues, which forwards these flags verbatim.

  --light               Skip the survey that reads the issue texts; go straight
                        to the approval of the candidates already found.
  --survey-only         Stop after the survey; ask for no approval.
  --deep-count N        Issues to verify in depth in one run (default 60).
                        An integer of 2 or more.
  --store-dir ABS       Base directory of the candidate store, as an absolute
                        path. For trials and tests.
  --repo OWNER/REPO     Target repository (default: resolved via `gh repo view`).
  --repo-root DIR       Checkout that paths are looked up in. Required when --repo
                        names a repository other than the working tree (default:
                        the working tree).
  --band-size N         Issues per band of the tier-2 scan (default 100).
  --band-index K        Zero-based band to scan; when omitted all bands are swept.
  --max-bands N         Cap the all-bands scan at the first N bands and warn
                        that coverage is bounded (no-op in single-band mode).
  --ci-mode             Emit a one-line JSON summary instead of prose.
EOF
  sweep_write_mode_usage_lines
  cat <<'EOF'

Tiers:
  tier 1  meta parents whose sub-issues are all closed. Closed only with your
          approval.
  tier 2  issues whose referenced tests/*.sh paths and other repository paths
          are all gone. Listed on every run, and surveyed first.
EOF
}

usage_error() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 2
}

action_done() { printf 'ACTION=done\nREASON=%s\n' "$1"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --deep|--verify-candidates|--decisions)
      usage_error "$1 was removed; the semantic sweep now runs without any option" ;;
    --light|--survey-only) BEGIN_FLAGS+=("$1"); shift ;;
    --deep-count)
      [[ "${2:-}" =~ ^([2-9]|[1-9][0-9]+)$ ]] \
        || usage_error "--deep-count must be an integer of 2 or more: one slot for issues repeatedly not reached, one for the other issues"
      BEGIN_FLAGS+=("$1" "$2")
      shift 2 ;;
    --dry-run) sweep_write_mode_dry_run; shift ;;
    --apply) sweep_write_mode_apply; shift ;;
    --ci-mode)
      # shellcheck disable=SC2034  # read by summary.sh
      CI_MODE=1
      shift ;;
    --band-size|--band-index|--max-bands|--repo|--repo-root|--store-dir)
      [[ -n "${2:-}" ]] || usage_error "$1 requires an argument"
      case "$1" in
        --band-size) BAND_SIZE="$2" ;;
        --band-index) BAND_INDEX="$2"; ALL_BANDS=0 ;;
        --max-bands) MAX_BANDS="$2" ;;
        --repo) REPO="$2" ;;
        --repo-root) REPO_ROOT="$2" ;;
        --store-dir) STORE_DIR="$2" ;;
      esac
      shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage_error "unknown argument: $1" ;;
  esac
done

[[ "$BAND_SIZE" =~ ^[1-9][0-9]*$ ]] || usage_error "--band-size must be a positive integer without leading zeros"
[[ "$BAND_INDEX" =~ ^(0|[1-9][0-9]*)$ ]] || usage_error "--band-index must be a non-negative integer"
[[ "$MAX_BANDS" =~ ^(0|[1-9][0-9]*)$ ]] || usage_error "--max-bands must be a positive integer"
if [[ -n "$STORE_DIR" ]]; then
  [[ "$STORE_DIR" =~ ^(/|[A-Za-z]:[/\\]) ]] || usage_error "--store-dir must be an absolute path: $STORE_DIR"
fi
if [[ "$MAX_BANDS" -gt 0 && "$ALL_BANDS" -eq 0 ]]; then
  printf 'WARNING: --max-bands has no effect in single-band mode (explicit --band-index)\n' >&2
fi

ROOT_GIVEN="$REPO_ROOT"
if [[ -n "$ROOT_GIVEN" ]]; then
  [[ -d "$ROOT_GIVEN" ]] || usage_error "--repo-root is not a directory: $ROOT_GIVEN"
  cd "$ROOT_GIVEN"
fi
REPO_ROOT="$(native_path "$PWD")"

# ─── Environment guards: never fail a cron run over a non-GitHub checkout ────

skip_run() {
  printf 'INFO: %s; sweep-issues skipped\n' "$1"
  action_done skipped
  exit 0
}

# repo_of_checkout — OWNER/REPO of the current directory, or nothing when gh cannot tell.
repo_of_checkout() {
  gh repo view --json nameWithOwner 2>/dev/null | node -e '
try { process.stdout.write(JSON.parse(require("fs").readFileSync(0, "utf8")).nameWithOwner || ""); } catch {}
' || true
}

lower() { tr '[:upper:]' '[:lower:]' <<< "$1"; }

if [[ -x "$SCRIPT_DIR/is-github-dotcom-remote" ]] && ! "$SCRIPT_DIR/is-github-dotcom-remote" >/dev/null 2>&1; then
  skip_run "not a GitHub.com remote"
fi
command -v gh >/dev/null 2>&1 || skip_run "gh CLI not found"

if [[ -z "$REPO" ]]; then
  REPO="$(repo_of_checkout)"
  [[ -n "$REPO" ]] || skip_run "could not resolve a repository (pass --repo OWNER/REPO)"
elif [[ -z "$ROOT_GIVEN" ]]; then
  # An empty answer is not a proven mismatch and is let through.
  checkout_repo="$(repo_of_checkout)"
  if [[ -n "$checkout_repo" && "$(lower "$checkout_repo")" != "$(lower "$REPO")" ]]; then
    printf 'ERROR: --repo %s does not match the working tree repository (%s).\n' "$REPO" "$checkout_repo" >&2
    printf '       Path staleness would be probed against %s, so the verdicts would be meaningless.\n' "$checkout_repo" >&2
    printf '       Pass --repo-root <dir> naming a checkout of %s, or run from inside it.\n' "$REPO" >&2
    exit 2
  fi
fi

# ─── The full issue list and the state of every path it names ────────────────

if [[ "$ALL_BANDS" -eq 1 ]]; then
  printf '# sweep-issues (scan) — repo=%s all-bands band-size=%s\n' "$REPO" "$BAND_SIZE"
else
  printf '# sweep-issues (scan) — repo=%s band=%s/%s\n' "$REPO" "$BAND_INDEX" "$BAND_SIZE"
fi

WORK_DIR="$(native_path "$(mktemp -d)")"
trap 'rm -rf "$WORK_DIR"' EXIT
ISSUES="$WORK_DIR/issues.json"
MOVES="$WORK_DIR/moves.tsv"
TIER1="$WORK_DIR/tier1.tsv"
TIER2="$WORK_DIR/tier2.tsv"
: > "$TIER2"

# sub_step_failed <message> — reported and counted; the run goes on and exits 1.
sub_step_failed() {
  printf 'ERROR: %s\n' "$1" >&2
  errors=$(( errors + 1 ))
}

# band_failed <message> — the backlog is unknown, so nothing may be handed to pipeline.js.
band_failed() {
  sub_step_failed "$1"
  action_done band-failed
  emit_scan_summary
}

open_count="$("$SI_DIR/list-band.sh" --repo "$REPO" --count --snapshot-out "$ISSUES")" \
  || band_failed "snapshot fetch failed (list-band.sh exit $?); nothing was surveyed"
if [[ "$open_count" -ge "$LIST_LIMIT" ]]; then
  if node "$SI_DIR/issue-snapshot.js" --repo "$REPO" --out "$WORK_DIR/all-issues.json"; then
    ISSUES="$WORK_DIR/all-issues.json"
    open_count="$("$SI_DIR/list-band.sh" --repo "$REPO" --count --snapshot-in "$ISSUES")" \
      || band_failed "snapshot could not be read back (list-band.sh exit $?); nothing was surveyed"
  else
    sub_step_failed "the full issue list could not be fetched (issue-snapshot.js); only tier 1 is kept"
    BEGIN_FLAGS+=(--list-incomplete)
  fi
fi

# An empty TSV leaves every path `unknown`, which proposes nothing.
if ! node "$SI_DIR/moved-paths.js" --repo-root "$REPO_ROOT" --issues "$ISSUES" > "$MOVES"; then
  sub_step_failed "the state of the paths is unknown (moved-paths.js); tier 2 candidates are incomplete"
  : > "$MOVES"
fi

# ─── Tier 2, band by band ────────────────────────────────────────────────────

scan_one_band() {
  local band_json count number status tokens
  band_json="$("$SI_DIR/list-band.sh" --repo "$REPO" --band-size "$BAND_SIZE" --band-index "$1" --snapshot-in "$ISSUES")" \
    || band_failed "band fetch/validation failed (list-band.sh exit $?); nothing was surveyed"
  count="$(node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(0, "utf8")).length))' <<< "$band_json")"
  scanned=$(( scanned + count ))

  if ! node "$SI_DIR/scan-stale-paths.js" --moves "$MOVES" <<< "$band_json" > "$WORK_DIR/band.tsv"; then
    sub_step_failed "stale-path scan failed (scan-stale-paths.js); tier 2 candidates are incomplete"
    return 0
  fi
  while IFS=$'\t' read -r number status _ _ tokens; do
    if [[ "$status" == "stale" ]]; then
      printf 'TIER2-CANDIDATE: issue=%s tokens=%s class=undetermined\n' "$number" "$tokens"
      tier2_count=$(( tier2_count + 1 ))
    else
      printf 'TIER2-UNDETERMINED: issue=%s tokens=%s reason=history-incomplete\n' "$number" "$tokens"
    fi
  done < "$WORK_DIR/band.tsv"
  cat "$WORK_DIR/band.tsv" >> "$TIER2"
}

bands=("$BAND_INDEX")
total_bands=1
if [[ "$ALL_BANDS" -eq 1 ]]; then
  bands=()
  while IFS= read -r idx; do bands+=("$idx"); done < <(sweep_band_indices "$open_count" "$BAND_SIZE")
  total_bands="${#bands[@]}"
  if [[ "$MAX_BANDS" -gt 0 && "$total_bands" -gt "$MAX_BANDS" ]]; then
    printf 'WARNING: --max-bands=%s applied; scanning %s of %s bands — coverage is bounded, remaining bands NOT swept\n' \
      "$MAX_BANDS" "$MAX_BANDS" "$total_bands" >&2
    bands=("${bands[@]:0:$MAX_BANDS}")
  fi
fi
for idx in ${bands[@]+"${bands[@]}"}; do
  [[ "$ALL_BANDS" -eq 0 ]] || printf '# band=%s/%s\n' "$idx" "$BAND_SIZE"
  scan_one_band "$idx"
  bands_swept=$(( bands_swept + 1 ))
done

# ─── Tier 1 ──────────────────────────────────────────────────────────────────

if ! "$SI_DIR/meta-parent-scan.sh" --repo "$REPO" > "$TIER1"; then
  sub_step_failed "meta-parent scan failed (meta-parent-scan.sh); tier 1 was not evaluated"
  : > "$TIER1"
fi
while IFS=$'\t' read -r number verdict open title; do
  printf 'TIER1-META: issue=%s verdict=%s open=%s title=%s\n' "$number" "$verdict" "${open:--}" "$title"
  [[ "$verdict" != "all-closed" ]] || tier1_count=$(( tier1_count + 1 ))
done < "$TIER1"

# ─── Hand over ───────────────────────────────────────────────────────────────

begin_args=(--repo "$REPO" --repo-root "$REPO_ROOT" --session "${CLAUDE_CODE_SESSION_ID:--}")
[[ -z "$STORE_DIR" ]] || begin_args+=(--store-dir "$(native_path "$STORE_DIR")")
begin_args+=(--issues "$ISSUES" --moves "$MOVES" --tier1 "$TIER1" --tier2 "$TIER2")
[[ "$DRY_RUN" -eq 0 ]] || begin_args+=(--dry-run)

begin_rc=0
begin_out="$(node "$SI_DIR/pipeline.js" begin "${begin_args[@]}" ${BEGIN_FLAGS[@]+"${BEGIN_FLAGS[@]}"})" || begin_rc=$?
[[ -z "$begin_out" ]] || printf '%s\n' "$begin_out"
while IFS= read -r line; do
  # shellcheck disable=SC2034  # read by summary.sh
  [[ "$line" != TIER1_SAVED=* ]] || tier1_pending="${line#TIER1_SAVED=}"
done <<< "$begin_out"
if [[ "$begin_rc" -ne 0 ]]; then
  sub_step_failed "pipeline.js begin exited $begin_rc"
  grep -q '^ACTION=' <<< "$begin_out" || action_done begin-failed
fi

emit_scan_summary
