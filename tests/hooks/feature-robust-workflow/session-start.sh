# ---------------------------------------------------------------------------
# === session-start.js: Normal cases ===
# ---------------------------------------------------------------------------

echo ""
echo "=== session-start: Normal cases ==="

# Tests 35 and 39 (env-file relay) moved to tests/hooks/legacy-session-id-relay-purge.sh (#1091).

# Test 36: stdout is valid JSON (may include additionalContext)
REPO=$(setup_repo)
STDOUT=$(echo '{"session_id":"abc123"}' | CLAUDE_PROJECT_DIR="$REPO" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" node "$SESSION_START" 2>/dev/null || true)
if [[ "$STDOUT" == "{"* ]] || [[ "$STDOUT" == "" ]]; then
    pass "36. session-start stdout is valid JSON"
else
    fail "36. session-start stdout → expected valid JSON starting with '{', got: '$STDOUT'"
fi

# Tests 37, 38 and 40 (stale state sweep) moved to tests/hooks/feature-3380-session-start-followup-repairs.js (#3380).

# ---------------------------------------------------------------------------
# === session-start.js: Edge cases ===
# ---------------------------------------------------------------------------

echo ""
echo "=== session-start: Edge cases ==="

# Test 41: stdin is invalid JSON → exits 0 (fail-open for SessionStart)
REPO=$(setup_repo)
if echo 'NOT VALID JSON' | CLAUDE_PROJECT_DIR="$REPO" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" node "$SESSION_START" 2>/dev/null; then
    pass "41. Invalid JSON stdin → exits 0 (fail-open)"
else
    fail "41. Invalid JSON stdin → expected exit 0 (fail-open), got non-zero"
fi

# ---------------------------------------------------------------------------
# === is-private-repo.js: toNativePath / resolveRepoDir ===
# ---------------------------------------------------------------------------

echo ""
echo "=== is-private-repo: toNativePath / resolveRepoDir ==="

# Test 42: toNativePath converts /c/... to C:/... on win32
RESULT=$(cd "$DOTFILES_DIR" && node -e "
  Object.defineProperty(process,'platform',{value:'win32',configurable:true});
  const {toNativePath}=require('./hooks/lib/is-private-repo.js');
  console.log(toNativePath('/c/git/dotfiles'));
" 2>/dev/null)
[ "$RESULT" = "C:/git/dotfiles" ] && pass "42. toNativePath /c/git/dotfiles → C:/git/dotfiles" || fail "42. toNativePath: expected C:/git/dotfiles, got '$RESULT'"

# Test 43: toNativePath handles different drive letters
RESULT=$(cd "$DOTFILES_DIR" && node -e "
  Object.defineProperty(process,'platform',{value:'win32',configurable:true});
  const {toNativePath}=require('./hooks/lib/is-private-repo.js');
  console.log(toNativePath('/d/foo/bar'));
" 2>/dev/null)
[ "$RESULT" = "D:/foo/bar" ] && pass "43. toNativePath /d/foo/bar → D:/foo/bar" || fail "43. toNativePath: expected D:/foo/bar, got '$RESULT'"

# Test 44: toNativePath leaves already-Windows paths unchanged
RESULT=$(cd "$DOTFILES_DIR" && node -e "
  Object.defineProperty(process,'platform',{value:'win32',configurable:true});
  const {toNativePath}=require('./hooks/lib/is-private-repo.js');
  console.log(toNativePath('C:/git/dotfiles'));
" 2>/dev/null)
[ "$RESULT" = "C:/git/dotfiles" ] && pass "44. toNativePath C:/git/dotfiles → C:/git/dotfiles (no change)" || fail "44. toNativePath: expected C:/git/dotfiles, got '$RESULT'"

# Test 45: toNativePath leaves relative paths unchanged
RESULT=$(cd "$DOTFILES_DIR" && node -e "
  Object.defineProperty(process,'platform',{value:'win32',configurable:true});
  const {toNativePath}=require('./hooks/lib/is-private-repo.js');
  console.log(toNativePath('.'));
" 2>/dev/null)
[ "$RESULT" = "." ] && pass "45. toNativePath '.' → '.' (no change)" || fail "45. toNativePath: expected '.', got '$RESULT'"

# Test 46: toNativePath leaves Linux-style non-drive paths unchanged on win32
RESULT=$(cd "$DOTFILES_DIR" && node -e "
  Object.defineProperty(process,'platform',{value:'win32',configurable:true});
  const {toNativePath}=require('./hooks/lib/is-private-repo.js');
  console.log(toNativePath('/usr/local/bin'));
" 2>/dev/null)
[ "$RESULT" = "/usr/local/bin" ] && pass "46. toNativePath /usr/local/bin → /usr/local/bin (no change)" || fail "46. toNativePath: expected /usr/local/bin, got '$RESULT'"

# Test 47: toNativePath handles single-char drive with trailing slash
RESULT=$(cd "$DOTFILES_DIR" && node -e "
  Object.defineProperty(process,'platform',{value:'win32',configurable:true});
  const {toNativePath}=require('./hooks/lib/is-private-repo.js');
  console.log(toNativePath('/z/'));
" 2>/dev/null)
[ "$RESULT" = "Z:/" ] && pass "47. toNativePath /z/ → Z:/" || fail "47. toNativePath: expected Z:/, got '$RESULT'"

# Test 48: resolveRepoDir converts WSL path via toNativePath on win32 (CLAUDE_PROJECT_DIR unset)
RESULT=$(cd "$DOTFILES_DIR" && node -e "
  delete process.env.HOOK_CWD; delete process.env.CLAUDE_PROJECT_DIR;
  Object.defineProperty(process,'platform',{value:'win32',configurable:true});
  const {resolveRepoDir}=require('./hooks/lib/is-private-repo.js');
  console.log(resolveRepoDir('git -C /c/git/dotfiles commit'));
" 2>/dev/null)
[ "$RESULT" = "C:/git/dotfiles" ] && pass "48. resolveRepoDir: WSL path /c/git/dotfiles → C:/git/dotfiles on win32" || fail "48. resolveRepoDir: expected C:/git/dotfiles, got '$RESULT'"

# Test 49: resolveRepoDir returns "." when no -C flag and CLAUDE_PROJECT_DIR unset
RESULT=$(cd "$DOTFILES_DIR" && node -e "
  delete process.env.HOOK_CWD; delete process.env.CLAUDE_PROJECT_DIR;
  Object.defineProperty(process,'platform',{value:'win32',configurable:true});
  const {resolveRepoDir}=require('./hooks/lib/is-private-repo.js');
  console.log(resolveRepoDir('git commit'));
" 2>/dev/null)
[ "$RESULT" = "." ] && pass "49. resolveRepoDir: no -C flag → '.'" || fail "49. resolveRepoDir: expected '.', got '$RESULT'"
