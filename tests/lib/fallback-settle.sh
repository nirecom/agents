# tests/lib/fallback-settle.sh — the reviewer side of a grouped fallback review (#3373): answers every group of a
# brief and settles the run. Sourced; needs `fail` of the sourcing suite.
# Tests: bin/settle-fallback-review
# Tags: test-infrastructure, codex-review-loop, cc-fallback, shared-lib, scope:common
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "fallback-settle.sh: source only" >&2; exit 1; fi

fbs_values() { printf '%s\n' "$1" | tr -d '\r' | sed -n "s/^$2=//p"; }
# fbs_reads <run.json> — a READ: line for each file of the run, as a reviewer that opened all of its files ends its reply.
fbs_reads() { node -e 'for (const f of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).groups.flatMap((g) => g.files)) console.log(`READ: ${f}`);' "$1" | tr -d '\r'; }

# fbs_settle <agents root> <format> <brief stdout> <report> — the first group answers <report>, the others nothing to
# raise. Sets FBS_REPORT (the merged report), FBS_LEVEL (its completeness) and FBS_OUT.
fbs_settle() {
    local fmt="$2" answer="$4" run to reads=""
    run="$(fbs_values "$3" FALLBACK_RUN | head -n 1)"
    [ "$fmt" != test-review ] || reads="$(fbs_reads "$run")"
    while IFS= read -r to; do
        [ -n "$to" ] || continue
        {
            if [ "$fmt" = security-code ]; then
                printf 'status: complete\n\n'
                if [ -n "$answer" ]; then cat "$answer"; else printf '## Concern Delta\n(none)\n'; fi
            else
                if [ -n "$answer" ]; then cat "$answer"; else printf '%s\n' '<!-- begin-codex-output -->' APPROVED '<!-- end-codex-output -->'; fi
                printf '%s\n' "$reads"
            fi
        } > "$to"
        answer=""
    done <<< "$(fbs_values "$3" FALLBACK_GROUP_REPORT)"
    FBS_OUT="$(bash "$1/bin/settle-fallback-review" --run "$run" 2>&1)"
    case "$FBS_OUT" in *FALLBACK_GROUP_REPORT=*) FBS_OUT="$(bash "$1/bin/settle-fallback-review" --run "$run" 2>&1)" ;; esac
    FBS_REPORT="$(fbs_values "$FBS_OUT" FALLBACK_REPORT | head -n 1)"
    FBS_LEVEL="$(fbs_values "$FBS_OUT" FALLBACK_COMPLETENESS | head -n 1)"
    [ -n "$FBS_REPORT" ] || fail "the fallback run did not settle: $FBS_OUT"
}
