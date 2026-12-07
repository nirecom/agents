# nightly-jobs-schedule.ps1 - Register (or with -Uninstall remove) the daily nightly runner task (#3228)
# Usage: .\nightly-jobs-schedule.ps1 [-Uninstall] [-AgentsDir <dir>]
# Called by the installer step install/win/audit-test-debt.ps1 (AUDIT_TEST_DEBT_SCHEDULE). The task runs
# <AgentsDir>/bin/nightly-jobs (default: this script's checkout) by absolute path from <AgentsDir>, so moving
# or deleting the checkout requires running this script again.
# The #2488 task 'audit-test-debt' is removed first; if that fails nothing is registered and the script throws.
# -Uninstall removes the new and the old task. POSIX counterpart: install/linux/nightly-jobs-schedule.sh.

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

if ($Uninstall) {
    $removed = @(Remove-NightlyTask $taskName) + @(Remove-NightlyTask $oldTaskName)
    if ($removed.Count -eq 0) { Write-Output "No scheduled task to remove: $taskName" } else { $removed }
    return
}

Remove-NightlyTask $oldTaskName
$action = New-ScheduledTaskAction -Execute 'node' -Argument "`"$cliPath`"" -WorkingDirectory $agentsRoot
$trigger = New-ScheduledTaskTrigger -Daily -At '03:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -Description "Nightly jobs: $cliPath" -Force | Out-Null
Write-Output "Registered daily scheduled task: $taskName -> $cliPath"
