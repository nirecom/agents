#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "diffs.sh: source only" >&2; exit 1; fi
# `gh pr diff` answers for tests/skills/feature-2303-1076-detect-restart.sh, written under $DATA
# (heredocs so no marker-looking text sits in a quoted string).

DIFF_PERMS="$DATA/diff-perms.txt"
cat > "$DIFF_PERMS" <<'DIFF'
diff --git a/settings.json b/settings.json
index 1111111..2222222 100644
--- a/settings.json
+++ b/settings.json
@@ -10,6 +10,7 @@
       "allow": [
         "Bash(git status)",
+        "Bash(git log *)",
         "Bash(ls *)"
       ],
DIFF
DIFF_SKILL_NEW="$DATA/diff-skill-new.txt"
cat > "$DIFF_SKILL_NEW" <<'DIFF'
diff --git a/skills/foo/SKILL.md b/skills/foo/SKILL.md
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/skills/foo/SKILL.md
@@ -0,0 +1,4 @@
+---
+name: foo
+---
+body
DIFF
DIFF_SKILL_DEL="$DATA/diff-skill-del.txt"
cat > "$DIFF_SKILL_DEL" <<'DIFF'
diff --git a/skills/foo/SKILL.md b/skills/foo/SKILL.md
deleted file mode 100644
index 1111111..0000000
--- a/skills/foo/SKILL.md
+++ /dev/null
@@ -1,4 +0,0 @@
----
-name: foo
----
-body
DIFF
DIFF_SKILL_FM="$DATA/diff-skill-fm.txt"
cat > "$DIFF_SKILL_FM" <<'DIFF'
diff --git a/skills/foo/SKILL.md b/skills/foo/SKILL.md
index 1111111..2222222 100644
--- a/skills/foo/SKILL.md
+++ b/skills/foo/SKILL.md
@@ -1,6 +1,6 @@
 ---
 name: foo
-user-invocable: true
+user-invocable: false
 description: x
 ---

DIFF
DIFF_SKILL_BODY="$DATA/diff-skill-body.txt"
cat > "$DIFF_SKILL_BODY" <<'DIFF'
diff --git a/skills/foo/SKILL.md b/skills/foo/SKILL.md
index 1111111..2222222 100644
--- a/skills/foo/SKILL.md
+++ b/skills/foo/SKILL.md
@@ -20,7 +20,7 @@
 context a
 context b
 context c
-old step
+new step
 context d
 context e
DIFF
