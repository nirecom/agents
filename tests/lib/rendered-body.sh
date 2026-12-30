#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "rendered-body.sh: source only" >&2; exit 1; fi
# The body part of the stdout of bin/render-final-report.js and bin/session-close-render-sc7.js.
# A renderer keeps the first body of a session: a case that renders other input needs its own session id.

export CONV_LANG=english # no translation round, so one call answers the body

# rendered_body <command...>: runs it, prints what follows `---` of a RESULT=BODY answer (nothing for
# RESULT=NONE) and returns its exit code; 98 when a command that exited 0 answered in no RESULT= form.
rendered_body() {
    local out rc=0
    out="$("$@")" || rc=$?
    [ "$rc" -eq 0 ] || return "$rc"
    case "$out" in
        RESULT=NONE*) return 0 ;;
        RESULT=BODY*) printf '%s\n' "$out" | awk 'body { print } $0 == "---" { body = 1 }' ;;
        *) echo "rendered_body: no RESULT=BODY or RESULT=NONE line: ${out:0:120}" >&2; return 98 ;;
    esac
}

# final_report_headings <sid>: the 13 headings of the Final Report, fixed here so that a heading
# dropped from the schema turns a test red.
final_report_headings() {
    printf '## Final Report — %s\n' "$1"
    printf '### %s\n' "Closed Issues" "Merged PR" "Worktree" "Backup" "Closed Issue Outcomes" \
        "Post-Merge Actions Required" "Bugs Found" "Related Tasks" "Next Tasks" \
        "Supervisor Alert" "Supervisor Audit" "Supervisor Findings"
}

# missing_headings <sid> <report>: prints each heading the report lacks as a whole line.
missing_headings() {
    local h
    while IFS= read -r h; do
        printf '%s\n' "$2" | grep -qxF -e "$h" || printf '%s\n' "$h"
    done < <(final_report_headings "$1")
}
