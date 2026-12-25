#!/usr/bin/env bash
# bin/select-tests.sh
# Tests: bin/select-tests.sh
# Tags: test-selection, pr-scoped, stem-match
# Tier 1 test selector: stem-based only (no frontmatter — Tier 2 — and no tests/_archive/ entries).
# Usage: --auto (bin/resolve-merge-base.sh) | <merge-base-ref>, cwd in the target repo: the diff and
# the test dirs come from its git toplevel and .agents.json (#2473); only library code is this checkout's.
# Output: absolute test paths under that toplevel (may be empty), exit 0. Exit 1 missing arg/git error;
# 4 (--auto) merge-base untrustworthy, or registry/settings reader unreadable; 6 the target's tests
# section missing or malformed (/migrate guidance, as tests/run-all.sh). 4 and 6 select nothing: empty
# reads as all-green. base IS HEAD (#1779) → select from the working tree, stderr note; errors exit 1.

set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: bin/select-tests.sh --auto | bin/select-tests.sh <merge-base-ref>" >&2
  exit 1
fi

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Settings are judged before any merge-base path, so a repo without a usable .agents.json is told
# to /migrate instead of getting an empty (all-green) selection — never the legacy categories.
if ! target_top="$(git rev-parse --show-toplevel 2>/dev/null)" || [[ -z "$target_top" ]]; then
  echo "[select-tests] not inside a git work tree; test selection aborted." >&2
  exit 1
fi
# `cd && pwd` keeps the path spelling the selector has always printed (the MSYS drive form on Git Bash).
TARGET_ROOT="$(cd "$target_top" && pwd)"
# shellcheck source=bin/lib/repo-settings.sh
. "${SCRIPT_CHECKOUT_ROOT}/bin/lib/repo-settings.sh"
if ! rsf_load "${TARGET_ROOT}"; then
  echo "[select-tests] the repo settings reader could not run (bin/repo-settings); test selection aborted." >&2
  exit 4
fi
if [[ "${RSF_TESTS_STATE}" != ok ]]; then
  echo "[select-tests] ${TARGET_ROOT##*/} has no valid .agents.json tests section (${RSF_TESTS_STATE}); run /migrate to initialize it." >&2
  exit 6
fi
TEST_DIRS=()
while IFS= read -r _d; do
  [[ -n "${_d}" ]] && TEST_DIRS+=("${TARGET_ROOT}/${_d}")
done < <(rsf_test_dirs)

# Initialised for BOTH invocation forms: the positional form is defined as "the caller already
# resolved the range", so it never degrades, but it reaches the same reference below under `set -u`.
MB_ZERO_COMMIT=0

# --auto: ask bin/resolve-merge-base.sh instead of trusting whatever the caller computed.
# The resolver answers with a STATE as well as a base, and the states are not interchangeable —
# the whole point of #1638 is that "resolved" and "resolved to something implausible" used to
# be the same value here.
if [[ "$1" == "--auto" ]]; then
  resolver="${SCRIPT_CHECKOUT_ROOT}/bin/resolve-merge-base.sh"
  if [[ ! -r "$resolver" ]]; then
    # basename only — $resolver is rooted at $SCRIPT_CHECKOUT_ROOT, an absolute host filesystem path,
    # and this message reaches operator-visible output.
    echo "[select-tests] the merge-base resolver is missing at bin/$(basename "$resolver"); test selection aborted." >&2
    echo "[select-tests] this is a broken install, not an empty diff — reinstall, then re-run." >&2
    exit 4
  fi
  mb_out=""
  mb_rc=0
  mb_out=$(bash "$resolver" -C . --format kv 2>/dev/null) || mb_rc=$?

  # Exit 3 is the resolver reporting that there is NO base — a single-commit repository, say.
  # Nothing can be selected and nothing is broken, so this stays exit 0 with an empty selection.
  if [[ "$mb_rc" -eq 3 ]]; then
    echo "[select-tests] cannot resolve merge-base; empty selection" >&2
    exit 0
  fi
  # Any other non-zero is the resolver failing to answer (exit 2 = we called it wrongly).
  # Folding that into the empty-selection path would hide a caller defect forever.
  if [[ "$mb_rc" -ne 0 ]]; then
    echo "[select-tests] the merge-base resolver exited ${mb_rc}; test selection aborted." >&2
    echo "[select-tests] run: bin/resolve-merge-base.sh --explain   to see what it could not answer" >&2
    exit 4
  fi

  mb_state=""
  mb_base=""
  mb_warn=""
  mb_alt=""
  mb_detail=""
  mb_base_is_head=""
  while IFS='=' read -r mb_k mb_v; do
    [[ "$mb_v" == "-" || "$mb_v" == "none" ]] && mb_v=""
    case "$mb_k" in
      base)   mb_base="$mb_v" ;;
      state)  mb_state="$mb_v" ;;
      warn)   mb_warn="$mb_v" ;;
      alt_base) mb_alt="$mb_v" ;;
      detail) mb_detail="$mb_v" ;;
      base_is_head) mb_base_is_head="$mb_v" ;;
    esac
  done <<< "$mb_out"

  case "$mb_state" in
    RECORDED|RESOLVED)
      if [[ -z "$mb_base" ]]; then
        echo "## merge-base: ${mb_state} — the resolver reported no base; test selection aborted." >&2
        echo "[select-tests] run: bin/resolve-merge-base.sh --explain   then record the confirmed base with bin/workflow/record-merge-base-baseline" >&2
        exit 4
      fi
      MERGE_BASE="$mb_base"
      # #1779. Asked only in the two TRUSTWORTHY states: SUSPECT/FALLBACK abort below, and an
      # observation derived from a base we do not believe is not worth acting on.
      case "$mb_base_is_head" in
        true)  MB_ZERO_COMMIT=1 ;;
        false) : ;;
        *)
          # Absent (a resolver older than the fix, or a stub), or a value this parser does not
          # recognise. Neither is evidence of anything, and reading it as `false` would restore
          # the #1779 bug permanently and silently — so the one-line observation is made here
          # instead. Only the observation is duplicated; what to do about it stays in one place.
          _head_sha="$(git rev-parse --verify --quiet HEAD 2>/dev/null)" || _head_sha=""
          _base_sha="$(git rev-parse --verify --quiet "${MERGE_BASE}^{commit}" 2>/dev/null)" || _base_sha=""
          if [[ -n "$_head_sha" && "$_head_sha" == "$_base_sha" ]]; then
            MB_ZERO_COMMIT=1
            echo "[select-tests] note: the resolver did not report base_is_head; observed locally" >&2
          fi
          ;;
      esac
      ;;
    *)
      # SUSPECT, FALLBACK, and anything unrecognised. FALLBACK gets the same treatment as
      # SUSPECT deliberately: HEAD~1 is a guess about where a branch started, not an answer.
      echo "## merge-base: ${mb_state:-UNKNOWN} — ${mb_detail:-the resolved merge-base is not trustworthy}" >&2
      echo "[select-tests] merge-base is not trustworthy; test selection aborted." >&2
      echo "[select-tests] run: bin/resolve-merge-base.sh --explain   then record the confirmed base with bin/workflow/record-merge-base-baseline" >&2
      exit 4
      ;;
  esac

  # A warn is a NOTE, not an abort. The recorded base is still where the branch started;
  # aborting because HEAD moved since would refuse to select tests for every session that is
  # still committing — which is all of them.
  if [[ -n "$mb_warn" ]]; then
    echo "[select-tests] note: merge-base warn=${mb_warn} (alt base: ${mb_alt:-unknown}) — proceeding with ${MERGE_BASE}" >&2
  fi
else
  MERGE_BASE="$1"
  # Validate before use in any git command: an unvalidated leading '-' is parsed by git as
  # an option (argument injection), same class of issue bin/review-code-codex already guards
  # its --base ref against.
  if ! [[ "$MERGE_BASE" =~ ^[A-Za-z0-9._/-]+$ ]]; then
    echo "[select-tests] invalid merge-base ref (rejected to prevent injection): '${MERGE_BASE}'" >&2
    exit 1
  fi
fi

if [[ "$MB_ZERO_COMMIT" -eq 1 ]]; then
  echo "[select-tests] note: this branch has no commits yet (base == HEAD); selecting from the working tree" >&2
  # Each git call keeps the documented contract: a git failure is exit 1, never an empty
  # selection. `|| true` here would turn an unreadable working tree into "0 tests, all green",
  # and running both inside one `{ ...; } | sort -u` would lose the failure the same way.
  #
  # `--full-name -- :/` because `git ls-files` is cwd-relative and cwd-limited by default while
  # `git diff --name-only` is repo-root-relative over the whole tree; without it the two halves
  # would use different path spellings when the selector is invoked from a subdirectory.
  #
  # No union with `<base>...HEAD` is needed: base == HEAD makes that range empty by definition.
  tracked_changed=$(git diff HEAD --name-only 2>/dev/null) || exit 1
  untracked_changed=$(git ls-files --others --exclude-standard --full-name -- :/ 2>/dev/null) || exit 1
  # `sed '/^$/d'`: when either half is empty, `printf '%s\n'` still emits a blank line, and a
  # `changed` that is blank-but-not-empty would make the TL3 gate below fire on nothing.
  changed=$({ printf '%s\n' "$tracked_changed"; printf '%s\n' "$untracked_changed"; } | sed '/^$/d' | sort -u)
else
  changed=$(git diff --name-only "${MERGE_BASE}...HEAD" -- 2>/dev/null) || exit 1
fi

# shellcheck source=bin/lib/select-tests-stem.sh
. "${SCRIPT_CHECKOUT_ROOT}/bin/lib/select-tests-stem.sh"
stems=()
while IFS= read -r path; do
  [[ -z "${path}" ]] && continue
  sts_stems_of_path "${path}"
  [[ ${#STS_STEMS[@]} -gt 0 ]] && stems+=("${STS_STEMS[@]}")
done <<< "${changed}"

# Portable seen-set: temp file; compatible with bash 3.x (macOS default).
_seen=$(mktemp)
trap 'rm -f "$_seen"' EXIT

_emit_if_new() {
  local path="$1"
  grep -qxF "${path}" "${_seen}" 2>/dev/null && return
  echo "${path}"
  printf '%s\n' "${path}" >> "${_seen}"
}

# Test files are what the test-language registry's supported entries match, directly under the
# test dirs. Loaded lazily, so a docs-only diff never loads the registry. Unreadable is exit 4:
# an empty selection would read as all-green.
_REGISTRY_LOADED=0
_load_registry() {
  [[ "${_REGISTRY_LOADED}" -eq 1 ]] && return 0
  local lib="${SCRIPT_CHECKOUT_ROOT}/bin/lib/test-language-registry.sh"
  # shellcheck source=bin/lib/test-language-registry.sh
  if [[ ! -f "${lib}" ]] || ! . "${lib}" || ! tlr_load; then
    echo "[select-tests] the test language registry is not readable (bin/lib/test-language-registry.sh); test selection aborted." >&2
    exit 4
  fi
  _REGISTRY_LOADED=1
}
# A settings file may list thousands of categories with no dir yet: the builtin test skips them
# without a glob or subprocess each.
_list_tests() {
  local d
  for d in ${TEST_DIRS[@]+"${TEST_DIRS[@]}"}; do
    [[ -d "${d}" ]] || continue
    tlr_list_dir "${d}" supported
  done | sort
}

# Stem-match selection (skipped when the diff produced no stems, e.g. docs-only).
if [[ ${#stems[@]} -gt 0 ]]; then
  _load_registry
  while IFS= read -r test; do
    [[ -f "${test}" ]] || continue
    sts_name_key_into "${test}"
    for stem in "${stems[@]}"; do
      if sts_name_matches "${STS_KEY}" "${stem}"; then
        _emit_if_new "${test}"
        break
      fi
    done
  done < <(_list_tests)
fi

# RUN_TL3=on: append the TL3-* tests (real-environment tier) the diff could plausibly break:
# none for a docs-only or empty diff (#1689), else those bin/lib/tl3-relevance.js picks (#3333).
# The `changed` set from above is reused, so this applies equally to --auto and the positional
# form rather than only to the new path.
_tl3_wanted() {
  [[ -n "${changed}" ]] || return 1   # empty diff: nothing to break
  local helper="${SCRIPT_CHECKOUT_ROOT}/bin/is-docs-only" rc=0
  [[ -r "${helper}" ]] || return 0    # cannot ask: run it (see below)
  printf '%s\n' "${changed}" | bash "${helper}" || rc=$?
  case "${rc}" in
    0) return 1 ;;  # docs-only: no code path can regress
    2) return 1 ;;  # no paths to classify
    # exit 1 (not docs-only) and exit 3 (classifier unavailable) both run the tier. The two
    # errors are not symmetric: a needless TL3 run costs minutes, a skipped one ships a
    # regression — so anything we cannot rule out resolves toward running.
    *) return 0 ;;
  esac
}

# Candidates travel repo-relative: Git Bash and node spell the same absolute path differently.
_tl3_relevance_input() {
  local path
  while IFS= read -r path; do
    [[ -n "${path}" ]] && printf 'diff\t%s\n' "${path}"
  done <<< "${changed}"
  printf 'candidate\t%s\n' "${tl3_candidates[@]}"
}

if [[ -x "${SCRIPT_CHECKOUT_ROOT}/bin/get-config-var" ]]; then
  if ! "${SCRIPT_CHECKOUT_ROOT}/bin/get-config-var" --is-off RUN_TL3 off 2>/dev/null; then
    if _tl3_wanted; then
      _load_registry
      tl3_candidates=()
      while IFS= read -r tl3; do
        [[ -f "${tl3}" && "${tl3##*/}" == TL3-* ]] || continue
        tl3_candidates+=("${tl3#"${TARGET_ROOT}"/}")
      done < <(_list_tests)
      if [[ ${#tl3_candidates[@]} -gt 0 ]]; then
        if ! tl3_selected="$(_tl3_relevance_input | node "${SCRIPT_CHECKOUT_ROOT}/bin/lib/tl3-relevance.js" "${TARGET_ROOT}" 2>/dev/null)"; then
          echo "[select-tests] bin/lib/tl3-relevance.js gave no answer; selecting every TL3 test." >&2
          tl3_selected="$(printf '%s\n' "${tl3_candidates[@]}")"
        fi
        while IFS= read -r tl3; do
          [[ -n "${tl3}" ]] && _emit_if_new "${TARGET_ROOT}/${tl3}"
        done <<< "${tl3_selected}"
      fi
    fi
  fi
fi

exit 0
