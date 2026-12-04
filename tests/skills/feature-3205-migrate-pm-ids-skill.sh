#!/usr/bin/env bash
# tests/skills/feature-3205-migrate-pm-ids-skill.sh
# Tests: skills/migrate-pm-ids/SKILL.md, skills/migrate/SKILL.md, hooks/lib/askuser-dialog-levels.json
# Tags: TL2, skills, migrate, scope:issue-specific, issue-3205, pm-id, temporary-migration
# Issue #3205: /migrate-pm-ids runs `"$AGENTS_MAIN_ROOT/bin/pm-state" migrate-ids` and branches on
# MIGRATE_IDS=done|residue|busy|refused; a residue is approved only through AskUserQuestion
# (metadata.source=migrate-pm-ids.residue-approve), never by adding --approve-residue on its own.
# The /migrate hub names it in its description and MG-2. The CLI behavior: tests/hooks/feature-3205-pm-id-migration.js.
# TL3 gap: a model actually following the prompt; here the text is checked.
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPBASE="$(make_tmp)"
readonly TMPBASE
trap 'rm -rf "${TMPBASE:?}"' EXIT
harness_isolate "$TMPBASE/iso"

LOCAL_SKILL_MD="$SCRIPT_CHECKOUT_ROOT/skills/migrate-pm-ids/SKILL.md"
HUB_MD="$SCRIPT_CHECKOUT_ROOT/skills/migrate/SKILL.md"
LEVELS_JSON="$SCRIPT_CHECKOUT_ROOT/hooks/lib/askuser-dialog-levels.json"

BODY=""
if [[ -f "$LOCAL_SKILL_MD" ]]; then
  BODY="$(cat "$LOCAL_SKILL_MD")"
fi
MISSING="skills/migrate-pm-ids/SKILL.md does not exist"
[[ -n "$BODY" ]] && MISSING=""

has() { grep -Eqi -- "$2" <<<"$1"; }
check() { if eval "$2"; then pass "$1"; else fail "$1" "${3:-$MISSING}"; fi; }
# lines_with <re> — the lines of the sub-skill that match re.
lines_with() { grep -Ei -- "$1" <<<"$BODY" || true; }

case_begin "B1-frontmatter-name" "skills/migrate-pm-ids/SKILL.md"
FRONT="$(awk 'NR == 1 && $0 == "---" { on = 1; next } on && $0 == "---" { exit } on' <<<"$BODY")"
check "frontmatter carries name: migrate-pm-ids" 'grep -Eqx "name:[[:space:]]*migrate-pm-ids[[:space:]]*" <<<"$FRONT"' "${FRONT:-$MISSING}"
case_end

case_begin "B2-four-results" "skills/migrate-pm-ids/SKILL.md"
for v in done residue busy refused; do
  check "MIGRATE_IDS=$v is a branch" 'has "$BODY" "MIGRATE_IDS=$v([^a-z]|$)"'
done
DONE_LINE="$(lines_with 'MIGRATE_IDS=done')"
check "done reports DONE through migration-status" 'has "$DONE_LINE" "migration-status" && has "$DONE_LINE" "DONE"' "${DONE_LINE:-$MISSING}"
case_end

case_begin "B3-main-root-pm-state" "skills/migrate-pm-ids/SKILL.md"
# The skill text names the main checkout's tool; build the needle in pieces so this test does not join the root itself.
ROOT_REF='$AGENTS_MAIN_ROOT'
TOOL_REF="${ROOT_REF}/bin/pm-state"
check 'runs the main checkout pm-state migrate-ids' 'grep -qF -- "\"${TOOL_REF}\" migrate-ids" <<<"$BODY"'
RELATIVE="$(grep -nE 'bin/pm-state' <<<"$BODY" | grep -vF "$TOOL_REF" || true)"
check "every bin/pm-state call goes through \$AGENTS_MAIN_ROOT (no worktree-relative path)" '[[ -n "$BODY" && -z "$RELATIVE" ]]' "${RELATIVE:-$MISSING}"
case_end

case_begin "B4-residue-approval" "skills/migrate-pm-ids/SKILL.md"
RESIDUE_LINE="$(lines_with 'MIGRATE_IDS=residue')"
check "residue shows RESIDUE_ITEM" 'has "$RESIDUE_LINE" "RESIDUE_ITEM"' "${RESIDUE_LINE:-$MISSING}"
check "residue asks through AskUserQuestion (metadata.source=migrate-pm-ids.residue-approve)" 'has "$BODY" "AskUserQuestion[^.]*metadata\\.source=migrate-pm-ids\\.residue-approve"'
check "approval reruns with --approve-residue <RESIDUE_DIGEST>" 'has "$BODY" "--approve-residue[^.]*RESIDUE_DIGEST"'
APPROVE_LINES="$(lines_with '--approve-residue')"
# The flag's own name holds "approv", so it is cut before the line is judged.
UNTIED="$(sed 's/--approve-residue//g' <<<"$APPROVE_LINES" | grep -Evi -- 'AskUserQuestion|approv|\bnever\b|\bnot\b' || true)"
check "--approve-residue appears only on the approval path" '[[ -n "$APPROVE_LINES" && -z "$UNTIED" ]]' "${UNTIED:-$MISSING}"
check "the skill forbids adding --approve-residue on its own" 'has "$BODY" "(never|do not|don.t)[^.]*(add|pass|append)[^.]*--approve-residue|--approve-residue[^.]*(never|not)[^.]*(automatic|on its own|without)"' "${APPROVE_LINES:-$MISSING}"
case_end

case_begin "B5-busy-refused" "skills/migrate-pm-ids/SKILL.md"
BUSY_LINE="$(lines_with 'MIGRATE_IDS=busy')"
check "busy records nothing" 'has "$BUSY_LINE" "(record|write)s? nothing|nothing[^.]*(record|written)|(do not|never) (record|write)"' "${BUSY_LINE:-$MISSING}"
check "busy leaves it to the next run" 'has "$BUSY_LINE" "next"' "${BUSY_LINE:-$MISSING}"
REFUSED_LINE="$(lines_with 'MIGRATE_IDS=refused')"
check "refused reports REASON and NEXT as is" 'has "$REFUSED_LINE" "REASON" && has "$REFUSED_LINE" "NEXT" && has "$REFUSED_LINE" "as is|as-is|verbatim"' "${REFUSED_LINE:-$MISSING}"
check "refused is a failure" 'has "$REFUSED_LINE" "fail"' "${REFUSED_LINE:-$MISSING}"
DRY_LINE="$(lines_with '--dry-run')"
check "--dry-run runs migration-status only" 'has "$DRY_LINE" "migration-status" && has "$DRY_LINE" "only"' "${DRY_LINE:-$MISSING}"
case_end

case_begin "B6-temporary-markers" "skills/migrate-pm-ids/SKILL.md"
check "an HTML-comment BEGIN temporary marker" 'grep -Eq "<!--.*BEGIN temporary:.*migration.*-->" <<<"$BODY"'
check "an HTML-comment END temporary marker" 'grep -Eq "<!--.*END temporary:.*-->" <<<"$BODY"'
case_end

case_begin "B7-hub-names-migrate-pm-ids" "skills/migrate/SKILL.md"
HUB_DESC="$(grep -E '^description:' "$HUB_MD" || true)"
check "the hub description names /migrate-pm-ids" 'has "$HUB_DESC" "migrate-pm-ids"' "$HUB_DESC"
HUB_MG2="$(awk '/^MG-2\./ { on = 1; print; next } /^MG-[0-9]+\./ || /^## / { on = 0 } on' "$HUB_MD")"
check "the hub MG-2 names migrate-pm-ids" 'has "$HUB_MG2" "migrate-pm-ids"' "$HUB_MG2"
case_end

case_begin "B8-dialog-level-registered" "hooks/lib/askuser-dialog-levels.json"
check "askuser-dialog-levels.json registers migrate-pm-ids.residue-approve" 'grep -Eq "\"id\":[[:space:]]*\"migrate-pm-ids\\.residue-approve\"" "$LEVELS_JSON"' "not registered"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [[ "$FAIL" -gt 0 ]]; then
  exit 1
fi
exit 0
