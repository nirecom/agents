# tests/lib/codex-reviewer-fixture/own-codex-prelude.sh — BASH_ENV of a test that writes its own fake codex:
# bash reads this before the fake's body and it adds the two answers every codex reviewer needs.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "own-codex-prelude.sh: source only" >&2; exit 1; fi
case "${0##*/}" in codex) ;; *) return 0 ;; esac

if [ "${1:-} ${2:-}" = "debug models" ]; then
    cat "${BASH_SOURCE[0]%/*}/models.json"
    exit 0
fi
if [ "${1:-}" = exec ]; then
    # The fake's body still finds the whole prompt on stdin; the file is gone before that body starts.
    cxf_prompt="${TMPDIR:-/tmp}/cxf-own-prompt-$$"
    cat > "$cxf_prompt"
    { printf 'OpenAI Codex v0.179.0\n--------\nworkdir: %s\nmodel: stub\n--------\nuser\n' "$PWD"
      cat "$cxf_prompt"
      printf '\ncodex\n'; } >&2
    exec 0< "$cxf_prompt"
    rm -f "$cxf_prompt"
    unset cxf_prompt
fi
