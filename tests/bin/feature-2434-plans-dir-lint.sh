#!/usr/bin/env bash
# tests/bin/feature-2434-plans-dir-lint.sh
# Tests: bin/check-plans-artifacts, hooks/lib/plans-artifact-registry.js, .github/workflows/migration-blocks-audit.yml, hooks/pre-commit
# Tags: scope:issue-specific, TL2, plans-dir-lint, feature-2434, plans-dir, control-dir, registry, classification, table-driven, pwsh-not-required, retention, sweep-plans
# Entry: setup + shared helpers; cases live in sourced part files under
# tests/bin/feature-2434-plans-dir-lint/ (lint, judged-table, consumers, retention, commit-gate).
# Registry classification cases run in-process: tests/hooks/feature-2664-plans-artifact-registry-fallback-raw.js.
# TL3 gap: real registry cross-module wiring. TL gap: "a symlinked data file -> exit 2" is untested
# (symlink fixtures are unreliable on Windows); judged-table.sh's directory row guards that branch.
# Closest-to-action mitigation: hook-registration category in bin/check-verification-gate.sh

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

command -v node >/dev/null 2>&1 || { echo "SKIP: node not available"; exit 77; }

readonly T="$(make_tmp)"
trap 'rm -rf "$T"' EXIT
harness_isolate "$T/wf"
unset CLAUDE_CODE_SESSION_ID 2>/dev/null || true
export CLAUDE_TRANSCRIPT_BASE_DIR="$T/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"

LINT="$SCRIPT_CHECKOUT_ROOT/bin/check-plans-artifacts"
PART_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2434-plans-dir-lint"

make_tree() { mkdir -p "$1/bin" "$1/skills" "$1/hooks" "$1/agents" "$1/rules" "$1/docs"; }

run_source() {
  L_RC=0
  if [ ! -f "$LINT" ]; then L_OUT="implementation absent"; L_RC=127; return; fi
  L_OUT="$(run_with_timeout 30 node "$(np "$LINT")" --source "$(np "$1")" 2>&1)" || L_RC=$?
}

run_dir() {
  L_RC=0
  if [ ! -f "$LINT" ]; then L_OUT="implementation absent"; L_RC=127; return; fi
  L_OUT="$(run_with_timeout 30 node "$(np "$LINT")" --dir "$(np "$1")" 2>&1)" || L_RC=$?
}

# run_source_gate <tree> — the pre-commit form: cwd = the judged tree, no root argument.
# stdout lands in L_OUT, stderr (backslashes folded to /) in L_ERR.
run_source_gate() {
  L_RC=0; L_ERR=""
  if [ ! -f "$LINT" ]; then L_OUT="implementation absent"; L_RC=127; return; fi
  L_OUT="$(cd "$1" && run_with_timeout 30 node "$(np "$LINT")" --source 2>"$T/gate-stderr.txt")" || L_RC=$?
  L_ERR="$(tr '\\' '/' < "$T/gate-stderr.txt")"
}

# The judged tree's own table (#2638): the data file a --source run reads from <root>.
TABLE_REL="hooks/lib/plans-artifact-registry.json"
# The word the "no table in the judged tree" notice carries; a broken table must not print it.
FALLBACK_WORD="fallback"

# make_table_tree <dir> — make_tree plus a copy of the real data file. Returns 1 and says
# so while that file does not exist, so a dependent case fails instead of judging nothing.
make_table_tree() {
  make_tree "$1"
  mkdir -p "$1/hooks/lib"
  if ! cp "$SCRIPT_CHECKOUT_ROOT/$TABLE_REL" "$1/$TABLE_REL" 2>/dev/null; then
    echo "make_table_tree: data file missing in the checkout: $TABLE_REL" >&2
    return 1
  fi
}

# table_tree <label> <dir> — make_table_tree, recording a FAIL under <label> when it cannot.
table_tree() {
  make_table_tree "$2" && return 0
  fail "$1" "fixture: the checkout has no $TABLE_REL to copy"
  return 1
}

# edit_table <tree> <op> [args...] — one edit of <tree>'s table; non-zero when it did not apply.
edit_table() { node "$(np "$T/edit-table.js")" "$(np "$1/$TABLE_REL")" "${@:2}"; }

cat > "$T/edit-table.js" <<'EDITTABLE'
// edit-table.js <file> <op> [args...] — read the JSON table, apply one edit, write it back.
"use strict";
const fs = require("fs");
const [file, op, ...a] = process.argv.slice(2);
const table = JSON.parse(fs.readFileSync(file, "utf8"));
const entryOf = (kind) => {
  const e = [...(table.controlKinds || []), ...(table.artifactKinds || [])].find((x) => x.kind === kind);
  if (!e) throw new Error(`no such kind in the table: ${kind}`);
  return e;
};
const ops = {
  "add-kind": ([list, kind, source, retention]) => table[list].push({ kind, source, retention }),
  "remove-kind": ([kind]) => {
    entryOf(kind);
    for (const list of ["controlKinds", "artifactKinds"]) table[list] = table[list].filter((x) => x.kind !== kind);
  },
  "set-retention": ([kind, value]) => { entryOf(kind).retention = value; },
  "set-source": ([kind, value]) => { entryOf(kind).source = value; },
  "drop-source": ([kind]) => { delete entryOf(kind).source; },
  "delete-key": ([key]) => {
    if (!(key in table)) throw new Error(`no such key in the table: ${key}`);
    delete table[key];
  },
  "add-format-token": ([token]) => table.formatTokens.push(token),
  "add-exception": ([f, pattern, reason]) => table.sourceLintExceptions.push({ file: f, pattern, reason: reason || "" }),
};
if (!ops[op]) throw new Error(`unknown op: ${op}`);
ops[op](a);
fs.writeFileSync(file, `${JSON.stringify(table, null, 2)}\n`);
EDITTABLE

# Write helper JS once before cases to avoid multi-line strings inside case blocks
# (multi-line "..." with if/{ would confuse the case-marker depth counter)
cat > "$T/check-reg.js" << 'REGSCRIPT'
var reg = process.argv[2];
try {
  var r = require(reg);
  var excs = r.SOURCE_LINT_EXCEPTIONS || [];
  var bad = excs.filter(function(e) { return !e.reason; });
  if (bad.length > 0) {
    process.stderr.write("exceptions with empty reason: " + bad.length + "\n");
    process.exit(1);
  }
  process.exit(0);
} catch (e) {
  process.stderr.write("require failed: " + String(e.code || e.message) + "\n");
  process.exit(1);
}
REGSCRIPT

# The registry module retention.sh's driver loads.
REG_JS="$SCRIPT_CHECKOUT_ROOT/hooks/lib/plans-artifact-registry.js"
REG_N="$(np "$REG_JS")"
export REG_N

# check <label> <want> <got> — name-first, so a table row reads as its contract.
check() {
    if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "$3")"; fi
}

trim_f() { printf '%s' "$1" | sed 's/^ *//; s/ *$//'; }

[ -f "$REG_JS" ] || fail "implementation missing: hooks/lib/plans-artifact-registry.js (every retention case fails for this reason)"

# ── cases (part files; each uses the helpers above at source time) ───────────
# shellcheck source=tests/bin/feature-2434-plans-dir-lint/lint.sh
. "$PART_DIR/lint.sh"
# shellcheck source=tests/bin/feature-2434-plans-dir-lint/judged-table.sh
. "$PART_DIR/judged-table.sh"
# shellcheck source=tests/bin/feature-2434-plans-dir-lint/consumers.sh
. "$PART_DIR/consumers.sh"
# shellcheck source=tests/bin/feature-2434-plans-dir-lint/retention.sh
. "$PART_DIR/retention.sh"
# shellcheck source=tests/bin/feature-2434-plans-dir-lint/commit-gate.sh
. "$PART_DIR/commit-gate.sh"

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
[ "$FAIL" -eq 0 ]
