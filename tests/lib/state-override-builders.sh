#!/bin/bash
# tests/lib/state-override-builders.sh — sourced helper: v1 state JSON with named steps overridden.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "state-override-builders.sh: source only" >&2; exit 1; fi

# State JSON where all steps are complete EXCEPT a given step (pending)
ALL_COMPLETE_EXCEPT() {
    local except_step="$1" sid="${2:-test-session}"
    local research_status outline_status detail_status write_tests_status review_tests_status run_tests_status review_security_status docs_status user_ver_status
    research_status=$([ "$except_step" = "research" ] && echo "pending" || echo "complete")
    outline_status=$([ "$except_step" = "outline" ] && echo "pending" || echo "complete")
    detail_status=$([ "$except_step" = "detail" ] && echo "pending" || echo "complete")
    write_tests_status=$([ "$except_step" = "write_tests" ] && echo "pending" || echo "complete")
    review_tests_status=$([ "$except_step" = "review_tests" ] && echo "skipped" || echo "complete")
    run_tests_status=$([ "$except_step" = "run_tests" ] && echo "pending" || echo "complete")
    review_security_status=$([ "$except_step" = "review_security" ] && echo "pending" || echo "complete")
    docs_status=$([ "$except_step" = "docs" ] && echo "pending" || echo "complete")
    user_ver_status=$([ "$except_step" = "user_verification" ] && echo "pending" || echo "complete")
    cat <<EOF
{
  "version": 1,
  "session_id": "$sid",
  "created_at": "2026-04-11T10:00:00.000Z",
  "steps": {
    "research":          {"status": "$research_status", "updated_at": "2026-04-11T10:01:00.000Z"},
    "outline":           {"status": "$outline_status", "updated_at": "2026-04-11T10:02:00.000Z"},
    "detail":            {"status": "$detail_status", "updated_at": "2026-04-11T10:02:30.000Z"},
    "write_tests":       {"status": "$write_tests_status", "updated_at": "2026-04-11T10:03:00.000Z"},
    "review_tests":      {"status": "$review_tests_status", "updated_at": "2026-04-11T10:03:30.000Z"},
    "run_tests":         {"status": "$run_tests_status", "updated_at": "2026-04-11T10:04:00.000Z"},
    "review_security":   {"status": "$review_security_status", "updated_at": "2026-04-11T10:05:00.000Z"},
    "docs":              {"status": "$docs_status", "updated_at": "2026-04-11T10:06:00.000Z"},
    "user_verification": {"status": "$user_ver_status", "updated_at": "2026-04-11T10:07:00.000Z"}
  }
}
EOF
}

# Build a state JSON where a single named step is given a raw object JSON literal.
build_state_with_override() {
    local sid="$1" step="$2" override_json="$3"
    node -e "
      const sid = process.argv[1];
      const step = process.argv[2];
      const override = JSON.parse(process.argv[3]);
      const STEPS = ['research','outline','detail','write_tests','review_tests','run_tests','review_security','docs','user_verification'];
      const steps = {};
      for (const s of STEPS) {
        steps[s] = { status: 'complete', updated_at: '2026-04-11T10:00:00.000Z' };
      }
      steps[step] = override;
      const state = {
        version: 1,
        session_id: sid,
        created_at: '2026-04-11T10:00:00.000Z',
        steps,
      };
      console.log(JSON.stringify(state, null, 2));
    " "$sid" "$step" "$override_json"
}

# Build a state JSON where MULTIPLE named steps are each given an override.
# Usage: build_state_with_multi_override SID STEP1 JSON1 STEP2 JSON2 ...
build_state_with_multi_override() {
    local sid="$1"; shift
    local args=("$sid")
    args+=("$#")
    while [ $# -gt 0 ]; do
        args+=("$1")
        shift
    done
    node -e "
      const sid = process.argv[1];
      const n = parseInt(process.argv[2], 10);
      const STEPS = ['research','outline','detail','write_tests','review_tests','run_tests','review_security','docs','user_verification'];
      const steps = {};
      for (const s of STEPS) {
        steps[s] = { status: 'complete', updated_at: '2026-04-11T10:00:00.000Z' };
      }
      for (let i = 0; i < n; i += 2) {
        const step = process.argv[3 + i];
        const override = JSON.parse(process.argv[3 + i + 1]);
        steps[step] = override;
      }
      const state = {
        version: 1,
        session_id: sid,
        created_at: '2026-04-11T10:00:00.000Z',
        steps,
      };
      console.log(JSON.stringify(state, null, 2));
    " "${args[@]}"
}
