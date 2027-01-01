# Fragment of feature-3228-cron-jobs-schedule.Tests.ps1: dot-sourced inside its Describe during discovery, so these
# Contexts use that file's BeforeAll helpers and BeforeEach mocks.

Context 'list' {
    It 'no timer: exit 0 and no timer line, a task of someone else included' {
        $r = Invoke-Schedule list
        $r.Code | Should -Be 0 -Because $r.Text
        (Read-List $r).Count | Should -Be 0
    }

    It 'shows the new and both old tasks by logical name, and changes nothing' {
        Add-CronFakeTask 'agents-cron-jobs' -Times '03:00', '15:00'
        Add-CronFakeTask 'agents-nightly-jobs' -Times '03:00'
        Add-CronFakeTask 'audit-test-debt' -Times '04:05'
        $r = Invoke-Schedule list
        $r.Code | Should -Be 0 -Because $r.Text
        $rows = Read-List $r
        @($rows.Keys | Sort-Object) | Should -Be @('audit-test-debt', 'cron-jobs', 'nightly-jobs')
        @($rows.Values | ForEach-Object { $_.State }) | Should -Be @('loaded', 'loaded', 'loaded')
        $rows['cron-jobs'].Times | Should -Be '3:00;15:00'
        $rows['nightly-jobs'].Times | Should -Be '3:00'
        $rows['audit-test-debt'].Times | Should -Be '4:05'
        $global:CronFake.Calls | Should -BeNullOrEmpty
    }

    It 'reads a start time that carries a UTC offset as the local time' {
        Add-CronFakeTask 'agents-cron-jobs'
        $global:CronFake.Tasks['agents-cron-jobs'].Triggers[0].StartBoundary = ([datetime]'2026-01-02T15:30:00').ToString('yyyy-MM-ddTHH:mm:sszzz')
        (Read-List (Invoke-Schedule list))['cron-jobs'].Times | Should -Be '15:30'
    }

    It 'COMMAND is the program and its arguments' {
        Add-CronFakeTask 'agents-cron-jobs' -Execute 'C:\fixture\node.exe' -Arguments '"C:\fix ture\bin\cron-jobs" run --timer cron-jobs --bash "C:\b\bash.exe"'
        $command = (Read-List (Invoke-Schedule list))['cron-jobs'].Command
        $command | Should -Match ([regex]::Escape('C:\fixture\node.exe'))
        $command | Should -Match ([regex]::Escape('"C:\fix ture\bin\cron-jobs" run --timer cron-jobs --bash "C:\b\bash.exe"'))
    }

    It 'STATE is <want>: <case>' -ForEach @(
        @{ case = 'the task is disabled'; want = 'disabled'; state = 'Disabled'; on = @($true, $true) }
        @{ case = 'every trigger is off'; want = 'disabled'; state = 'Ready'; on = @($false, $false) }
        @{ case = 'one of two triggers is off'; want = 'loaded'; state = 'Ready'; on = @($false, $true) }
        @{ case = 'the task is running'; want = 'loaded'; state = 'Running'; on = @($true, $true) }
    ) {
        Add-CronFakeTask 'agents-cron-jobs' -Times '03:00', '15:00' -State $state -TriggerEnabled $on
        $r = Invoke-Schedule list
        $r.Code | Should -Be 0 -Because $r.Text
        (Read-List $r)['cron-jobs'].State | Should -BeExactly $want
    }

    It 'a task whose definition cannot be read is still shown, with ? for its times and command' {
        Add-CronFakeTask 'agents-nightly-jobs'
        $task = $global:CronFake.Tasks['agents-nightly-jobs']
        $task.Triggers = @(); $task.Actions = @()
        $row = (Read-List (Invoke-Schedule list))['nightly-jobs']
        $row.Times | Should -BeExactly '?'
        $row.Command | Should -BeExactly '?'
    }

    It 'a marker alone is not a registration' {
        Add-Marker | Out-Null
        (Read-List (Invoke-Schedule list)).Count | Should -Be 0
    }

    It 'a scheduler that cannot be asked: exit 3, never an empty exit 0' {
        Add-CronFakeTask 'agents-cron-jobs'
        $global:CronFake.QueryFails = $true
        (Invoke-Schedule list).Code | Should -Be 3
    }
}

Context 'register' {
    It '<case>: one call, one daily trigger per time, and the task is loaded' -ForEach @(
        @{ case = 'one time'; times = '3:00'; want = @('03:00') }
        @{ case = 'two times'; times = '3:00;15:30'; want = @('03:00', '15:30') }
    ) {
        $r = Invoke-Register $times
        $r.Code | Should -Be 0 -Because $r.Text
        $global:CronFake.Calls | Should -Be @('register agents-cron-jobs')
        @($global:CronFake.Registered.Triggers | ForEach-Object { ([datetime]$_.StartBoundary).ToString('HH:mm') }) | Should -Be $want
        $global:CronFake.Registered.Settings.StartWhenAvailable | Should -BeTrue -Because 'a run missed while the PC was off is made up for'
        $row = (Read-List (Invoke-Schedule list))['cron-jobs']
        $row.State | Should -BeExactly 'loaded'
        $row.Times | Should -BeExactly $times
    }

    It 'the task runs `<node> <root>/bin/cron-jobs run --timer cron-jobs --bash <bash>`, blanks in the paths kept' {
        $r = Invoke-Register
        $r.Code | Should -Be 0 -Because $r.Text
        $action = @($global:CronFake.Registered.Actions)
        $action | Should -HaveCount 1
        $action[0].Execute.Trim('"').Replace('/', '\') | Should -Be $script:Box.Node
        $words = @([regex]::Matches($action[0].Arguments, '"([^"]*)"|(\S+)') | ForEach-Object { ($_.Value.Trim('"')).Replace('/', '\') })
        $words | Should -Be @((Join-Path $script:Box.Tree 'bin' 'cron-jobs'), 'run', '--timer', 'cron-jobs', '--bash', $script:Box.Bash)
    }

    It 'leaves the old tasks and every marker as they are' {
        Add-CronFakeTask 'agents-nightly-jobs'
        Add-CronFakeTask 'audit-test-debt' -State 'Disabled'
        $markers = Add-Marker
        $r = Invoke-Register -More '--timer', 'nightly-jobs'
        $r.Code | Should -Be 0 -Because $r.Text
        Get-Call 'unregister' | Should -BeNullOrEmpty
        Get-Task | Should -Be @('agents-nightly-jobs', 'audit-test-debt', 'agents-cron-jobs')
        $global:CronFake.Tasks['audit-test-debt'].State | Should -Be 'Disabled'
        Assert-Marker $markers
    }

    It 'a second register replaces the first, and enables a disabled one' {
        (Invoke-Register '3:00;15:00').Code | Should -Be 0
        $global:CronFake.Tasks['agents-cron-jobs'].State = 'Disabled'
        $global:CronFake.Tasks['agents-cron-jobs'].Settings.Enabled = $false
        (Invoke-Register '4:10').Code | Should -Be 0
        $rows = Read-List (Invoke-Schedule list)
        @($rows.Keys) | Should -Be @('cron-jobs')
        @($global:CronFake.Tasks['agents-cron-jobs'].Triggers) | Should -HaveCount 1
        $rows['cron-jobs'].State | Should -BeExactly 'loaded'
        $rows['cron-jobs'].Times | Should -BeExactly '4:10'
    }

    It 'the scheduler refuses: exit 1, both old tasks and the markers stay' {
        Add-CronFakeTask 'agents-nightly-jobs'
        Add-CronFakeTask 'audit-test-debt'
        $markers = Add-Marker
        $global:CronFake.Register = 'throw'
        (Invoke-Register).Code | Should -Be 1
        Get-Task | Should -Be @('agents-nightly-jobs', 'audit-test-debt')
        Assert-Marker $markers
    }

    It 'the scheduler reports success but the task is <case>: exit 1' -ForEach @(
        @{ case = 'absent'; mode = 'noop' }
        @{ case = 'disabled'; mode = 'disabled' }
    ) {
        $global:CronFake.Register = $mode
        (Invoke-Register).Code | Should -Be 1
    }

    It 'the check afterwards cannot ask the scheduler: exit 1' {
        $global:CronFake.OnRegister = { $global:CronFake.QueryFails = $true }
        (Invoke-Register).Code | Should -Be 1
    }

    It 'wrong arguments are refused and change nothing: <case>' -ForEach @(
        @{ case = 'no command'; words = @() }
        @{ case = 'an unknown command'; words = @('install') }
        @{ case = 'no name'; words = @('register', '--times', '3:00') }
        @{ case = 'an unknown name'; words = @('register', '--name', 'other-task', '--times', '3:00') }
        @{ case = 'no times'; words = @('register', '--name', 'cron-jobs') }
        @{ case = 'a time that does not exist'; words = @('register', '--name', 'cron-jobs', '--times', '24:00') }
        @{ case = 'an unknown name to keep'; words = @('release', '--keep', 'task-scheduler:foo') }
        @{ case = 'an empty name to keep'; words = @('release', '--keep', 'task-scheduler:') }
        @{ case = 'systemd to keep, not a scheduler of Windows'; words = @('release', '--keep', 'systemd:cron-jobs') }
        @{ case = 'crontab to keep, not a scheduler of Windows'; words = @('release', '--keep', 'crontab:cron-jobs') }
        @{ case = 'launchd to keep, not a scheduler of Windows'; words = @('release', '--keep', 'launchd:cron-jobs') }
        @{ case = 'a name to keep without its scheduler'; words = @('release', '--keep', 'cron-jobs') }
        @{ case = 'an unknown scheduler to keep'; words = @('release', '--keep', 'other:cron-jobs') }
        @{ case = 'an option without its value'; words = @('release', '--keep') }
    ) {
        Add-CronFakeTask 'agents-nightly-jobs'
        $markers = Add-Marker
        $env:CRON_JOBS_NODE = $script:Box.Node
        $env:CRON_JOBS_BASH = $script:Box.Bash
        $r = Invoke-CronScript $script:Script $words
        $r.Code | Should -Not -Be 0 -Because $r.Text
        $global:CronFake.Calls | Should -BeNullOrEmpty
        Assert-Marker $markers
    }
}
