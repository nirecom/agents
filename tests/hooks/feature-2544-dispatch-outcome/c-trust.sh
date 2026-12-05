# shellcheck shell=bash
# tests/hooks/feature-2544-dispatch-outcome/c-trust.sh
# Tests: hooks/workflow-run-tests/dispatch-outcome.js
# Tags: workflow, run-tests, worker-dispatch, outcome-file, hook, security, trust-boundary, tl2, scope:issue-specific
# Sourced after c-trust-kit.sh by ../feature-2544-dispatch-outcome-trust.sh and
# ../feature-2544-dispatch-outcome-trust-envelope.sh; each parent sets F2544_C_ROWS to its half of the rows.
# An outcome file is only an observation when every trust condition holds. Each
# untrusted row is paired with its repair: the same session completes once the one
# defect is removed, so a row cannot pass merely because nothing is ingested at all.
# The symlink case is in c2-trust-symlink.sh; identity and failing lists in c3-trust-identity-and-lists.sh.

case_begin "untrusted-outcome-is-no-observation" "hooks/workflow-run-tests/dispatch-outcome.js"
f2544_c_untrusted_rows "${F2544_C_ROWS[@]}"
case_end
