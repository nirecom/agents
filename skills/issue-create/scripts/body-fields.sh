#!/usr/bin/env bash
# body-fields.sh <body-file>
# Prints two lines: the Background and the Changes field of an issue body, each empty when it is missing.
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
# shellcheck source=../../../bin/github-issues/lib/extract-field.sh
source "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib/extract-field.sh"

# shellcheck disable=SC2034 # extract_field reads BODY.
BODY="$(cat -- "${1:?body file required}")"
extract_field Background
extract_field Changes
