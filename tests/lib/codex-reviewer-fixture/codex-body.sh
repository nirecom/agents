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

# CXF_MCP, CXF_REPLY, CXF_REPLY_FILE, CXF_RC, CXF_ERROR (the last line of the stderr) and CXF_SLEEP (the seconds
# before the answer) take a _<n> suffix: the value for the n-th review wins over the plain one. $CXF_SEEN is the
# prefix of what the reviewer was given through the review-input tools (review-input-events.js).
for knob in CXF_REPLY CXF_REPLY_FILE CXF_RC CXF_ERROR CXF_SLEEP; do
    numbered="${knob}_$n"
    if [ -n "${!numbered+set}" ]; then printf -v "$knob" '%s' "${!numbered}"; fi
done
export CXF_CALL="$n" CXF_SEEN="${CXF_SEEN:-$CXF_LOG/seen}"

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
        if [ -n "${CXF_MCP:-}${CXF_READ_LOG:-}" ] || grep -q MCP_FS_REVIEW_MANIFEST "$CXF_LOG/argv.$n"; then
            node "$CXF_SHARED/mcp-events.js" "$CXF_LOG/argv.$n" 2>"$CXF_LOG/mcp-events.err"
        fi
        if [ "$mode" = measured ]; then printf 'codex\n(final answer)\ntokens used\n1,300\n'; fi
    } >&2
fi
if [ -n "${CXF_ERROR:-}" ]; then printf 'ERROR: %s\n' "$CXF_ERROR" >&2; fi
if [ -n "${CXF_SLEEP:-}" ]; then sleep "$CXF_SLEEP"; fi
if [ -n "${CXF_REPLY_FILE:-}" ]; then cat "$CXF_REPLY_FILE"
else
    # An approval in the form of each review: a code review lists its concerns, every other one gives a verdict.
    approval=APPROVED
    if [ -z "${CXF_REPLY+set}" ] && grep -q MCP_FS_REVIEW_MANIFEST "$CXF_LOG/argv.$n"; then
        manifest="$(node "$CXF_SHARED/argv.js" "$CXF_LOG/argv.$n" config mcp_servers.fs.env.MCP_FS_REVIEW_MANIFEST)"
        if grep -q '"format": *"security-code"' "$manifest"; then approval=$'## Concern Delta\n\n(none)'; fi
    fi
    reply="${CXF_REPLY-$approval}"
    if [ -n "$reply" ]; then printf '%s\n' "$reply"; fi
fi
exit "${CXF_RC:-0}"
