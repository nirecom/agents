# shellcheck shell=bash
# companion-passes.sh — sourceable lib for find-companion-issues.sh
# Exposes: companion_pass_b_identifiers

_FIND_PRINTF_OK=0
find . -maxdepth 0 -printf '' >/dev/null 2>&1 && _FIND_PRINTF_OK=1

_find_basenames() {
    local dir="$1"; shift
    if [ "$_FIND_PRINTF_OK" -eq 1 ]; then
        find "$dir" "$@" -printf '%f\n'
    else
        find "$dir" "$@" -exec basename {} \;
    fi
}

# companion_pass_b_identifiers [root]
# Sets IDENTIFIER_SET (newline-separated lowercase tokens >=4 chars
# from <root>/{skills,hooks,bin,agents,rules}; omitted, the agents main root).
companion_pass_b_identifiers() {
    IDENTIFIER_SET=""
    local root="${1:-${AGENTS_MAIN_ROOT:-}}"
    if [ -z "$root" ] || [ ! -d "$root" ]; then
        echo "companion-passes: identifier root is not a directory: '$root'" >&2
        return 0
    fi
    # shellcheck disable=SC2034 # read by the caller
    IDENTIFIER_SET=$(
        {
            if [ -d "$root/skills" ]; then _find_basenames "$root/skills" -mindepth 1 -maxdepth 1 -type d; fi
            if [ -d "$root/hooks" ]; then _find_basenames "$root/hooks" -maxdepth 1 -type f -name '*.js' \
                | sed 's/\.js$//'; fi
            if [ -d "$root/bin" ]; then _find_basenames "$root/bin" -maxdepth 1 -type f \
                | sed 's/\.\(sh\|js\|py\)$//'; fi
            if [ -d "$root/agents" ]; then _find_basenames "$root/agents" -maxdepth 1 -type f -name '*.md' \
                | sed 's/\.md$//'; fi
            if [ -d "$root/rules" ]; then _find_basenames "$root/rules" -maxdepth 1 -type f -name '*.md' \
                | sed 's/\.md$//'; fi
        } 2>/dev/null \
        | tr '[:upper:]' '[:lower:]' \
        | awk 'length($0) >= 4' \
        | sort -u
    )
}
