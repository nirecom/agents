# Tests: install/win/audit-test-debt-schedule.ps1
# Tags: TL2, scope:issue-specific, pwsh-required, installer, scheduler, test-debt
# #2488: the Windows scheduler registers bin/audit-test-debt as one daily Task Scheduler task.
# Every ScheduledTasks cmdlet is mocked over an in-memory task table; no real task is ever registered.
# TL3 gap: the real Task Scheduler (principal, wake / battery settings, run-as-user) is never touched,
# and neither is a real daily fire of the task. Closest-to-action: run the installer on a Windows host and
# check `Get-ScheduledTask audit-test-debt` by hand.

# Assumed interface: install/win/audit-test-debt-schedule.ps1 [-Uninstall] registers (or with -Uninstall removes)
# one task whose name contains 'audit-test-debt', built with New-ScheduledTaskAction (naming this checkout's absolute bin/audit-test-debt) / New-ScheduledTaskTrigger -Daily /
# New-ScheduledTaskSettingsSet and Register-ScheduledTask; it calls Unregister-ScheduledTask only for a task that exists.

BeforeAll {
    . (Join-Path $PSScriptRoot '..' 'lib' 'harness.ps1')
    Enter-HarnessIsolation
    Remove-Item Env:CLAUDE_CODE_SESSION_ID -ErrorAction SilentlyContinue
    $script:AgentsDir = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
    $script:Script = Join-Path $script:AgentsDir 'install' 'win' 'audit-test-debt-schedule.ps1'
    # Hosts without the ScheduledTasks module get placeholder commands so Mock has something to replace.
    foreach ($n in 'Register-ScheduledTask', 'Unregister-ScheduledTask', 'Get-ScheduledTask',
        'New-ScheduledTaskAction', 'New-ScheduledTaskTrigger', 'New-ScheduledTaskSettingsSet') {
        if (-not (Get-Command $n -ErrorAction SilentlyContinue)) {
            Set-Item -Path "function:global:$n" -Value { param([Parameter(ValueFromRemainingArguments)]$Rest) }
        }
    }
    # The real Register-ScheduledTask binds -Action / -Trigger / -Settings by CIM class, so the mocks hand back
    # empty CIM instances of the classes it requires.
    function global:New-SchedTest2488Cim([string]$Class) {
        $t = 'Microsoft.Management.Infrastructure.CimInstance' -as [type]
        if ($t) { return $t::new($Class, 'Root/Microsoft/Windows/TaskScheduler') }
        [pscustomobject]@{ CimClass = $Class }
    }
}
AfterAll {
    Remove-Variable -Name SchedTest2488 -Scope Global -ErrorAction SilentlyContinue
    Remove-Item function:global:New-SchedTest2488Cim -ErrorAction SilentlyContinue
    Exit-HarnessIsolation
}

Describe 'audit-test-debt-schedule' -Tag 'target:install/win/audit-test-debt-schedule.ps1' {
    BeforeEach {
        # Mock bodies do not see the It scope, so the task table lives in one global, reset per It.
        $global:SchedTest2488 = @{ Tasks = @{}; Faults = [System.Collections.Generic.List[string]]::new(); Daily = 0
            Actions = [System.Collections.Generic.List[string]]::new() }
        Mock New-ScheduledTaskAction {
            $bound = @($PesterBoundParameters.Values | ForEach-Object { "$_" })
            $global:SchedTest2488.Actions.Add($bound -join ' ')
            New-SchedTest2488Cim 'MSFT_TaskAction'
        }
        Mock New-ScheduledTaskTrigger { if ($Daily) { $global:SchedTest2488.Daily++ }; New-SchedTest2488Cim 'MSFT_TaskTrigger' }
        Mock New-ScheduledTaskSettingsSet { New-SchedTest2488Cim 'MSFT_TaskSettings' }
        Mock Get-ScheduledTask {
            $s = $global:SchedTest2488
            $n = [string]@($TaskName)[0]
            if ($n -and $s.Tasks.ContainsKey($n)) { return $s.Tasks[$n] }
            if ($n) { return $null }
            $s.Tasks.Values
        }
        Mock Register-ScheduledTask {
            $s = $global:SchedTest2488
            $n = [string]@($TaskName)[0]
            if ($s.Tasks.ContainsKey($n) -and -not $Force) {
                $s.Faults.Add("register over existing $n without -Force")
                throw "Cannot create a file when that file already exists: $n"
            }
            $s.Tasks[$n] = [pscustomobject]@{ TaskName = $n }
            $s.Tasks[$n]
        }
        Mock Unregister-ScheduledTask {
            $s = $global:SchedTest2488
            $n = [string]@($TaskName)[0]
            if (-not $s.Tasks.ContainsKey($n)) {
                $s.Faults.Add("unregister of absent $n")
                throw "No MSFT_ScheduledTask objects found with property 'TaskName' equal to '$n'."
            }
            if (-not $PesterBoundParameters.ContainsKey('Confirm') -or $PesterBoundParameters['Confirm']) {
                $s.Faults.Add("unregister without -Confirm:`$false")
            }
            $s.Tasks.Remove($n)
        }
    }

    It 'the installer script exists' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue -Because 'not implemented: install/win/audit-test-debt-schedule.ps1'
    }

    It 'registering twice leaves exactly one daily audit-test-debt task (idempotent)' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        & $script:Script
        & $script:Script
        @($global:SchedTest2488.Tasks.Keys) | Should -HaveCount 1
        @($global:SchedTest2488.Tasks.Keys)[0] | Should -Match 'audit-test-debt'
        $global:SchedTest2488.Faults | Should -BeNullOrEmpty
        $global:SchedTest2488.Daily | Should -BeGreaterThan 0
        Should -Invoke Register-ScheduledTask -Scope It -Times 1
    }

    It 'the task action runs this checkout''s bin/audit-test-debt by its absolute path' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        & $script:Script
        $want = (Join-Path $script:AgentsDir 'bin' 'audit-test-debt').Replace('\', '/')
        $actions = @($global:SchedTest2488.Actions | ForEach-Object { $_.Replace('\', '/') })
        $actions | Should -Not -BeNullOrEmpty
        @($actions | Where-Object { $_.ToLowerInvariant().Contains($want.ToLowerInvariant()) }) |
            Should -HaveCount $actions.Count -Because "every action names $want"
    }

    It '-Uninstall removes the task with -Confirm:$false' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        & $script:Script
        & $script:Script -Uninstall
        $global:SchedTest2488.Tasks.Count | Should -Be 0
        $global:SchedTest2488.Faults | Should -BeNullOrEmpty
        Should -Invoke Unregister-ScheduledTask -Scope It -Times 1 -Exactly
    }

    It '-Uninstall when no task exists does not error and unregisters nothing' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        { & $script:Script -Uninstall } | Should -Not -Throw
        $global:SchedTest2488.Faults | Should -BeNullOrEmpty
        Should -Invoke Unregister-ScheduledTask -Scope It -Times 0 -Exactly
    }
}
