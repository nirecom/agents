#!/usr/bin/env bash
# bin/lib/mutation-probe-copy.sh — copy helpers sourced by bin/mutation-probe.sh (#2488).
# The probe mutates copies under its own temp root, so the checkout under test is only read.
#   mp_copy_target <src> <dst>  copy one file, creating the parent directory of <dst>
#   mp_copy_tree <src> <dst>    copy every top-level entry of <src> except .git and .worktree-backup

mp_copy_target() {
    local src="${1:?}" dst="${2:?}"
    mkdir -p "$(dirname "$dst")" && cp "$src" "$dst"
}

mp_copy_tree() {
    local src="${1:?}" dst="${2:?}" entry name
    for entry in "$src"/* "$src"/.[!.]* "$src"/..?*; do
        [[ -e "$entry" || -L "$entry" ]] || continue
        name="${entry##*/}"
        [[ "$name" == ".git" || "$name" == ".worktree-backup" ]] && continue
        cp -R "$entry" "$dst/" || return 1
    done
}
