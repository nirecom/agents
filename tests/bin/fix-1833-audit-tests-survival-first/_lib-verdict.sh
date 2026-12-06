#!/usr/bin/env bash
# Tests: bin/audit-tests.sh
# Tags: TL2, audit-tests, retire, scope:issue-specific
# Assertion helpers of the fix-1833-audit-tests-survival-first-*.sh entrypoints, sourced
# after _lib.sh (not standalone). Holds no cases of its own.

# ── Assertion helpers ───────────────────────────────────────────────────────

# json_query <json> <node-expression-body> — runs node with `d` bound to the
# parsed document; exits non-zero when the document does not parse.
json_query() {
    local doc="$1" expr="$2"
    printf '%s' "$doc" | node -e "
        let b='';
        process.stdin.on('data', c => b += c);
        process.stdin.on('end', () => {
            let d;
            try { d = JSON.parse(b); } catch (e) { process.exit(3); }
            try { process.stdout.write(String(($expr))); } catch (e) { process.exit(4); }
        });
    " 2>/dev/null
}

json_parses() {
    printf '%s' "$1" | node -e "
        let b='';
        process.stdin.on('data', c => b += c);
        process.stdin.on('end', () => {
            try { JSON.parse(b); } catch (e) { process.exit(1); }
        });
    " >/dev/null 2>&1
}

# ── Verdict extractors (feed the table-driven matrices in groups A/B/G) ─────
# Both scripts report one verdict line per file. The extractors turn a whole
# text report into a single token per file so a matrix row can state the
# expected verdict directly instead of open-coding a grep per assertion.

re_escape() { printf '%s' "$1" | sed 's/[][\\.*^$+?(){}|/]/\\&/g'; }

# line_has <output> <TOKEN> <relpath> — a "TOKEN: relpath" line (trailing text ok)
line_has() {
    local out="$1" token="$2" rel="$3"
    printf '%s\n' "$out" | grep -qE "^${token}: $(re_escape "$rel")([[:space:]].*)?$"
}

# report_of <output> <relpath> -> candidate|orphan|malformed|no-header|none
report_of() {
    local out="$1" rel="$2"
    line_has "$out" CANDIDATE "$rel" && { echo candidate; return 0; }
    line_has "$out" ORPHAN "$rel" && { echo orphan; return 0; }
    line_has "$out" MALFORMED_HEADER "$rel" && { echo malformed; return 0; }
    line_has "$out" NO_TESTS_HEADER "$rel" && { echo no-header; return 0; }
    echo none
}

# gate_of <output> <relpath> -> deleted|issue-active|metadata-unavailable|ambiguous-ref|none
gate_of() {
    local out="$1" rel="$2"
    line_has "$out" DELETED "$rel" && { echo deleted; return 0; }
    line_has "$out" SKIP_DELETE_ISSUE_ACTIVE "$rel" && { echo issue-active; return 0; }
    line_has "$out" SKIP_DELETE_METADATA_UNAVAILABLE "$rel" && { echo metadata-unavailable; return 0; }
    line_has "$out" SKIP_DELETE_AMBIGUOUS_REF "$rel" && { echo ambiguous-ref; return 0; }
    echo none
}

# fs_of <root> <relpath> -> gone|kept  (ground truth, independent of the report)
fs_of() {
    if [[ -e "$1/$2" ]]; then echo kept; else echo gone; fi
}

# count_lines <output> <TOKEN> — how many "TOKEN: " lines the report carries
count_lines() {
    printf '%s\n' "$1" | grep -cE "^$2: " || true
}

# assert_gate_row — one matrix row = three coupled facts about one file: the
# report verdict, the delete-gate verdict, and the file's real fate on disk.
# Asserting all three together is what stops a "reported but silently kept" or
# "held in the report but actually deleted" divergence from passing.
assert_gate_row() {
    local label="$1" out="$2" root="$3" rel="$4" want_report="$5" want_gate="$6" want_fs="$7"
    assert_eq "$label" \
        "report=$want_report gate=$want_gate fs=$want_fs" \
        "report=$(report_of "$out" "$rel") gate=$(gate_of "$out" "$rel") fs=$(fs_of "$root" "$rel")"
}

# run_gate_table <label-prefix> <output> <root> — reads `name|file|report|gate|fs`
# rows on stdin; blank and `#` rows are skipped.
run_gate_table() {
    local prefix="$1" out="$2" root="$3"
    local name file want_report want_gate want_fs
    while IFS='|' read -r name file want_report want_gate want_fs; do
        [[ -z "${name//[[:space:]]/}" || "$name" =~ ^[[:space:]]*# ]] && continue
        name="${name//[[:space:]]/}"; file="${file//[[:space:]]/}"
        want_report="${want_report//[[:space:]]/}"
        want_gate="${want_gate//[[:space:]]/}"
        want_fs="${want_fs//[[:space:]]/}"
        assert_gate_row "$prefix[$name]" "$out" "$root" "tests/bin/$file" \
            "$want_report" "$want_gate" "$want_fs"
    done
}
