---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# Host Shell

## Host Shell Defaults

- Windows host: write user-facing commands and `.ps1` scripts in **PowerShell (pwsh)**, never `grep`, `cp`, `sed`, `openssl`, etc.
- WSL sessions, and Claude Code's own Bash tool: use bash/Linux commands.
- QNAP host: use **bash**.
- Replace `openssl rand` with the `/create-key` skill.
- Write a PowerShell environment variable as `$env:MY_API_KEY`, never `$MY_API_KEY`.

Every curl command for PowerShell must:

- use `curl.exe`, never bare `curl`;
- single-quote the JSON body, never escape double quotes: `curl.exe -d '{"key":"value"}'`;
- stay on a single line.

## QNAP / Docker HTTP Checks

On QNAP and in Docker containers, check HTTP with Python directly (bash).
Never suggest `curl` or `wget` first:

`python3 -c "import urllib.request,ssl;ctx=ssl._create_unverified_context();print(urllib.request.urlopen('URL',context=ctx).read().decode())"`

## Docker Restart Caveat

For Docker restart behavior, see `rules/claude-config-source.md`.
