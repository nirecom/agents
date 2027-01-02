#!/usr/bin/env bash
# reporting-minimum.sh — print the "Reporting minimum" section of skills/_shared/review-criteria.md (#3342).
# The bridge that lets material.js use the emitter of the code review. Exit 1 when the section is missing or blank.
set -euo pipefail

# shellcheck source=../../../lib/codex-review-criteria.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../../../lib/codex-review-criteria.sh"
codex_core_review_criteria_section "Reporting minimum"
