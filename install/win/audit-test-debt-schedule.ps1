# audit-test-debt-schedule.ps1 - Register (or with -Uninstall remove) the daily test debt audit task (#2488)
# Usage: .\audit-test-debt-schedule.ps1 [-Uninstall]
# Opt-in: no bulk installer calls this. The task runs this checkout's bin/audit-test-debt by absolute path,
# so moving or deleting the checkout requires running this script again.
# POSIX counterpart: install/linux/audit-test-debt-schedule.sh.

param(
    [switch]$Uninstall
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$taskName = 'audit-test-debt'
$agentsDir = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
$cliPath = Join-Path $agentsDir 'bin' 'audit-test-debt'

if ($Uninstall) {
    $existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($existing) {
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
        Write-Output "Removed scheduled task: $taskName"
    } else {
        Write-Output "No scheduled task to remove: $taskName"
    }
    return
}

$action = New-ScheduledTaskAction -Execute 'node' -Argument "`"$cliPath`"" -WorkingDirectory $agentsDir
$trigger = New-ScheduledTaskTrigger -Daily -At '03:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -Description "Daily test debt audit: $cliPath" -Force | Out-Null
Write-Output "Registered daily scheduled task: $taskName -> $cliPath"
