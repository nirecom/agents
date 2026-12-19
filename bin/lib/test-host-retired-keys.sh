#!/usr/bin/env bash
# bin/lib/test-host-retired-keys.sh — sourced by tests/run-all.sh: warn once per retired parallelism key.
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
# thl_warn_retired_keys <checkout-root> — one stderr line per retired key found in .env / .env.local
# (named by test-host-retired-keys.js) or in the environment (set, even empty); never prints a value.
# RUN_ALL_RETIRED_KEYS_CMD, a word-split command line, replaces the helper (test seam). Fail-soft.
thl_warn_retired_keys() {
    local root="$1" found k src tail
    local -a cmd
    if [[ -n "${RUN_ALL_RETIRED_KEYS_CMD:-}" ]]; then
        read -r -a cmd <<< "$RUN_ALL_RETIRED_KEYS_CMD"
    else
        cmd=(node "$root/bin/lib/test-host-retired-keys.js" "$root")
    fi
    found="$("${cmd[@]}" 2>/dev/null)" || found=""
    found="${found//$'\r'/}"
    for k in TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE; do
        src=""
        case $'\n'"$found"$'\n' in *$'\n'"$k"$'\n'*) src=".env" ;; esac
        [[ -n "${!k+set}" ]] && src="${src:+$src and }the environment"
        [[ -n "$src" ]] || continue
        case "$k" in
            *_HOST) tail="rename it to TEST_MAX_LANES_PER_HOST" ;;
            *_RUN) tail="pass --lanes N to tests/run-all.sh instead" ;;
            *) tail="the test debt audit now shares the lane pool" ;;
        esac
        printf '[lanes] %s in %s is retired and ignored; %s\n' "$k" "$src" "$tail" >&2
    done
    return 0
}
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
