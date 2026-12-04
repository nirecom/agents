# shellcheck shell=bash
# Tests: bin/github-issues/migration/commit-migration-artifacts.sh, bin/migrate-needs
# Tags: TL2, bin, migrate, github-issues, scope:issue-specific
# Sourced by tests/bin/feature-2473-commit-path.sh: push retry, pre-staged changes left untouched,
# the --dry-run push line and the push target. Uses common.sh.

# Push retry: a commit whose push failed is pushed by the next run (not with --no-push).
mn_of() { (cd "$1" && node "$MN" --root "$(np "$1")" 2>&1) | tr -d '\r'; }
case_begin "CP-push-retry" "bin/github-issues/migration/commit-migration-artifacts.sh"
R="$(fx push-retry)"
git -C "$R" branch --set-upstream-to=origin/main >/dev/null 2>&1
bare0="$(git -C "$R.git" rev-parse main)"
printf '%s\n' "$DONE_JSON" >"$R/.agents.json"
git -C "$R" config remote.origin.pushurl "$TMPBASE/no-such-remote.git"
bash "$CMA" "$R" --skill migrate >"$TMPBASE/out" 2>&1; rc=$?
check "push retry: the push fails after the commit (exit non-zero, bare repo unchanged)" '[ "$rc" -ne 0 ] && [ "$(count "$R")" -eq 2 ] && committed_clean "$R" && [ "$(git -C "$R.git" rev-parse main)" = "$bare0" ]' "rc=$rc $(tail -3 "$TMPBASE/out")"
mn="$(mn_of "$R")"
check "push retry: bin/migrate-needs reports UNCOMMITTED=0 and UNPUSHED=1" 'grep -qx UNCOMMITTED=0 <<<"$mn" && grep -qx UNPUSHED=1 <<<"$mn"' "$mn"
git -C "$R" config remote.origin.pushurl "$R.git"
bash "$CMA" "$R" --skill migrate --no-push >"$TMPBASE/out" 2>&1; rc=$?
mn="$(mn_of "$R")"
check "push retry --no-push: exit 0, nothing pushed, UNPUSHED stays 1" '[ "$rc" -eq 0 ] && [ "$(git -C "$R.git" rev-parse main)" = "$bare0" ] && grep -qx UNPUSHED=1 <<<"$mn"' "rc=$rc $mn"
bash "$CMA" "$R" --skill migrate >"$TMPBASE/out" 2>&1; rc=$?
mn="$(mn_of "$R")"
check "push retry: the re-run pushes the earlier commit without a new one" '[ "$rc" -eq 0 ] && [ "$(count "$R")" -eq 2 ] && pushed "$R" && grep -q "not on origin yet" "$TMPBASE/out"' "rc=$rc $(tail -3 "$TMPBASE/out")"
check "push retry: bin/migrate-needs then reports UNPUSHED=0" 'grep -qx UNPUSHED=0 <<<"$mn" && grep -qx UNCOMMITTED=0 <<<"$mn"' "$mn"
case_end

case_begin "CP-push-retry-boundaries" "bin/github-issues/migration/commit-migration-artifacts.sh"
R="$(fx push-retry-no-upstream)"
printf '%s\n' "$DONE_JSON" >"$R/.agents.json"
git -C "$R" config remote.origin.pushurl "$TMPBASE/no-such-remote.git"
bash "$CMA" "$R" --skill migrate >/dev/null 2>&1
git -C "$R" config remote.origin.pushurl "$R.git"
bash "$CMA" "$R" --skill migrate >"$TMPBASE/out" 2>&1; rc=$?
check "push retry without upstream: the re-run still pushes (origin refs as the base)" '[ "$rc" -eq 0 ] && [ "$(count "$R")" -eq 2 ] && pushed "$R"' "rc=$rc $(tail -3 "$TMPBASE/out")"
R="$(fx push-retry-other)"
git -C "$R" branch --set-upstream-to=origin/main >/dev/null 2>&1
bare0="$(git -C "$R.git" rev-parse main)"
printf 'changed\n' >"$R/README"
git -C "$R" commit -qam other --no-verify
bash "$CMA" "$R" --skill migrate >"$TMPBASE/out" 2>&1; rc=$?
check "push retry: an unpushed commit outside the allowlist is not pushed" '[ "$rc" -eq 0 ] && [ "$(git -C "$R.git" rev-parse main)" = "$bare0" ] && ! grep -q "not on origin yet" "$TMPBASE/out"' "rc=$rc $(tail -3 "$TMPBASE/out")"
case_end

cma() { bash "$CMA" "$@" >"$TMPBASE/out" 2>&1; rc=$?; }
# ps_fx <name> [json] — sets R: fx with README part-staged and a new text and binary file staged; saves the staged diff and the tree.
ps_fx() {
  R="$(fx "$1")"
  printf 'staged\n' >>"$R/README"; printf 'new\n' >"$R/unrelated.txt"; printf '\000\001\377\n' >"$R/unrelated.bin"
  git -C "$R" add -- README unrelated.txt unrelated.bin; printf 'unstaged\n' >>"$R/README"
  git -C "$R" diff --cached --binary >"$R.staged"; mkdir -p "$R.tree"; cp "$R/README" "$R/unrelated.txt" "$R/unrelated.bin" "$R.tree/"
  [ -z "${2:-}" ] || printf '%s\n' "$DONE_JSON" >"$R/.agents.json"
}
ps_check() {
  git -C "$R" diff --cached --binary -- README unrelated.txt unrelated.bin >"$R.after"
  check "$1: the unrelated staging is byte-identical, README stays part-staged" '[ -s "$R.staged" ] && cmp -s "$R.staged" "$R.after" && [ "$(dirty "$R" README)" = "MM README" ]' "$(git -C "$R" status --porcelain)"
  check "$1: the working tree copies are unchanged" 'cmp -s "$R/README" "$R.tree/README" && cmp -s "$R/unrelated.txt" "$R.tree/unrelated.txt" && cmp -s "$R/unrelated.bin" "$R.tree/unrelated.bin"'
}

case_begin "CP-prestaged-preserved" "bin/github-issues/migration/commit-migration-artifacts.sh"
ps_fx prestaged json
cma "$R" --skill migrate-tests --no-push
check "prestaged: exit 0, the commit holds .agents.json only" '[ "$rc" -eq 0 ] && [ "$(count "$R")" -eq 2 ] && [ "$(head_files "$R")" = ".agents.json" ] && committed_clean "$R"' "rc=$rc files=[$(head_files "$R")] $(tail -3 "$TMPBASE/out")"
ps_check prestaged
case_end

case_begin "CP-prestaged-commit-failure" "bin/github-issues/migration/commit-migration-artifacts.sh"
ps_fx prestaged-fail json
# fx pins core.hooksPath to /dev/null; a path relative to the worktree top makes this hook fire.
git -C "$R" config core.hooksPath .git/hooks; mkdir -p "$R/.git/hooks"
printf '#!/bin/sh\n: >.git/hook-fired\nexit 1\n' >"$R/.git/hooks/pre-commit"; chmod +x "$R/.git/hooks/pre-commit"
cma "$R" --skill migrate-tests --no-push
check "prestaged commit failure: the hook fired, exit non-zero, no new commit" '[ "$rc" -ne 0 ] && [ -e "$R/.git/hook-fired" ] && [ "$(count "$R")" -eq 1 ]' "rc=$rc $(tail -3 "$TMPBASE/out")"
ps_check "prestaged commit failure"
case_end

case_begin "CP-prestaged-nothing-to-commit" "bin/github-issues/migration/commit-migration-artifacts.sh"
ps_fx prestaged-only
bare0="$(git -C "$R.git" rev-parse main)"
cma "$R" --skill migrate-tests
check "prestaged only: exit 0, nothing to commit, no commit, no push" '[ "$rc" -eq 0 ] && grep -q "nothing to commit" "$TMPBASE/out" && [ "$(count "$R")" -eq 1 ] && [ "$(git -C "$R.git" rev-parse main)" = "$bare0" ]' "rc=$rc $(tail -3 "$TMPBASE/out")"
ps_check "prestaged only"
case_end

case_begin "CP-dry-run-push-line" "bin/github-issues/migration/commit-migration-artifacts.sh"
E="$TMPBASE/dry-push-no-commit"; harness_git_init "$E"; R="$(fx dry-push)"
for d in "$E" "$R"; do
  cma "$d" --skill migrate-tests --dry-run --no-push
  check "dry-run --no-push ${d##*/}: exit 0, no would push line" '[ "$rc" -eq 0 ] && [ "$(grep -c "would push" "$TMPBASE/out")" -eq 0 ]' "rc=$rc $(cat "$TMPBASE/out")"
  cma "$d" --skill migrate-tests --dry-run
  check "dry-run ${d##*/}: exit 0, one would push line, every line a plan line" '[ "$rc" -eq 0 ] && [ "$(grep -c "would push" "$TMPBASE/out")" -eq 1 ] && ! grep -qvE "^(\[dry-run\] |  - )" "$TMPBASE/out"' "rc=$rc $(cat "$TMPBASE/out")"
done
check "dry-run: the would push line of R (run last) names origin and the branch" 'grep -Fxq "[dry-run] would push: origin main" "$TMPBASE/out"' "$(cat "$TMPBASE/out")"
case_end

# pt_fx <name> <0|1> — sets R: on branch feature (1: pushed at the base), with an allowlist commit on origin/main, the upstream.
pt_fx() {
  R="$(fx "$1")"; git -C "$R" checkout -q -b feature
  [ "$2" = 0 ] || git -C "$R" push -q origin feature 2>/dev/null
  printf '%s\n' "$DONE_JSON" >"$R/.agents.json"; git -C "$R" add .agents.json; git -C "$R" commit -q --no-verify -m settings
  git -C "$R" push -q origin HEAD:main 2>/dev/null; git -C "$R" branch --set-upstream-to=origin/main >/dev/null 2>&1
}
case_begin "CP-push-target" "bin/github-issues/migration/commit-migration-artifacts.sh"
for up in main none; do
  pt_fx "pt-$up" 1
  [ "$up" = none ] && git -C "$R" branch --unset-upstream
  cma "$R" --skill migrate
  check "push target (upstream $up): origin/feature behind, the commit on origin/main: the re-run pushes feature" '[ "$rc" -eq 0 ] && [ "$(count "$R")" -eq 2 ] && [ "$(git -C "$R.git" rev-parse feature)" = "$(git -C "$R" rev-parse HEAD)" ] && grep -q "not on origin yet" "$TMPBASE/out"' "rc=$rc $(tail -3 "$TMPBASE/out")"
done
pt_fx pt-synced 1
git -C "$R" push -q origin feature HEAD~1:refs/heads/base 2>/dev/null; git -C "$R" branch --set-upstream-to=origin/base >/dev/null 2>&1
cma "$R" --skill migrate
check "push target: origin/feature in sync, the upstream origin/base behind: no push" '[ "$rc" -eq 0 ] && ! grep -q "not on origin yet" "$TMPBASE/out"' "rc=$rc $(tail -3 "$TMPBASE/out")"
pt_fx pt-fresh 0
cma "$R" --skill migrate
check "push target: no origin/feature, the commit on origin/main: a freshly cut branch is not pushed" '[ "$rc" -eq 0 ] && ! git -C "$R.git" rev-parse -q --verify refs/heads/feature >/dev/null && ! grep -q "not on origin yet" "$TMPBASE/out"' "rc=$rc $(tail -3 "$TMPBASE/out")"
case_end
