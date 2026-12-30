# Part of tests/bin/feature-2558-worker-log-location.sh — sourced.
# Tests: bin/worker-dispatch.js
# Tags: worker-dispatch, worker-log, symlink, security, TL2, scope:issue-specific
# C6: a control dir that is a symlink is refused before anything runs, and a
# <WF>/worker-logs that is a symlink or a regular file is never touched by a run
# whose payload names a session. Each case gets its own workflow dir.

doc_append_body() {
    printf '{"mode":"history","cwd":"%s","category":"FEATURE","subject":"dispatcher","background":"why","changes":"what","commits":"abc1234","date":"2026-07-28"%s,"artifact_dir":"%s"}' \
        "$LINKED" "$1" "$PLANS"
}
# assert_logged_in_control <case> — the run finished and its one log is in the control dir.
assert_logged_in_control() {
    assert_eq "$1/status-appended" "appended" "$(field_of status)"
    assert_eq "$1/log-in-control-dir" "1" "$(count_lines "$(logs_matching "$WF_RAW/s2558-$1.control" doc-append-worker.log)")"
    assert_eq "$1/no-log-in-plans" "0" "$(count_lines "$(logs_matching "$PLANS_RAW" doc-append-worker.log)")"
}

group_symlink() {
    if [ -z "${MAIN:-}" ] && ! build_repo; then fail "c6/fixture" "main repo could not be built"; return; fi
    write_canned '[{"stdout":"appended"}]'

    # C6a — <WF>/worker-logs is a link to an outside directory.
    WF_RAW="$TMPD/wf-c6a"; mkdir -p "$WF_RAW" "$TMPD/escape-logs"
    MSYS=winsymlinks:nativestrict ln -s "$TMPD/escape-logs" "$WF_RAW/worker-logs" 2>/dev/null || true
    if [ ! -L "$WF_RAW/worker-logs" ]; then
        skip "c6a/worker-logs-symlink (native symlinks unavailable)"
    else
        dispatch doc-append "$(sid_payload s2558-c6a c6a "$(doc_append_body "")")" 1
        assert_logged_in_control c6a
        assert_eq "c6a/escape-dir-untouched" "0" "$(file_count "$TMPD/escape-logs")"
        if [ -L "$WF_RAW/worker-logs" ]; then pass "c6a/link-left-as-link"; else fail "c6a/link-left-as-link"; fi
    fi

    # C6b — the payload's own <WF>/S.control is a link; no fallback to worker-logs.
    WF_RAW="$TMPD/wf-c6b"; mkdir -p "$WF_RAW" "$TMPD/escape-ctl"
    MSYS=winsymlinks:nativestrict ln -s "$TMPD/escape-ctl" "$WF_RAW/s2558-c6b.control" 2>/dev/null || true
    if [ ! -L "$WF_RAW/s2558-c6b.control" ]; then
        skip "c6b/control-dir-symlink (native symlinks unavailable)"
    else
        dispatch doc-append "$(sid_payload s2558-c6b c6b "$(doc_append_body ',"session_id":"s2558-c6b"')")" 1
        assert_eq "c6b/status-failed" "failed" "$(field_of status)"
        case "$(field_of summary)" in
            payload:*) pass "c6b/refused-at-the-payload-wall" ;;
            *) fail "c6b/refused-at-the-payload-wall" "summary='$(field_of summary)'" ;;
        esac
        if [ -s "$CALLLOG" ]; then fail "c6b/nothing-spawned" "$(cat "$CALLLOG")"; else pass "c6b/nothing-spawned"; fi
        assert_eq "c6b/escape-dir-holds-only-the-payload" "1" "$(file_count "$TMPD/escape-ctl")"
        assert_eq "c6b/no-fallback-to-worker-logs" "0" "$(file_count "$WF_RAW/worker-logs")"
        assert_eq "c6b/no-log-in-plans" "0" "$(count_lines "$(logs_matching "$PLANS_RAW" doc-append-worker.log)")"
    fi

    # C6c — <WF>/worker-logs is a regular file.
    WF_RAW="$TMPD/wf-c6c"; mkdir -p "$WF_RAW"
    printf 'not a dir\n' > "$WF_RAW/worker-logs"
    dispatch doc-append "$(sid_payload s2558-c6c c6c "$(doc_append_body "")")" 1
    assert_logged_in_control c6c
    assert_eq "c6c/file-left-intact" "not a dir" "$(cat "$WF_RAW/worker-logs" 2>/dev/null)"
    WF_RAW="$TMPD/wf"
}
