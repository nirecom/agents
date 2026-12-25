# The body of the fake codex; cxf_write_codex prepends the shebang, CXF_LOG and CXF_SHARED.
if [ -z "${CXF_LOG:-}" ]; then echo "codex-body.sh: written by cxf_write_codex only" >&2; exit 1; fi

if [ "${1:-} ${2:-}" = "debug models" ]; then
    printf '%s\n' "$*" >> "$CXF_LOG/model-calls"
    case "${CXF_MODELS:-}" in
        fail) echo "error: the model list is not available" >&2; exit 1 ;;
        hang) exec sleep 20 ;;
        *) cat "${CXF_MODELS:-$CXF_SHARED/models.json}"; exit ;;
    esac
fi

printf 'x\n' >> "$CXF_LOG/calls"
n="$(wc -l < "$CXF_LOG/calls" | tr -d ' ')"
printf '%s\n' "$@" > "$CXF_LOG/argv.$n"
cat > "$CXF_LOG/prompt.$n"

mode="${CXF_STDERR:-measured}"
if [ "$mode" != empty ]; then
    {
        if [ "$mode" = measured ]; then
            printf 'OpenAI Codex v0.179.0\n--------\nworkdir: %s\nmodel: stub\nprovider: openai\n' "$PWD"
            printf 'approval: never\nsandbox: read-only\nreasoning effort: low\nreasoning summaries: none\n'
            printf 'session id: 00000000-0000-0000-0000-000000000000\n--------\nuser\n'
        fi
        cat "$CXF_LOG/prompt.$n"
        printf '\n'
        [ "$mode" = measured ] && printf 'codex\nReading the files first.\n'
        if [ -n "${CXF_MCP:-}${CXF_READ_LOG:-}" ]; then node "$CXF_SHARED/mcp-events.js" "$CXF_LOG/argv.$n" 2>"$CXF_LOG/mcp-events.err"; fi
        if [ "$mode" = measured ]; then printf 'codex\n(final answer)\ntokens used\n1,300\n'; fi
    } >&2
fi
if [ -n "${CXF_REPLY_FILE:-}" ]; then cat "$CXF_REPLY_FILE"
else
    reply="${CXF_REPLY-APPROVED}"
    if [ -n "$reply" ]; then printf '%s\n' "$reply"; fi
fi
exit "${CXF_RC:-0}"
