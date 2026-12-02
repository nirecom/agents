# Tests: bin/review-plan-codex
# Tags: codex, review, mock, scope:issue-specific
# Shared mock (no cases): the `codex` CLI stand-in that captures the stdin prompt
# (precedent: tests/bin/feature-review-plan-codex.sh MOCK_BIN + PATH prepend).
# Sets MOCK_BIN / MOCK_BIN_PATH / PROMPT_CAPTURE and aborts the run if the mock is
# not first on PATH, so the real codex CLI is never reached.
# Sourced after common.sh by tests/bin/feature-2154-accepted-tradeoffs-prompt.sh
# and tests/bin/feature-2154-accepted-tradeoffs-wrapper-failure.sh.

MOCK_BIN="$TMPROOT/mock-bin"
mkdir -p "$MOCK_BIN"
PROMPT_CAPTURE="$TMPROOT/codex-prompt.txt"
{
  printf '#!/usr/bin/env bash\n'
  printf 'cat > "%s"\n' "$PROMPT_CAPTURE"
  printf 'echo "APPROVED"\n'
  printf 'echo "coverage is complete"\n'
  printf 'exit 0\n'
} > "$MOCK_BIN/codex"
chmod +x "$MOCK_BIN/codex"
# PATH entries must be POSIX-style: an msys shell cannot resolve a "C:/..."
# entry, so the mock would be skipped and the REAL codex CLI would run.
if command -v cygpath >/dev/null 2>&1; then MOCK_BIN_PATH="$(cygpath -u "$MOCK_BIN")"; else MOCK_BIN_PATH="$MOCK_BIN"; fi

# Guard: a PATH mishap must never fall through to the real codex CLI.
RESOLVED_CODEX="$(PATH="$MOCK_BIN_PATH:$PATH" command -v codex)"
case "$RESOLVED_CODEX" in
  *mock-bin*) : ;;
  *) echo "HARNESS: mock codex not first on PATH (resolved: $RESOLVED_CODEX)"; exit 1 ;;
esac
