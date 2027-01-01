# Fragment of feature-3383-uninstall.Tests.ps1: dot-sourced inside its Describe 'uninstall.ps1' during discovery, so
# this Context uses that file's BeforeAll helpers and BeforeEach mocks.

# The leftovers list is printed on every run and may itself name the tasks and Unregister-ScheduledTask, so the
# guidance is looked for in the output without the lines of that list.
Context 'the guidance for a timer that stays' {
    BeforeAll {
        # Get-GuidedTask <run> - the tasks that a line outside the leftovers list names next to Unregister-ScheduledTask.
        function script:Get-GuidedTask($Run) {
            $list = @(Get-Content -LiteralPath (Join-Path $script:Checkout 'install' 'uninstall-leftovers.txt') | Where-Object { $_ -match '^[^#].*\|' })
            $listed = { param($line) foreach ($row in $list) { if (-not @($row.Split('|').Trim() | Where-Object { -not $line.Contains($_) })) { return $true } }; $false }
            $all = @($Run.Text -split '\r?\n')
            $own = @($all | Where-Object { -not (& $listed $_) })
            ($all.Count - $own.Count) | Should -BeGreaterOrEqual $list.Count -Because 'the lines of the list were found and left out'
            foreach ($n in 'agents-cron-jobs', 'agents-nightly-jobs', 'audit-test-debt') {
                if ($own | Where-Object { $_ -match 'Unregister-ScheduledTask' -and $_ -match "(?<![\w-])$n(?![\w-])" }) { $n }
            }
        }
    }

    It 'a timer that stays: exit 1, and only that one is named with the command that removes it' {
        $global:CronFake.Unregister['agents-nightly-jobs'] = 'refuse'
        $r = Invoke-Uninstall
        $r.Code | Should -Be 1 -Because $r.Text
        Get-GuidedTask $r | Should -Be @('agents-nightly-jobs') -Because $r.Text
        Get-Task | Should -Be @('agents-nightly-jobs')
        Test-Path -LiteralPath $script:Mark | Should -BeTrue
    }

    It 'a scheduler that cannot be asked: exit 1, and every timer is named with the command that removes it' {
        $global:CronFake.QueryFails = $true
        $r = Invoke-Uninstall
        $r.Code | Should -Be 1 -Because $r.Text
        Get-GuidedTask $r | Should -Be @('agents-cron-jobs', 'agents-nightly-jobs', 'audit-test-debt') -Because $r.Text
        @($global:CronFake.Calls | Where-Object { $_ -like 'unregister *' }) | Should -Not -BeNullOrEmpty -Because 'the removal is tried all the same'
    }

    It 'nothing stays: exit 0, and no such guidance (counterpart)' {
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
        Get-GuidedTask $r | Should -BeNullOrEmpty -Because $r.Text
    }
}
