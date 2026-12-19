#!/bin/bash
# tests/bin/feature-1071-tier4-reconcile-worker.sh
# Tests: bin/worker-dispatch/workers/issue-reconcile.js, hooks/lib/worker-dispatch-registry.js, bin/worker-dispatch/emit.js, agents/issue-create-survey-worker.md, skills/issue-reconcile/SKILL.md
# Tags: static, agent, worker, worker-dispatch, issue-reconcile, issue-create, survey-worker, TL2, scope:issue-specific
# Tier 4 (#1071): cases 1-3 pin the issue-reconcile script worker (#1643); cases 4-10
# pin the still-LLM issue-create survey worker's file and registration.
# TL3 gap: LLM verdict classification and a real gh scan (TL3-worker-dispatch-gh-contract.sh).
# Mitigation: WORKFLOW_USER_VERIFIED preflight via
# bin/check-verification-gate.sh category: skill-orchestration

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
nodepath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }
RECONCILE_WORKER_JS="${SCRIPT_CHECKOUT_ROOT}/bin/worker-dispatch/workers/issue-reconcile.js"
REGISTRY_JS="${SCRIPT_CHECKOUT_ROOT}/hooks/lib/worker-dispatch-registry.js"
EMIT_JS="${SCRIPT_CHECKOUT_ROOT}/bin/worker-dispatch/emit.js"
SURVEY_WORKER_MD="${SCRIPT_CHECKOUT_ROOT}/agents/issue-create-survey-worker.md"
IR_MD="${SCRIPT_CHECKOUT_ROOT}/skills/issue-reconcile/SKILL.md"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; FAIL=$((FAIL + 1)); }

run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then
        timeout "$secs" "$@"
    else
        perl -e 'alarm shift; exec @ARGV' "$secs" "$@"
    fi
}

frontmatter() {
    awk 'NR==1 && $0=="---"{infm=1; next} infm && $0=="---"{exit} infm{print}' "$1"
}

# ── Test 1: reconcile worker module exists ────────────────────────────────────
test_reconcile_worker_exists() {
    if [ -f "$RECONCILE_WORKER_JS" ]; then
        pass "1: bin/worker-dispatch/workers/issue-reconcile.js exists"
    else
        fail "1: bin/worker-dispatch/workers/issue-reconcile.js missing"
    fi
}

# ── Test 2: output contract (status triple + JSONL artifact of needs-reconcile) ─
test_reconcile_output_contract() {
    if [ ! -f "$RECONCILE_WORKER_JS" ] || [ ! -f "$REGISTRY_JS" ] || [ ! -f "$EMIT_JS" ]; then
        fail "2: reconcile worker, registry or emit module missing — cannot check output contract"
        return
    fi
    local out
    out=$(run_with_timeout 30 node -e '
      const reg = require(process.argv[1]);
      const emit = require(process.argv[2]);
      const entry = reg.workers["issue-reconcile"];
      if (!entry) { process.stdout.write("NO-ENTRY"); process.exit(0); }
      if (entry.renderer !== "status-triple") {
        process.stdout.write("RENDERER:" + entry.renderer); process.exit(0);
      }
      const text = emit.render(entry, {
        status: "complete",
        summary: "12 scanned; 3 to reconcile",
        artifactPath: "/tmp/x-issue-reconcile-worker.jsonl",
      });
      const lines = text.split("\n").filter((l) => l !== "");
      process.stdout.write(lines.map((l) => l.split(":")[0]).join(","));
    ' "$(nodepath "$REGISTRY_JS")" "$(nodepath "$EMIT_JS")" 2>&1)
    local jsonl_ok=0
    # The artifact is a JSONL worklist holding ONLY needs-reconcile rows.
    grep -q '\.jsonl' "$RECONCILE_WORKER_JS" && \
      grep -q 'classification !== "needs-reconcile"' "$RECONCILE_WORKER_JS" && jsonl_ok=1
    if [ "$out" = "status,summary,artifact_path" ] && [ "$jsonl_ok" -eq 1 ]; then
        pass "2: output contract is the status triple; artifact is a needs-reconcile JSONL"
    else
        fail "2: reconcile output contract incomplete" "keys='$out' jsonl_ok=$jsonl_ok"
    fi
}

# ── Test 3: reconcile worker is read-only (registry capability declaration) ───
# Read-only is now structural, not prose: bin/worker-dispatch/spawn.js only lets
# the worker run the binaries its registry entry declares, and fsguard.js only
# lets it write into its declared write scopes.
test_reconcile_worker_readonly() {
    if [ ! -f "$REGISTRY_JS" ]; then
        fail "3: registry missing — cannot check read-only constraint"
        return
    fi
    local caps
    caps=$(run_with_timeout 30 node -e '
      const reg = require(process.argv[1]);
      const e = reg.workers["issue-reconcile"];
      const ext = (e.binaries.external || []).slice().sort().join("|");
      const scripts = Object.keys(e.binaries.scripts || {}).sort().join("|");
      const scopes = (e.writeScopes || []).slice().sort().join("|");
      process.stdout.write(["ext=" + ext, "scripts=" + scripts, "scopes=" + scopes].join(" "));
    ' "$(nodepath "$REGISTRY_JS")" 2>&1)
    local has_comment=0
    grep -qE 'gh[^\n]*issue[^\n]*comment|issue", *"comment"' "$RECONCILE_WORKER_JS" && has_comment=1
    # #2558: the .jsonl artifact stays in plans-dir; the worker log moved to log-dir.
    if [ "$caps" = "ext=gh scripts= scopes=log-dir|plans-dir" ] && [ "$has_comment" -eq 0 ]; then
        pass "3: reconcile worker declares gh as its only binary and plans-dir + log-dir as its write scopes"
    else
        fail "3: reconcile worker read-only constraint broken" "$caps has_comment=$has_comment"
    fi
}

# ── Test 4: issue-create-survey-worker.md exists ─────────────────────────────
test_survey_worker_exists() {
    if [ -f "$SURVEY_WORKER_MD" ]; then
        pass "4: agents/issue-create-survey-worker.md exists"
    else
        fail "4: agents/issue-create-survey-worker.md missing"
    fi
}

# ── Test 10: issue-reconcile SKILL.md has user-invocable: false ───────────────
test_ir_user_invocable_false() {
    if [ ! -f "$IR_MD" ]; then
        fail "10: skills/issue-reconcile/SKILL.md missing"
        return
    fi
    if frontmatter "$IR_MD" | grep -qE '^user-invocable:[[:space:]]*false[[:space:]]*$'; then
        pass "10: skills/issue-reconcile/SKILL.md has user-invocable: false"
    else
        fail "10: skills/issue-reconcile/SKILL.md missing 'user-invocable: false' in frontmatter"
    fi
}

LANG_DIRECTIVES_TXT="${SCRIPT_CHECKOUT_ROOT}/hooks/lib/lang-directives.txt"

# ── Test 13 (#2731): the TERMS line carries no {lang} — it never imposes a language ─
test_terms_line_language_free() {
    if [ ! -f "$LANG_DIRECTIVES_TXT" ]; then
        fail "13: hooks/lib/lang-directives.txt missing"
        return
    fi
    local terms_lines terms
    terms_lines="$(grep -c '^TERMS=' "$LANG_DIRECTIVES_TXT" || true)"
    terms="$(grep '^TERMS=' "$LANG_DIRECTIVES_TXT" | head -n 1)"
    if [ "$terms_lines" != "1" ]; then
        fail "13: lang-directives.txt must hold exactly one TERMS= line" "count=$terms_lines"
    elif [ "$terms" = "TERMS=" ]; then
        fail "13: TERMS line is empty"
    elif printf '%s' "$terms" | grep -qF '{lang}'; then
        fail "13: TERMS line contains {lang}" "$terms"
    else
        pass "13: TERMS line is non-empty and carries no {lang}"
    fi
}

test_reconcile_worker_exists
test_reconcile_output_contract
test_reconcile_worker_readonly
test_survey_worker_exists
test_ir_user_invocable_false
test_terms_line_language_free

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $FAIL
