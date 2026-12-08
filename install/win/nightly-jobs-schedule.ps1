# nightly-jobs-schedule.ps1 - Register (or with -Uninstall remove) the daily nightly runner task (#3228)
# Usage: .\nightly-jobs-schedule.ps1 [-Uninstall] [-AgentsDir <dir>]
# Called by the installer step install/win/audit-test-debt.ps1 (AUDIT_TEST_DEBT_SCHEDULE). The task runs
# <AgentsDir>/bin/nightly-jobs (default: this script's checkout) by absolute path from <AgentsDir>, so moving
# or deleting the checkout requires running this script again.
# The task runs node by the absolute path Resolve-NightlyNode finds (NIGHTLY_JOBS_NODE, else node on PATH, with a
# per-shell fnm node swapped for FNM_DIR\aliases\default\node.exe); it is resolved before any task is touched, and
# if it fails nothing changes. The #2488 task 'audit-test-debt' is removed next; if that fails nothing is registered.
# After registering, this checkout's bin/nightly-jobs --mark-installed writes the nightly install marker.
# -Uninstall removes the new and the old task, then the marker (best-effort). POSIX: install/linux/nightly-jobs-schedule.sh.

[CmdletBinding()]
param(
    [switch]$Uninstall,
    [string]$AgentsDir = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$taskName = 'agents-nightly-jobs'
$oldTaskName = 'audit-test-debt'
$agentsRoot = if ($AgentsDir) { (Resolve-Path -LiteralPath $AgentsDir).Path } else { (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path }
$cliPath = Join-Path $agentsRoot 'bin' 'nightly-jobs'
$markerCli = Join-Path $PSScriptRoot '..' '..' 'bin' 'nightly-jobs'

# Remove-NightlyTask <name> - unregisters <name> when it exists and reports it; outputs nothing otherwise.
function Remove-NightlyTask([string]$Name) {
    $existing = Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
    if (-not $existing) { return }
    try {
        Unregister-ScheduledTask -TaskName $Name -Confirm:$false
    } catch {
        if ($Name -eq $oldTaskName) {
            throw "Could not remove the old scheduled task '$oldTaskName' ($_); nothing was registered. Fix the cause and run this script again."
        }
        throw
    }
    Write-Output "Removed scheduled task: $Name"
}

# Test-UnderDir <path> <dir> - true when <path> is inside <dir> (case-insensitive).
function Test-UnderDir([string]$Path, [string]$Dir) {
    $d = [System.IO.Path]::GetFullPath($Dir).TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
    [System.IO.Path]::GetFullPath($Path).StartsWith($d, [System.StringComparison]::OrdinalIgnoreCase)
}

# Resolve-NightlyNode - the absolute path of a runnable node for the task; throws naming both ways out.
function Resolve-NightlyNode {
    $wayOut = 'Set NIGHTLY_JOBS_NODE to the absolute path of node.exe, or set AUDIT_TEST_DEBT_SCHEDULE=off to skip the nightly jobs task.'
    if ($env:NIGHTLY_JOBS_NODE) {
        $node = $env:NIGHTLY_JOBS_NODE
    } else {
        $cmd = Get-Command -Name node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $cmd) { throw "Cannot find node on PATH for the nightly jobs task. $wayOut" }
        $node = [string]$cmd.Source
        # fnm's per-shell dir is gone after reboot; its default alias stays.
        $perShell = if ($env:FNM_MULTISHELL_PATH) { Test-UnderDir $node $env:FNM_MULTISHELL_PATH }
            else { $env:FNM_DIR -and (@($node -split '[\\/]') -contains 'fnm_multishells') }
        if ($perShell) {
            if (-not $env:FNM_DIR) { throw "node '$node' is fnm's per-shell copy and FNM_DIR is not set. $wayOut" }
            $node = Join-Path $env:FNM_DIR 'aliases' 'default' 'node.exe'
        }
    }
    if (-not (Test-Path -LiteralPath $node -PathType Leaf)) { throw "node '$node' for the nightly jobs task does not exist. $wayOut" }
    $global:LASTEXITCODE = 0
    & $node -e 'process.exit(0)' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "node '$node' for the nightly jobs task does not run (exit $LASTEXITCODE). $wayOut" }
    $global:LASTEXITCODE = 0
    $node
}

if ($Uninstall) {
    $removed = @(Remove-NightlyTask $taskName) + @(Remove-NightlyTask $oldTaskName)
    if ($removed.Count -eq 0) { Write-Output "No scheduled task to remove: $taskName" } else { $removed }
    try {
        $node = Resolve-NightlyNode
        & $node $markerCli --clear-install-marker
        if ($LASTEXITCODE -ne 0) { Write-Warning "Could not remove the nightly install marker (exit $LASTEXITCODE)." }
    } catch {
        Write-Warning "Could not remove the nightly install marker: $_"
    }
    $global:LASTEXITCODE = 0
    return
}

$node = Resolve-NightlyNode
Remove-NightlyTask $oldTaskName
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$cliPath`"" -WorkingDirectory $agentsRoot
$trigger = New-ScheduledTaskTrigger -Daily -At '03:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -Description "Nightly jobs: $cliPath" -Force | Out-Null
Write-Output "Registered daily scheduled task: $taskName -> $node $cliPath"
& $node $markerCli --mark-installed task-scheduler
if ($LASTEXITCODE -ne 0) {
    throw "The task '$taskName' is registered, but the nightly install marker could not be written (exit $LASTEXITCODE). Run this script again."
}
