# Agents framework installer for Windows (PowerShell)
# Usage: .\install.ps1

if ($IsWindows -eq $false) {
    Write-Host "Error: install.ps1 must not run on Linux/macOS. Use install.sh instead." -ForegroundColor Red
    exit 1
}

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$SCRIPT_CHECKOUT_ROOT = $PSScriptRoot

$script:FailedSteps = @()
$script:NightlyStatus = "not run (install.ps1 stopped before this step)"
$_needRestart = $false

# Sub-scripts signal failure two ways, and neither reaches the caller on its own:
# `exit N` is not a terminating error, so $ErrorActionPreference="Stop" never sees
# it, and `throw` would abort the whole installer at the first failure. Both land
# here instead, so every remaining step still runs and the summary reports the set.
function Invoke-InstallStep {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string]$Path
    )
    Write-Host ""
    Write-Host "--- $Name ---"
    $global:LASTEXITCODE = 0
    try {
        & $Path
    } catch {
        Write-Host "$Name failed: $($_.Exception.Message)" -ForegroundColor Red
        $script:FailedSteps += $Name
        return
    }
    if ($LASTEXITCODE -ne 0) {
        Write-Host "$Name failed (exit code: $LASTEXITCODE)." -ForegroundColor Red
        $script:FailedSteps += $Name
    }
}

# .\install.ps1 runs in the caller's session, so $env: writes outlive it; the finally
# clears WAIT_CC_RESULT on exit, throw and Ctrl+C.
try {
    Write-Host "=== agents installer ===" -ForegroundColor Cyan

    Write-Host ""
    Write-Host "--- Enabling git long-path support ---"
    # Deep worktree paths overflow the Windows MAX_PATH (260) limit and surface as
    # `Filename too long` errors. This user-scoped git config is idempotent.
    try {
        git config --global core.longpaths true
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "git config core.longpaths failed (exit code: $LASTEXITCODE)."
        } else {
            Write-Host "git core.longpaths enabled" -ForegroundColor Green
        }
    } catch {
        Write-Host "Enabling git long-path support failed: $($_.Exception.Message)" -ForegroundColor Red
        $script:FailedSteps += "Enabling git long-path support"
    }

    Write-Host ""
    Write-Host "--- Checking Node.js (fnm) ---"
    if (-not (Get-Command fnm -ErrorAction SilentlyContinue)) {
        if (Get-Command winget -ErrorAction SilentlyContinue) {
            Write-Host "Installing fnm..."
            winget install --id Schniz.fnm --accept-source-agreements --accept-package-agreements
            if ($LASTEXITCODE -ne 0) {
                Write-Warning "fnm installation failed (exit code: $LASTEXITCODE)."
            }
        } else {
            Write-Warning "winget not found. Install fnm manually: https://github.com/Schniz/fnm"
        }
        Write-Host ""
        Write-Host "Restart your terminal and re-run install.ps1." -ForegroundColor Yellow
        exit 1
    }

    # Later steps need npm, so unlike them this one stops the installer.
    $_failedBefore = $script:FailedSteps.Count
    Invoke-InstallStep "Installing Node.js LTS (when npm is missing)" "$SCRIPT_CHECKOUT_ROOT\install\win\node.ps1"
    if ($script:FailedSteps.Count -gt $_failedBefore) { exit 1 }

    # Wait for Claude Code once; the children's wait helper answers from WAIT_CC_RESULT.
    # Left unset on a launch failure so each child falls back to its own wait.
    Remove-Item Env:WAIT_CC_RESULT -ErrorAction SilentlyContinue
    Write-Host ""
    Write-Host "--- Waiting for Claude Code to exit ---"
    try {
        $PSNativeCommandUseErrorActionPreference = $false
        & pwsh -NoProfile -File (Join-Path $SCRIPT_CHECKOUT_ROOT "install\lib\wait-cc-exit.ps1")
        $env:WAIT_CC_RESULT = if ($LASTEXITCODE -eq 0) { 'clear' } else { 'timeout' }
    } catch {
        Write-Warning "Claude Code wait check could not start: $($_.Exception.Message) — each step will wait on its own."
    }

    Invoke-InstallStep "Creating symlinks" "$SCRIPT_CHECKOUT_ROOT\install\win\dotfileslink.ps1"

    # npm first: raising Node here would hide npm-installed globals (Claude Code) from new shells if they were installed before it.
    Invoke-InstallStep "Updating npm" "$SCRIPT_CHECKOUT_ROOT\install\win\npm.ps1"

    Invoke-InstallStep "Recording the session environment" "$SCRIPT_CHECKOUT_ROOT\install\win\session-env.ps1"

    Invoke-InstallStep "Installing Claude Code" "$SCRIPT_CHECKOUT_ROOT\install\win\claude-code.ps1"

    Invoke-InstallStep "Installing Codex" "$SCRIPT_CHECKOUT_ROOT\install\win\codex.ps1"

    # --- BEGIN session-sync gate ---
    # One-time idempotent bootstrap (git init, .gitattributes/.gitignore write, remote
    # add/set-url) — runs unconditionally whenever Claude Code is present, independent of
    # the SESSION_SYNC toggle, which gates only *automatic* sync (see profile-snippet.ps1).
    # Manual `session-sync push/pull/status/reset` depends on this bootstrap having run.
    if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
        Write-Host ""
        Write-Host "Claude Code not found. Session sync skipped." -ForegroundColor Yellow
    } else {
        Invoke-InstallStep "Initializing Claude Code session sync" "$SCRIPT_CHECKOUT_ROOT\install\win\session-sync-init.ps1"
    }
    # --- END session-sync gate ---

    # plan-sync bootstrap: an empty PLAN_SYNC_REMOTE_URL is a no-op inside the CLI.
    Invoke-InstallStep "Initializing plan sync" "$SCRIPT_CHECKOUT_ROOT\install\win\plan-sync-init.ps1"

    Write-Host ""
    Write-Host "--- Adding profile sourcing ---"
    try {
        $_snippetPath = "$SCRIPT_CHECKOUT_ROOT\profile-snippet.ps1"
        $_marker = "# --- BEGIN agents profile sourcing ---"
        $_profileContent = if (Test-Path $PROFILE) { Get-Content $PROFILE -Raw } else { "" }
        if ($_profileContent -notlike "*$_marker*") {
            if (-not (Test-Path (Split-Path $PROFILE))) { New-Item -ItemType Directory -Force (Split-Path $PROFILE) | Out-Null }
            Add-Content -Path $PROFILE -Value "`n$_marker`n. `"$_snippetPath`"`n# --- END agents profile sourcing ---"
            Write-Host "Added profile sourcing to $PROFILE" -ForegroundColor Green
            $_needRestart = $true
        } else {
            $_updated = $_profileContent -replace '(?m)^\. ".*profile-snippet\.ps1"', ". `"$_snippetPath`""
            [System.IO.File]::WriteAllText($PROFILE, $_updated)
            Write-Host "Profile sourcing already present in $PROFILE (path updated if needed)" -ForegroundColor DarkGray
        }
    } catch {
        Write-Host "Adding profile sourcing failed: $($_.Exception.Message)" -ForegroundColor Red
        $script:FailedSteps += "Adding profile sourcing"
    }
    Remove-Variable _snippetPath, _marker, _profileContent, _updated -ErrorAction SilentlyContinue

    Invoke-InstallStep "Configuring VS Code settings (GitHub Copilot / Claude Code)" "$SCRIPT_CHECKOUT_ROOT\install\win\vscode-settings.ps1"

    Invoke-InstallStep "Setting up global gitignore (WORKTREE_NOTES.md)" "$SCRIPT_CHECKOUT_ROOT\install\win\global-gitignore.ps1"

    Invoke-InstallStep "Installing gh (GitHub CLI)" "$SCRIPT_CHECKOUT_ROOT\install\win\gh.ps1"

    Invoke-InstallStep "Installing glab (GitLab CLI) [GITLAB=on to enable]" "$SCRIPT_CHECKOUT_ROOT\install\win\glab.ps1"

    Invoke-InstallStep "Installing jq" "$SCRIPT_CHECKOUT_ROOT\install\win\jq.ps1"

    Invoke-InstallStep "Installing shellcheck" "$SCRIPT_CHECKOUT_ROOT\install\win\shellcheck.ps1"

    Invoke-InstallStep "Installing pwsh (PowerShell) and Pester" "$SCRIPT_CHECKOUT_ROOT\install\win\pwsh.ps1"

    Invoke-InstallStep "Configuring CodeGraph" "$SCRIPT_CHECKOUT_ROOT\install\win\codegraph.ps1"

    Invoke-InstallStep "Configuring RTK" "$SCRIPT_CHECKOUT_ROOT\install\win\rtk.ps1"

    # AUDIT_TEST_DEBT_SCHEDULE (default on) registers the nightly jobs task (test debt audit, QCD-KPI measurement); off removes it.
    $_failedBefore = $script:FailedSteps.Count
    Invoke-InstallStep "Nightly jobs schedule (test debt audit, QCD-KPI)" "$SCRIPT_CHECKOUT_ROOT\install\win\audit-test-debt.ps1"
    $script:NightlyStatus = if ($script:FailedSteps.Count -gt $_failedBefore) { "failed (see the list below)" } else { "ran" }
} finally {
    Remove-Item Env:WAIT_CC_RESULT -ErrorAction SilentlyContinue
    # Runs on the early `exit 1` (fnm missing, Node step failed) and on throw too, so every run reports the nightly status.
    Write-Host ""
    Write-Host "Nightly jobs schedule: $script:NightlyStatus"
}

Write-Host ""
if ($script:FailedSteps.Count -gt 0) {
    Write-Host "=== Failed ($($script:FailedSteps.Count) step(s)) ===" -ForegroundColor Red
    foreach ($_step in $script:FailedSteps) { Write-Host "  - $_step" -ForegroundColor Red }
    Write-Host "Fix the cause and re-run install.ps1; every step is idempotent." -ForegroundColor Yellow
    if ($_needRestart) {
        Write-Host "Restart PowerShell to apply profile changes." -ForegroundColor Yellow
    }
    exit 1
}
Write-Host "=== Done ===" -ForegroundColor Cyan
if ($_needRestart) {
    Write-Host "Restart PowerShell to apply profile changes." -ForegroundColor Yellow
}
