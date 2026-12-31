#!/bin/bash
# tests/hooks/feature-2460-jev-call-sites-static/producer-call-sites.sh
# Tests: skills/_shared/complexity-and-outline-skip.md
# Tags: complexity, prompt-static, producers, skip-dispatch, jev, shared-procedure, call-sites, stage-5, scope:issue-specific
# Sourced by ../feature-2460-jev-call-sites-static.sh — helpers come from there.
# Moved with their PO ids kept (PO-20..23) from the feature-2099 producer cases: the COS
# procedure's stage-5 call sites. The outline stage's call sites are driver behavior:
# tests/skills/feature-3331-drivers-workflow-{outline-plan,outline-gate}.js.

d2460ps_cos_file() { echo "$SCRIPT_CHECKOUT_ROOT/skills/_shared/complexity-and-outline-skip.md"; }

# The first line of $1 (text) matching $2 plus the lines indented deeper than it.
d2460ps_item_block() {
    printf '%s\n' "$1" | RE="$2" awk '
        !on && $0 ~ ENVIRON["RE"] { on = 1; match($0, /^[[:space:]]*/); depth = RLENGTH; print; next }
        on { match($0, /^[[:space:]]*/); if (RLENGTH <= depth || !/[^[:space:]]/) exit; print }
    '
}

# PO-20..PO-22: each COS step names its point/stage, and COS-3 reads SKIP=true
# as "outline is already settled".
d2460ps_cos_steps() {
    local cos s1 s2 s3
    cos=$(d2460ps_cos_file)
    s1=$(d2099_raw_section "$cos" COS-1)
    s2=$(d2099_raw_section "$cos" COS-2)
    s3=$(d2099_raw_section "$cos" COS-3)
    assert_eq "PO-20 COS-1 runs the shared procedure (point=complexity-judge, stage=complexity)" "yes" \
        "$(d2099_jj_ref_state "$s1" complexity-judge complexity)"
    assert_eq "PO-21 COS-2 runs the shared procedure (point=outline-skip, stage=complexity)" "yes" \
        "$(d2099_jj_ref_state "$s2" outline-skip complexity)"
    assert_contains "PO-22 COS-3 branches on SKIP=true" "SKIP=true" "$s3"
    assert_eq "PO-22a ... where SKIP=true means outline is already settled" "yes" \
        "$(printf '%s\n' "$s3" | grep -F 'SKIP=true' | grep -qiE 'settle' && echo yes || echo no)"
    assert_eq "PO-22b COS-4 is gone (the old dispatch branch)" "no" \
        "$(d2099_has_re "$cos" '^## COS-4')"
}

# PO-23: the retired chain names nothing in the shared doc any more. The doc must
# exist, or every absence below would pass on a missing file.
d2460ps_cos_retired_names() {
    local cos name
    cos=$(d2460ps_cos_file)
    assert_eq "PO-23a the COS procedure file exists" "present" "$([ -f "$cos" ] && echo present || echo absent)"
    for name in record-complexity-and-skip normalize-judge-signals skip-verifier \
        check-complexity-skip.sh SKIP_DISPATCH complexity-judge-raw.txt; do
        assert_eq "PO-23 the COS procedure no longer names $name" "no" "$(d2099_has "$cos" "$name")"
    done
}

case_begin "cos-steps-reference-shared-judge" "skills/_shared/complexity-and-outline-skip.md"
d2460ps_cos_steps
case_end

case_begin "cos-retired-chain-absent" "skills/_shared/complexity-and-outline-skip.md"
d2460ps_cos_retired_names
case_end

# #3077 S13: when the outline is skipped, COS-3's SKIP=true branch goes on to judge the detail
# skip against the intent (point=detail-skip, stage=complexity); the SKIP=false branch is untouched.
case_begin "cos3-outline-skip-runs-complexity-detail-skip" "skills/_shared/complexity-and-outline-skip.md"
D2460PS_S3="$(d2099_raw_section "$(d2460ps_cos_file)" COS-3)"
D2460PS_S3_TRUE="$(d2460ps_item_block "$D2460PS_S3" 'SKIP=true')"
D2460PS_S3_FALSE="$(d2460ps_item_block "$D2460PS_S3" 'SKIP=false')"
assert_eq "PO-24 COS-3 has a SKIP=true and a SKIP=false item (precondition)" "yes" \
    "$([ -n "$D2460PS_S3_TRUE" ] && [ -n "$D2460PS_S3_FALSE" ] && echo yes || echo no)"
assert_eq "PO-24b ... and the SKIP=false item does not run the detail-skip judge" "no" \
    "$(d2099_jj_ref_state "$D2460PS_S3_FALSE" detail-skip complexity)"
case_end
