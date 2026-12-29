# tests/bin/feat-2529-glossary-ledger-tag/no-ledger.sh
# T8-11: clarify_intent and review_docs have no ledger. Their recorded check depends only on the
# deterministic scan — tagged concerns in every other format's ledger change
# neither the exit code, the fingerprint nor the findings.

LT_DRIFT_CLI="$LT_AGENTS_N/bin/check-glossary-drift"
LT_NL_REPO="$LT_ROOT/nl-repo"
harness_git_init "$LT_NL_REPO"
git -C "$LT_NL_REPO" config core.autocrlf false
mkdir -p "$LT_NL_REPO/docs"
printf '# Notes\n\nThe foo-bar flow is described here.\n' > "$LT_NL_REPO/docs/notes.md"
git -C "$LT_NL_REPO" add docs/notes.md

# lt_nl_record <sid> <step> — run --record from the fixture repo; prints "rc|fingerprint|findings".
lt_nl_record() {
  local rc=0 fp fd
  ( cd "$LT_NL_REPO" && CLAUDE_PROJECT_DIR="$LT_NL_REPO" run_with_timeout 60 node "$LT_DRIFT_CLI" --session "$1" --step "$2" --record ) >/dev/null 2>&1 || rc=$?
  fp="$(run_with_timeout 30 node "$LT_WST" "$LT_AGENTS_N" path "$1" "$2" glossary_check fingerprint 2>/dev/null)"
  fd="$(run_with_timeout 30 node "$LT_WST" "$LT_AGENTS_N" path "$1" "$2" glossary_check findings 2>/dev/null)"
  printf '%s|%s|%s' "$rc" "$fp" "$fd"
}

# lt_nl_approve <sid> — a session whose intent.md, as written now, was approved: a step after
# clarify_intent reads the ## Glossary rows of an approved intent only (#3314).
lt_nl_approve() {
  local out
  out="$(run_with_timeout 30 node -e '
    const [, root, sid, cwd] = process.argv;
    const F = require(root + "/tests/lib/glossary-check-fixture");
    F.writeState(sid, { steps: { workflow_init: "complete", clarify_intent: "complete" }, approve: ["clarify_intent"], cwd });
  ' "$LT_AGENTS_N" "$1" "$(np "$LT_NL_REPO")" 2>&1)"
  [ -z "$out" ] || fail "fixture: the intent of $1 is approved" "$out"
}

for step in clarify_intent review_docs; do
  sid="$(lt_sid nl "$step")"
  printf '# Intent\n\n## Issues\n\n- #1: fixture\n\n## Glossary\n\n| Term | Category | Definition |\n|---|---|---|\n| foo bar | user | A fixture term. |\n\n## Background/Motivation\n\nThe foo-bar flow and the Foo Bar flow.\n' > "$WORKFLOW_PLANS_DIR/$sid-intent.md"
  [ "$step" = clarify_intent ] || lt_nl_approve "$sid"
  first="$(lt_nl_record "$sid" "$step")"
  rc="${first%%|*}"; rest="${first#*|}"; fp="${rest%%|*}"
  # node exits 1 on a missing script too, so rc alone does not prove the CLI ran.
  if [ ! -f "$SCRIPT_CHECKOUT_ROOT/bin/check-glossary-drift" ]; then fail "$step: --record ran" "bin/check-glossary-drift missing"
  else case "$rc" in 0|1) pass "$step: --record ran (rc=$rc)" ;; *) fail "$step: --record ran" "rc=$rc out=$first" ;; esac; fi
  if [ -n "$fp" ] && [ "$fp" != "(absent)" ]; then pass "$step: a fingerprint was recorded"
  else fail "$step: a fingerprint was recorded" "got=$fp"; fi
  for fmt in $LT_FORMATS; do lt_build "$sid" "$fmt"; done
  second="$(lt_nl_record "$sid" "$step")"
  # Two absent records are equal without proving anything; compare only a real record.
  if [ -z "$fp" ] || [ "$fp" = "(absent)" ]; then fail "$step: tagged ledgers change neither rc, fingerprint nor findings" "no first record to compare"
  else lt_eq "$step: tagged ledgers change neither rc, fingerprint nor findings" "$first" "$second"; fi
done
