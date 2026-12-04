# shellcheck shell=bash
# Tests: skills/migrate-tracker/scripts/run-issue-setup.sh
# Tags: TL2, bin, migrate, github-issues, scope:issue-specific
# Sourced by tests/bin/feature-2473-commit-path.sh: /migrate-tracker on a gitlab origin, and --dry-run
# of labels / ensure-project / record-done on github and gitlab. Uses common.sh.

# /migrate-tracker on a gitlab origin: labels go through glab label create, the board step says
# that Content Date has no GitLab counterpart and skips it, and gh is never started. The case has
# its own PATH dir (a glab mock first, gh as a stub that exits 97), so forge.log stays the record
# of the cases above. Assumed surface (the plan names none): the host comes from --root's origin,
# and the labels come from the script checkout's .github/labels.yml as on GitHub.
GL_BIN="$TMPBASE/gitlab-bin"
mkdir -p "$GL_BIN"
export CP_GL_DIR="$TMPBASE"
# glab api answers a write to .../boards with board 5, a write to .../lists with list 3, a read of
# labels with the two fixture labels, a read of a board's lists with one list for status:migrated
# (id 12, so the post-create check finds every status:* label listed), any other read with [].
cat >"$GL_BIN/glab" <<'GLAB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$CP_GL_DIR/glab.log"
[ "$1" = api ] || exit 0
w=0
case " $* " in *" -X POST "*|*" -XPOST "*|*" --method POST "*|*" --method=POST "*|*" -f "*|*" -F "*|*" --field "*|*" --raw-field "*|*" --field="*|*" --raw-field="*) w=1 ;; esac
case "$w:$*" in
  1:*lists*) echo '{"id":3}' ;;
  1:*boards*) echo '{"id":5,"name":"board"}' ;;
  0:*boards/*/lists*) echo '[{"id":3,"label":{"id":12,"name":"status:migrated"}}]' ;;
  0:*labels*) echo '[{"id":11,"name":"type:task"},{"id":12,"name":"status:migrated"}]' ;;
  *) echo '[]' ;;
esac
exit 0
GLAB
printf '#!/usr/bin/env bash\nprintf "gh %%s\\n" "$*" >>"%s/forbidden.log"\necho "gh must not be started for a gitlab origin" >&2\nexit 97\n' "$TMPBASE" >"$GL_BIN/gh"
chmod +x "$GL_BIN/glab" "$GL_BIN/gh"
FAKE_GL="$TMPBASE/fake-checkout-gitlab"
GL_LABELS='- name: "type:task"\n  color: "0e8a16"\n  description: "task"\n- name: "status:migrated"\n  color: "cccccc"\n  description: "migrated"\n'
GL_WRITE_RE='(^| )(-X ?POST|--method[ =]POST|-[fF]|--(raw-)?field)( |=|$)'
# gl_board_made <glab log> — the log holds a glab api write to a project's boards and one to a
# board's lists (the GitLab counterpart of the board and its label lists).
gl_board_made() {
  grep -E '^api ' "$1" 2>/dev/null | grep -E "$GL_WRITE_RE" | grep -qE 'boards( |$)' &&
    grep -E '^api ' "$1" 2>/dev/null | grep -E "$GL_WRITE_RE" | grep -qE 'boards/[^ ]+/lists( |$)'
}

case_begin "CP-gitlab-board-check-rejects" "skills/migrate-tracker/scripts/run-issue-setup.sh"
GLN="$TMPBASE/glab-negative"
mkdir -p "$GLN"
printf 'label create type:task\napi projects/o%%2Fr/boards\napi projects/o%%2Fr/labels\n' >"$GLN/labels-only.log"
printf 'api projects/o%%2Fr/boards -X POST -f name=board\n' >"$GLN/board-no-list.log"
printf 'api projects/o%%2Fr/boards/5/lists -X POST -f label_id=11\n' >"$GLN/list-no-board.log"
printf 'api projects/o%%2Fr/boards -X POST -f name=board\napi projects/o%%2Fr/boards/5/lists -f label_id=11\n' >"$GLN/both.log"
for neg in labels-only board-no-list list-no-board; do
  check "board check: a glab log with $neg is not a made board" '! gl_board_made "$GLN/$neg.log"' "$(cat "$GLN/$neg.log")"
done
check "board check: a glab log with both writes is a made board" 'gl_board_made "$GLN/both.log"'
case_end

case_begin "CP-tracker-gitlab" "skills/migrate-tracker/scripts/run-issue-setup.sh"
if ! ris_ready; then
  fail "CP-tracker-gitlab" "$NO_RIS"
else
  cp -R "$FAKE" "$FAKE_GL"
  # shellcheck disable=SC2059  # the format is the fixture text itself
  printf -- "$GL_LABELS" >"$FAKE_GL/.github/labels.yml"
  R="$(fx tracker-gitlab)"
  git -C "$R" remote set-url origin git@gitlab.com:o/r.git
  rm -f "$TMPBASE/glab.log" "$TMPBASE/forbidden.log"
  PATH="$GL_BIN:$PATH" bash "$FAKE_GL/$RIS_REL" --step labels --repo o/r --root "$R" >"$TMPBASE/out" 2>&1; rc=$?
  n_label="$(grep -c 'label create' "$TMPBASE/glab.log" 2>/dev/null)"
  check "tracker gitlab labels: succeeds with one glab label create per labels.yml entry" '[ "$rc" -eq 0 ] && [ "${n_label:-0}" -eq 2 ]' "rc=$rc glab=[$(cat "$TMPBASE/glab.log" 2>/dev/null)] $(tail -3 "$TMPBASE/out")"
  check "tracker gitlab labels: gh is never started" '[ ! -s "$TMPBASE/forbidden.log" ]' "$(cat "$TMPBASE/forbidden.log" 2>/dev/null)"
  rm -f "$TMPBASE/forbidden.log" "$TMPBASE/glab.log"
  PATH="$GL_BIN:$PATH" bash "$FAKE_GL/$RIS_REL" --step ensure-project --repo o/r --root "$R" >"$TMPBASE/out" 2>&1; rc=$?
  check "tracker gitlab board: succeeds and says the Content Date step is skipped" '[ "$rc" -eq 0 ] && grep -i "content date" "$TMPBASE/out" | grep -qi "skip"' "rc=$rc $(tail -5 "$TMPBASE/out")"
  check "tracker gitlab board: glab api creates a board and a label list on it" 'gl_board_made "$TMPBASE/glab.log"' "glab=[$(cat "$TMPBASE/glab.log" 2>/dev/null)]"
  check "tracker gitlab board: gh is never started" '[ ! -s "$TMPBASE/forbidden.log" ]' "$(cat "$TMPBASE/forbidden.log" 2>/dev/null)"
fi
case_end

# --dry-run: labels / ensure-project / record-done print "[dry-run] would ..." and exit 0 with no
# gh / glab start (MOCK_BIN logs any to forge.log), no .agents.json, no commit and no push.
case_begin "CP-tracker-dry-run" "skills/migrate-tracker/scripts/run-issue-setup.sh"
if ! ris_ready; then
  fail "CP-tracker-dry-run" "$NO_RIS"
else
  for spec in "github|https://github.com/o/r.git" "gitlab|git@gitlab.com:o/r.git"; do
    host="${spec%%|*}"
    R="$(fx "dry-$host")"
    git -C "$R" remote set-url origin "${spec#*|}"
    n0="$(count "$R")"
    bare0="$(git -C "$R.git" rev-parse main)"
    for step in labels ensure-project record-done; do
      bash "$FAKE/$RIS_REL" --step "$step" --repo o/r --root "$R" --dry-run >"$TMPBASE/out" 2>&1; rc=$?
      check "dry-run $host $step: exit 0 with a [dry-run] would line" '[ "$rc" -eq 0 ] && grep -q "^\[dry-run\] would" "$TMPBASE/out"' "rc=$rc $(tail -3 "$TMPBASE/out")"
      check "dry-run $host $step: no .agents.json, no commit, no push, no gh / glab" '[ ! -e "$R/.agents.json" ] && [ "$(count "$R")" -eq "$n0" ] && [ "$(git -C "$R.git" rev-parse main)" = "$bare0" ] && [ ! -s "$TMPBASE/forge.log" ]' "forge=[$(cat "$TMPBASE/forge.log" 2>/dev/null)]"
    done
  done
  R="$(fx dry-plan)"
  bash "$FAKE/$RIS_REL" --step record-done --repo o/r --root "$R" --dry-run >"$TMPBASE/out" 2>&1
  check "dry-run record-done: the plan says commit and push" 'grep -q "commit and push" "$TMPBASE/out"' "$(cat "$TMPBASE/out")"
  bash "$FAKE/$RIS_REL" --step record-done --repo o/r --root "$R" --dry-run --no-push >"$TMPBASE/out" 2>&1
  check "dry-run record-done --no-push: the plan commits without a push" 'grep -q "would set migrate.tracker done" "$TMPBASE/out" && ! grep -q push "$TMPBASE/out"' "$(cat "$TMPBASE/out")"
  (cd "$R" && bash "$FAKE/$RIS_REL" --step labels --repo o/r --dry-run) >"$TMPBASE/out" 2>&1; rc=$?
  check "dry-run labels without --root: exit 0, github plan" '[ "$rc" -eq 0 ] && grep -q "^\[dry-run\] would sync the labels of o/r (github)" "$TMPBASE/out"' "rc=$rc $(cat "$TMPBASE/out")"
  bash "$FAKE/$RIS_REL" --step record-done --repo other/x --root "$R" --dry-run >"$TMPBASE/out" 2>&1; rc=$?
  check "dry-run record-done with an origin mismatch: exit 2, no plan line" '[ "$rc" -eq 2 ] && ! grep -q "dry-run" "$TMPBASE/out"' "rc=$rc $(cat "$TMPBASE/out")"
  (cd "$R" && bash "$FAKE/$RIS_REL" --step record-done --repo o/r --dry-run) >"$TMPBASE/out" 2>&1; rc=$?
  check "dry-run record-done without --root: exit 2" '[ "$rc" -eq 2 ]' "rc=$rc $(cat "$TMPBASE/out")"
  for board in 0 1; do
    GH_MOCK_PROJECT_RC="$board" bash "$FAKE/$RIS_REL" --step check-project --repo o/r --root "$R" --dry-run >"$TMPBASE/out" 2>&1; rc=$?
    check "dry-run check-project still reads the board (mock rc=$board)" '[ "$rc" -eq "$board" ]' "rc=$rc $(cat "$TMPBASE/out")"
  done
  check "dry-run refusals and plans wrote nothing" '[ ! -e "$R/.agents.json" ] && [ "$(count "$R")" -eq 1 ]'
fi
case_end
