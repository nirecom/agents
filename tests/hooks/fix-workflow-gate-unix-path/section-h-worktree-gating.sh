# L3 gap (what this section does NOT catch):
# - That additionalDirectories detection fires correctly during a real Claude Code
#   session switching between linked worktrees (live hook dispatch path)
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration
# ============================================================
# Section H: additionalDirectories detection tests
# ============================================================
echo ""
echo "=== H. additionalDirectories detection tests ==="

# All under TMPDIR_BASE, so the EXIT trap in _setup.sh cleans them up.
TMPDIR_PRIMARY_UNIX="$TMPDIR_BASE/h-primary"
TMPDIR_SIBLING_UNIX="$TMPDIR_BASE/h-sibling"
FAKE_HOME_UNIX="$TMPDIR_BASE/h-home"
mkdir -p "$TMPDIR_PRIMARY_UNIX" "$TMPDIR_SIBLING_UNIX" "$FAKE_HOME_UNIX/.claude"
# Convert to Windows-native paths for Node.js (Git Bash /tmp/ is not visible to Node)
TMPDIR_PRIMARY_WIN="$(to_win_path "$TMPDIR_PRIMARY_UNIX")"
TMPDIR_SIBLING_WIN="$(to_win_path "$TMPDIR_SIBLING_UNIX")"
FAKE_HOME_WIN="$(to_win_path "$FAKE_HOME_UNIX")"
# Normalize backslashes → forward slashes for JSON and comparison
TMPDIR_PRIMARY_JS="${TMPDIR_PRIMARY_WIN//\\//}"
TMPDIR_SIBLING_JS="${TMPDIR_SIBLING_WIN//\\//}"

# Init two bare git repos (use Unix paths for git commands — Git Bash handles them).
# `-c core.hooksPath=` neutralizes the globally-configured agents pre-commit hook so
# it does not fire inside these throwaway temp repos (which look like main worktrees
# to the hook because --git-common-dir == --git-dir).
git -C "$TMPDIR_PRIMARY_UNIX" init -q
git -C "$TMPDIR_PRIMARY_UNIX" -c core.hooksPath= commit --allow-empty -q -m "init"
git -C "$TMPDIR_SIBLING_UNIX" init -q
git -C "$TMPDIR_SIBLING_UNIX" -c core.hooksPath= commit --allow-empty -q -m "init"

# findAdditionalDirectories() reads <os.homedir()>/.claude/settings.json first, so a fake
# home passed to the node calls is enough; the real settings files are never touched.
printf '{"permissions":{"additionalDirectories":["%s"]}}' "$TMPDIR_SIBLING_JS" > "$FAKE_HOME_UNIX/.claude/settings.json"

# H1: primary has staged changes → return primary
touch "$TMPDIR_PRIMARY_UNIX/file.txt"
git -C "$TMPDIR_PRIMARY_UNIX" add file.txt
result=$(
  HOME="$FAKE_HOME_UNIX" USERPROFILE="$FAKE_HOME_WIN" CLAUDE_PROJECT_DIR="$TMPDIR_PRIMARY_JS" HOOK_PATH="$HOOK_WIN" run_with_timeout node --input-type=module <<'EOF'
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { resolveRepoDir } = require(process.env.HOOK_PATH);
process.stdout.write(resolveRepoDir('git commit -m "test"'));
EOF
)
git -C "$TMPDIR_PRIMARY_UNIX" restore --staged file.txt
if [ "$result" = "$TMPDIR_PRIMARY_JS" ]; then
  echo "  PASS: H1: staged in primary -> returns primary"
  PASS=$((PASS + 1))
else
  echo "  FAIL: H1: expected '$TMPDIR_PRIMARY_JS', got '$result'"
  FAIL=$((FAIL + 1))
  ERRORS+=("H1: staged in primary -> returns primary")
fi

# H2: only sibling has staged changes → return sibling
touch "$TMPDIR_SIBLING_UNIX/file.txt"
git -C "$TMPDIR_SIBLING_UNIX" add file.txt
result=$(
  HOME="$FAKE_HOME_UNIX" USERPROFILE="$FAKE_HOME_WIN" CLAUDE_PROJECT_DIR="$TMPDIR_PRIMARY_JS" HOOK_PATH="$HOOK_WIN" run_with_timeout node --input-type=module <<'EOF'
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { resolveRepoDir } = require(process.env.HOOK_PATH);
process.stdout.write(resolveRepoDir('git commit -m "test"'));
EOF
)
git -C "$TMPDIR_SIBLING_UNIX" restore --staged file.txt
if [ "$result" = "$TMPDIR_SIBLING_JS" ]; then
  echo "  PASS: H2: staged only in sibling -> returns sibling"
  PASS=$((PASS + 1))
else
  echo "  FAIL: H2: expected '$TMPDIR_SIBLING_JS', got '$result'"
  FAIL=$((FAIL + 1))
  ERRORS+=("H2: staged only in sibling -> returns sibling")
fi

# H3: nothing staged → return primary (fallback)
result=$(
  HOME="$FAKE_HOME_UNIX" USERPROFILE="$FAKE_HOME_WIN" CLAUDE_PROJECT_DIR="$TMPDIR_PRIMARY_JS" HOOK_PATH="$HOOK_WIN" run_with_timeout node --input-type=module <<'EOF'
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { resolveRepoDir } = require(process.env.HOOK_PATH);
process.stdout.write(resolveRepoDir('git commit -m "test"'));
EOF
)
if [ "$result" = "$TMPDIR_PRIMARY_JS" ]; then
  echo "  PASS: H3: nothing staged -> fallback to primary"
  PASS=$((PASS + 1))
else
  echo "  FAIL: H3: expected '$TMPDIR_PRIMARY_JS', got '$result'"
  FAIL=$((FAIL + 1))
  ERRORS+=("H3: nothing staged -> fallback to primary")
fi
