#!/usr/bin/env bash
# Tests: skills/issue-close-stage/scripts/run-stage-chain.sh
# Tags: worker-dispatch, issue-close-stage, kv-parsing, no-eval, stub-seam, table-driven, TL2, scope:issue-specific
# tests/feature-1673-issue-close-stage-lib/make-chain-fixture.sh <fixture-root>
# Builds <root>/fake-checkout (triage, gate, parent-body stubs) and <root>/ghbin/gh so the
# real run-stage-chain.sh runs offline. Call-time env: STUB_ACTION, STUB_STEPS, STUB_GATE_RC,
# STUB_GH_API_RC, STUB_GH_API_OUT (`gh api` stdout, no newline), STUB_GH_API_LOG (argv file).
set -eu

ROOT="${1:?fixture root required}"
mkdir -p "$ROOT/fake-checkout/bin/github-issues" "$ROOT/ghbin"

cat > "$ROOT/fake-checkout/bin/github-issues/issue-close-stage-triage.sh" <<'EOS'
#!/bin/bash
printf 'STATE=OPEN\nSENTINEL=\nACTION=%s\nNEXT_STEPS=%s\n' \
    "${STUB_ACTION:-proceed}" "${STUB_STEPS:-B,D,F,G}"
EOS

cat > "$ROOT/fake-checkout/bin/issue-close-gate.sh" <<'EOS'
#!/bin/bash
exit "${STUB_GATE_RC:-0}"
EOS

cat > "$ROOT/fake-checkout/bin/github-issues/parent-body-update.sh" <<'EOS'
#!/bin/bash
exit 0
EOS

cat > "$ROOT/ghbin/gh" <<'EOS'
#!/bin/bash
case "$1" in
    issue)
        if [ "$2" = "comment" ]; then
            echo "https://github.com/example-owner/example-repo/issues/12#issuecomment-987654"
            exit 0
        fi
        ;;
    api)
        if [ -n "${STUB_GH_API_LOG:-}" ]; then echo "$*" >> "$STUB_GH_API_LOG"; fi
        printf '%s' "${STUB_GH_API_OUT:-}"
        exit "${STUB_GH_API_RC:-0}"
        ;;
esac
exit 0
EOS

chmod +x "$ROOT/fake-checkout/bin/github-issues/issue-close-stage-triage.sh" \
    "$ROOT/fake-checkout/bin/issue-close-gate.sh" \
    "$ROOT/fake-checkout/bin/github-issues/parent-body-update.sh" \
    "$ROOT/ghbin/gh"
