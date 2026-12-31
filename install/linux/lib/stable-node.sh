# shellcheck shell=bash
# install/linux/lib/stable-node.sh — sourced helper: the node whose path outlives this shell.
# Sourced by nightly-jobs-schedule.sh and session-env.sh. Windows: install/win/lib/stable-node.ps1.

# under_dir <path> <dir> — 0 when <path> is <dir> or inside it.
under_dir() { local d="${2%/}"; [[ "$1" == "$d" || "$1" == "$d"/* ]]; }

# stable_node [<node>] — prints <node>, or node on PATH with fnm's per-shell copy swapped for its default alias.
# On failure (missing or not runnable) prints why to stderr and returns 1.
stable_node() {
    local node="${1:-}" per_shell=false
    if [[ -z "$node" ]]; then
        node="$(command -v node || true)"
        if [[ -z "$node" ]]; then echo "cannot find node on PATH." >&2; return 1; fi
        if [[ -n "${FNM_MULTISHELL_PATH:-}" ]]; then
            if under_dir "$node" "$FNM_MULTISHELL_PATH"; then per_shell=true; fi
        elif [[ -n "${FNM_DIR:-}" && "/$node/" == */fnm_multishells/* ]]; then
            per_shell=true
        fi
        if [[ "$per_shell" == true ]]; then
            if [[ -z "${FNM_DIR:-}" ]]; then echo "node '$node' is fnm's per-shell copy and FNM_DIR is not set." >&2; return 1; fi
            node="$FNM_DIR/aliases/default/bin/node"
        fi
    fi
    if [[ ! -f "$node" ]]; then echo "node '$node' does not exist." >&2; return 1; fi
    if ! "$node" -e 'process.exit(0)' >/dev/null 2>&1; then echo "node '$node' does not run." >&2; return 1; fi
    printf '%s' "$node"
}

# nvm_default_node <nvm-dir> — prints the node of nvm's default alias; nothing when nvm or the alias is missing.
nvm_default_node() {
    local dir="$1"
    [[ -s "$dir/nvm.sh" ]] || return 0
    # nvm is not errexit/nounset-clean.
    (
        set +euo pipefail
        export NVM_DIR="$dir"
        # shellcheck disable=SC1091
        . "$dir/nvm.sh" --no-use >/dev/null 2>&1
        nvm which default 2>/dev/null
    ) || true
}
