#!/usr/bin/env bash
# finding-key.sh — sourced by the issue-create scripts that take --finding-key.
# is_finding_key <value>: true for 8 lowercase hex digits; KEY_RE of hooks/lib/finding-approval.js owns
# the meaning. A value such as `deadbeef,12` would otherwise join a comma ref list as line number 12.

is_finding_key() {
    [[ "${1-}" =~ ^[0-9a-f]{8}$ ]]
}
