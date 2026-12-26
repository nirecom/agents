#!/usr/bin/env bash
# tests/skills/feature-3353-detect-restart-installer.sh
# Tests: skills/worktree-end/scripts/detect-restart.sh, skills/worktree-end/scripts/detect-restart-installer.js
# Tags: scope:issue-specific, TL2, test-lang-exception:e2e, worktree-end, detect-restart, installer-rerun, deployed-sources, post-merge, pwsh-not-required
#
# #3353: installer_rerun follows how a changed path is deployed (install/deployed-sources.txt of the
# PR side, before and after the PR), not whether it lies under install/. Every scenario enters
# through detect-restart.sh with a stub gh and a real git fixture repo as the PR worktree.
# TL3 gap: the real GitHub API answers (jq shapes, pagination) are stubbed; checked at
# WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
FX="$(make_tmp)"; readonly FX
trap 'cd / || true; rm -rf "$FX"' EXIT
harness_isolate "$FX"
export TEST_FIXTURE_GROUP=feature-3353-detect-restart-installer
GROUP_DIR="$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-3353-detect-restart-installer"
# shellcheck source=../lib/detect-restart-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/detect-restart-fixture.sh"
# shellcheck source=feature-3353-detect-restart-installer/_lib.sh
. "$GROUP_DIR/_lib.sh"
# shellcheck source=feature-3353-detect-restart-installer/roles.sh
. "$GROUP_DIR/roles.sh"
# shellcheck source=feature-3353-detect-restart-installer/launchers.sh
. "$GROUP_DIR/launchers.sh"
# shellcheck source=feature-3353-detect-restart-installer/limits.sh
. "$GROUP_DIR/limits.sh"

# The script checkout: a copy of the scripts under test and hooks/lib, with a declaration that
# contradicts the PR side of every scenario.
SCRIPT_REL="skills/worktree-end/scripts/detect-restart.sh"
CHECKOUT="$FX/checkout"
CHECKOUT_SCRIPT="$CHECKOUT/$SCRIPT_REL"
mkdir -p "$CHECKOUT/skills/worktree-end" "$CHECKOUT/hooks"
cp -r "$SCRIPT_CHECKOUT_ROOT/skills/worktree-end/scripts" "$CHECKOUT/skills/worktree-end/"
cp -r "$SCRIPT_CHECKOUT_ROOT/hooks/lib" "$CHECKOUT/hooks/"
write_file "$CHECKOUT" "$DECL_REL" $'copy-source notes.md required\nruntime-data conf/app.conf required'
if ! dr_init "$FX" || ! make_template "$FX/template"; then
  echo "fixture setup failed" >&2
  exit 1
fi

start_groups t_pr_side_declaration_only t_no_rerun_categories t_unclassified_path t_copy_and_unknown_role \
  t_symlink_source_existence t_symlink_directory_entry t_launcher_source t_launcher_list \
  t_declarations_differ t_overlapping_rows t_entry_installer t_no_entry_installer t_fetch_failure \
  t_paginated_file_list t_declaration_missing t_declaration_unreadable t_declaration_malformed \
  t_judged_reason_wins t_helper_gives_no_line t_view_failure_keeps_stage_c \
  t_declaration_malformed_path t_file_entry_incomplete

case_begin "pr-side-declaration-only" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_pr_side_declaration_only
case_end

case_begin "no-rerun-categories" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_no_rerun_categories
case_end

case_begin "unclassified-path" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_unclassified_path
case_end

case_begin "copy-and-unknown-role" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_copy_and_unknown_role
case_end

case_begin "symlink-source-existence" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_symlink_source_existence
case_end

case_begin "symlink-directory-entry" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_symlink_directory_entry
case_end

case_begin "launcher-source" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_launcher_source
case_end

case_begin "launcher-list" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_launcher_list
case_end

case_begin "declarations-differ" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_declarations_differ
case_end

case_begin "overlapping-rows" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_overlapping_rows
case_end

case_begin "entry-installer" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_entry_installer
case_end

case_begin "no-entry-installer-or-no-pr" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_no_entry_installer
case_end

case_begin "fetch-failure" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_fetch_failure
case_end

case_begin "paginated-file-list" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_paginated_file_list
case_end

case_begin "declaration-missing" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_declaration_missing
case_end

case_begin "declaration-unreadable" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_declaration_unreadable
case_end

case_begin "declaration-malformed" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_declaration_malformed
case_end

case_begin "declaration-malformed-path" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_declaration_malformed_path
case_end

case_begin "file-entry-incomplete" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_file_entry_incomplete
case_end

case_begin "judged-reason-wins" "skills/worktree-end/scripts/detect-restart-installer.js"
report t_judged_reason_wins
case_end

case_begin "helper-gives-no-line" "skills/worktree-end/scripts/detect-restart.sh"
report t_helper_gives_no_line
case_end

case_begin "view-failure-keeps-stage-c" "skills/worktree-end/scripts/detect-restart.sh"
report t_view_failure_keeps_stage_c
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
