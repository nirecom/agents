#!/bin/bash
# bash.sh - Install bash 4 or later when the bash on PATH is older or missing.
# macOS ships bash 3.2, so this script itself must stay runnable under it.

# Color fallback (standalone-safe, same pattern as jq.sh)
if [ -z "${C_RESET+x}" ]; then
    if [ -t 1 ]; then
        C_GREEN='\033[0;32m'; C_YELLOW='\033[0;33m'; C_GRAY='\033[0;90m'; C_RESET='\033[0m'
    else
        C_GREEN=''; C_YELLOW=''; C_GRAY=''; C_RESET=''
    fi
fi

# is_bash4 <path> — an empty path or an unreadable version counts as older than 4.
is_bash4() {
    local major
    [ -n "$1" ] || return 1
    major="$(BASH_ENV='' "$1" -c 'echo "${BASH_VERSINFO[0]}"' 2>/dev/null </dev/null)"
    [ "${major:-0}" -ge 4 ] 2>/dev/null
}

path_bash() {
    hash -r
    type -P bash
}

# Prints the first PATH directory whose bash is 4 or later.
find_bash4_dir() {
    local dir dirs
    IFS=: read -r -a dirs <<<"$PATH"
    for dir in ${dirs[@]+"${dirs[@]}"}; do
        if [[ "$dir" == /* && -f "$dir/bash" && -x "$dir/bash" ]] && is_bash4 "$dir/bash"; then
            printf '%s\n' "$dir"
            return 0
        fi
    done
    return 1
}

if is_bash4 "$(path_bash)"; then
    printf "${C_GRAY}bash 4 or later is already on PATH: %s${C_RESET}\n" "$(path_bash)"
    exit 0
fi

echo "Installing bash..."
rc=0
case "$(uname -s)" in
    Darwin)
        manual="brew install bash"
        brew install bash || rc=$?
        ;;
    *)
        manual="sudo apt-get install -y bash"
        sudo apt-get install -y bash || rc=$?
        ;;
esac

if [ "$rc" -ne 0 ]; then
    printf "${C_YELLOW}bash installation failed (exit code: %s). Run: %s${C_RESET}\n" "$rc" "$manual" >&2
    exit 1
fi

if ! is_bash4 "$(path_bash)"; then
    if bash4_dir="$(find_bash4_dir)"; then
        printf "${C_YELLOW}bash 4 or later is in %s, but an older bash comes first on PATH. Put that directory first in your shell profile: export PATH=\"%s:\$PATH\"${C_RESET}\n" "$bash4_dir" "$bash4_dir" >&2
    else
        printf "${C_YELLOW}bash 4 or later is still not on PATH. Run: %s${C_RESET}\n" "$manual" >&2
    fi
    exit 1
fi

printf "${C_GREEN}bash installed: %s${C_RESET}\n" "$(path_bash)"
