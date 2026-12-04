# shellcheck shell=bash
# Tests: bin/github-issues/migration/orchestrate/label-setup.sh
# Tags: TL2, bin, migrate, github-issues, scope:issue-specific
# Sourced by tests/bin/feature-2473-commit-path.sh: label-setup.sh (orchestrate.sh Step 1) per host,
# on a sync failure and under --dry-run. Uses common.sh.

# label-setup.sh (orchestrate.sh Step 1) from a fixture checkout whose sync-labels.sh and
# bootstrap-labels.sh are stubs logging "<name> <cwd> <args>" (sync exits LS_SYNC_RC).
LS_REL="bin/github-issues/migration/orchestrate/label-setup.sh"
LSF="$TMPBASE/label-setup-checkout"
mkdir -p "$LSF/${LS_REL%/*}" "$LSF/.github/ISSUE_TEMPLATE"
cp "$SCRIPT_CHECKOUT_ROOT/$LS_REL" "$LSF/$LS_REL"
printf 'labels: []\n' >"$LSF/.github/labels.yml"
printf 'name: task\n' >"$LSF/.github/ISSUE_TEMPLATE/task.yml"
for s in sync-labels bootstrap-labels; do
  printf '#!/usr/bin/env bash\nprintf "%s %%s %%s\\n" "$PWD" "$*" >>"%s/ls.log"\n[ %s = sync-labels ] && exit "${LS_SYNC_RC:-0}"\nexit 0\n' "$s" "$TMPBASE" "$s" >"$LSF/bin/github-issues/$s.sh"
done
# ls_run <name> <host> [--dry-run] — label-setup.sh on an empty target T; sets rc, output in out.
ls_run() {
  T="$TMPBASE/ls-$1"
  rm -rf "$T" "$TMPBASE/ls.log"
  mkdir -p "$T"
  bash "$LSF/$LS_REL" "$T" "$2" ${3:+"$3"} >"$TMPBASE/out" 2>&1; rc=$?
}
lslog() { cat "$TMPBASE/ls.log" 2>/dev/null; }

case_begin "CP-label-setup-hosts" "bin/github-issues/migration/orchestrate/label-setup.sh"
ls_run gitlab gitlab
check "label-setup gitlab: syncs the checkout's labels.yml in the target, no bootstrap" '[ "$rc" -eq 0 ] && [ "$(lslog)" = "sync-labels $T $LSF/.github/labels.yml" ]' "rc=$rc log=[$(lslog)] $(tail -2 "$TMPBASE/out")"
check "label-setup gitlab: no .github/ in the target" '[ ! -e "$T/.github" ]' "$(ls -A "$T")"
ls_run github github
check "label-setup github: bootstrap --no-sync, then sync of .github/labels.yml in the target" '[ "$rc" -eq 0 ] && lslog | head -1 | grep -q "^bootstrap-labels .* $T --no-sync$" && [ "$(lslog | sed -n 2p)" = "sync-labels $T .github/labels.yml" ]' "rc=$rc log=[$(lslog)]"
check "label-setup github: the issue templates are copied" '[ -f "$T/.github/ISSUE_TEMPLATE/task.yml" ]'
case_end

case_begin "CP-label-setup-sync-failure" "bin/github-issues/migration/orchestrate/label-setup.sh"
for host in gitlab github; do
  LS_SYNC_RC=1 ls_run "fail-$host" "$host"
  check "label-setup $host: a failed sync exits 1 with the ERROR line" '[ "$rc" -eq 1 ] && grep -q "^ERROR: label sync failed ($host)" "$TMPBASE/out"' "rc=$rc $(cat "$TMPBASE/out")"
  check "label-setup $host: no issue template after a failed sync" '[ ! -e "$T/.github/ISSUE_TEMPLATE" ]'
done
case_end

case_begin "CP-label-setup-unknown-host" "bin/github-issues/migration/orchestrate/label-setup.sh"
for mode in "" --dry-run; do
  ls_run "unknown$mode" unknown "$mode"
  check "label-setup unknown ${mode:-live}: notice and exit 0, nothing run or written" '[ "$rc" -eq 0 ] && grep -q "unknown" "$TMPBASE/out" && grep -q "skipped" "$TMPBASE/out" && [ -z "$(lslog)" ] && [ -z "$(ls -A "$T")" ]' "rc=$rc $(cat "$TMPBASE/out") log=[$(lslog)]"
done
case_end

case_begin "CP-label-setup-dry-run" "bin/github-issues/migration/orchestrate/label-setup.sh"
for spec in github:3 gitlab:1; do
  ls_run "dry-${spec%%:*}" "${spec%%:*}" --dry-run
  n="$(grep -c '^\[dry-run\] would' "$TMPBASE/out")"
  check "label-setup ${spec%%:*} --dry-run: ${spec#*:} planned line(s), nothing run or written" '[ "$rc" -eq 0 ] && [ "$n" -eq "${spec#*:}" ] && [ -z "$(lslog)" ] && [ -z "$(ls -A "$T")" ]' "rc=$rc n=$n $(cat "$TMPBASE/out")"
done
check "label-setup gitlab --dry-run: the one line is the sync" 'grep -q "^\[dry-run\] would run in .*sync-labels\.sh" "$TMPBASE/out"' "$(cat "$TMPBASE/out")"
case_end
