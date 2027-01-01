# Tests: install/win/cron-jobs-schedule.ps1
# Tags: TL2, scope:issue-specific, pwsh-required, installer, scheduler, test-debt, cron-jobs, migration, qcd-kpi, node-resolution, fnm, install-marker, bash-resolution
# #3228 / #3383: `list` / `register` / `release`, the move of the tasks 'audit-test-debt' and 'agents-nightly-jobs' to
# 'agents-cron-jobs', and which node and bash the task runs. Everything runs on guarded copies over the in-memory
# scheduler of feature-3383-cron-jobs-schedule/. The POSIX mirrors are feature-3228- and feature-3383-cron-jobs-schedule*.sh.
# TL3 gap: the real Task Scheduler (principal, access errors, the objects it returns), a real daily fire, and Windows
# killing this script together with the node that started it. Closest-to-action: `cron-jobs-schedule.ps1 list` on a Windows
# host, at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.

BeforeAll {
    . (Join-Path $PSScriptRoot '..' 'lib' 'harness.ps1')
    Enter-HarnessIsolation
    . (Join-Path $PSScriptRoot 'feature-3383-cron-jobs-schedule' 'fake-scheduler.ps1')
    . (Join-Path $PSScriptRoot 'feature-3383-cron-jobs-schedule' 'sandbox.ps1')
    Reset-CronFake
    Install-CronFakeCommand
    $script:Checkout = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
    Enter-CronSandbox (Join-Path ([System.IO.Path]::GetTempPath()) ('cron3228-' + [guid]::NewGuid().ToString('N')))
    $script:Box = $global:CronSandbox
    $script:StubPath = $env:PATH
    $script:New = 'agents-cron-jobs'
    $script:Nightly = 'agents-nightly-jobs'
    $script:Old = 'audit-test-debt'
    # Kept, not thrown, so that every case below fails with the reason.
    $script:TreeError = ''
    try { New-CronSandboxTree $script:Checkout $script:Box.Tree } catch { $script:TreeError = "$_" }

    # Invoke-Sched3228 [args] [-Tree <checkout>] - node and bash come from the environment unless the args name them.
    function script:Invoke-Sched3228([string[]]$Words, [string]$Tree = $script:Box.Tree) {
        Invoke-CronScript (Join-Path $Tree 'install' 'win' 'cron-jobs-schedule.ps1') $Words
    }
    function script:Invoke-Register3228 { Invoke-Sched3228 @('register', '--name', 'cron-jobs', '--times', '3:00') }
    function script:Norm([string]$p) { ([IO.Path]::GetFullPath($p.Trim('"'))).Replace('\', '/').TrimEnd('/').ToLowerInvariant() }
    function script:Get-Execute { Norm @($global:CronFake.Registered.Actions)[0].Execute }
    # Add-Node3228 <dir> - a working node.exe in <dir>.
    function script:Add-Node3228([string]$Dir) {
        New-Item -ItemType Directory -Path $Dir -Force | Out-Null
        $to = Join-Path $Dir 'node.exe'
        try { New-Item -ItemType HardLink -Path $to -Target $script:Box.Node -ErrorAction Stop | Out-Null }
        catch { Copy-Item -LiteralPath $script:Box.Node -Destination $to -Force }
        $to
    }
    # Use-PathNode3228 <dir> - CRON_JOBS_NODE is unset and node on PATH is the one in <dir>; '' leaves no node at all.
    function script:Use-PathNode3228([string]$Dir) {
        Remove-Item Env:CRON_JOBS_NODE -ErrorAction SilentlyContinue
        $env:PATH = $Dir + $(if ($Dir) { [IO.Path]::PathSeparator }) + (Join-Path $env:SystemRoot 'System32')
    }
    # Assert-Untouched3228 <run> <words> - the run failed, said <words>, and changed no task.
    function script:Assert-Untouched3228($Run, [string]$Words) {
        $Run.Code | Should -Be 1 -Because $Run.Text
        $Run.Text | Should -Match $Words
        $global:CronFake.Calls | Should -BeNullOrEmpty
        @($global:CronFake.Tasks.Keys) | Should -Be @($script:Old)
    }

    # The helpers below serve the fragments of the Context 'list, register and release (#3383)'.
    $script:Script = Join-Path $script:Box.Tree 'install' 'win' 'cron-jobs-schedule.ps1'
    function script:Invoke-Schedule { Invoke-CronScript $script:Script $args }
    function script:Invoke-Register([string]$Times = '3:00', [string[]]$More = @()) {
        Invoke-CronScript $script:Script (@('register', '--name', 'cron-jobs', '--times', $Times, '--node', $script:Box.Node, '--bash', $script:Box.Bash) + $More)
    }
    # Read-List <run> - logical name -> @{ State; Times; Command }; fails unless every timer is its four lines in order.
    function script:Read-List($Run) {
        $rows = [ordered]@{}
        $keys = @($Run.Lines | Where-Object { $_ -cmatch '^[A-Z]+=' })
        ($keys.Count % 4) | Should -Be 0 -Because $Run.Text
        for ($i = 0; $i -lt $keys.Count; $i += 4) {
            $keys[$i] | Should -MatchExactly '^TIMER=task-scheduler:\S+$'
            $keys[$i + 1] | Should -MatchExactly '^STATE='
            $keys[$i + 2] | Should -MatchExactly '^TIMES='
            $keys[$i + 3] | Should -MatchExactly '^COMMAND='
            $rows[($keys[$i] -replace '^[^:]*:')] = @{ State = $keys[$i + 1].Substring(6); Times = $keys[$i + 2].Substring(6); Command = $keys[$i + 3].Substring(8) }
        }
        $rows
    }
    function script:Get-Task { @($global:CronFake.Tasks.Keys | Where-Object { $_ -ne 'other-task' }) }
    function script:Get-Call([string]$Verb) { @($global:CronFake.Calls | Where-Object { $_ -like "$Verb *" }) }
    # Add-Marker - writes the four markers, each with its own bytes; returns path -> text.
    function script:Add-Marker {
        $all = [ordered]@{}
        foreach ($p in Get-CronSandboxMarker) { $all[$p] = "{`"v`":1, `"n`": $($all.Count)}`r`n"; Write-CronSandboxFile $p $all[$p] }
        $all
    }
    function script:Assert-Marker($Want) {
        foreach ($p in $Want.Keys) {
            Test-Path -LiteralPath $p | Should -BeTrue -Because "$p stays"
            [System.IO.File]::ReadAllText($p) | Should -BeExactly $Want[$p]
        }
    }
    function script:Assert-NoMarker { foreach ($p in Get-CronSandboxMarker) { Test-Path -LiteralPath $p | Should -BeFalse -Because "$p goes" } }
}
AfterAll {
    if (Get-Command Exit-CronSandbox -ErrorAction Ignore) { Exit-CronSandbox }
    if (Get-Command Uninstall-CronFake -ErrorAction Ignore) { Uninstall-CronFake }
    Exit-HarnessIsolation
}

Describe 'cron-jobs-schedule' -Tag 'target:install/win/cron-jobs-schedule.ps1' {
    BeforeEach {
        if ($script:TreeError) { throw $script:TreeError }
        Reset-CronFake
        Enable-CronFakeMock
        Reset-CronSandbox
        $env:PATH = $script:StubPath
        $env:CRON_JOBS_NODE = $script:Box.Node
        $env:CRON_JOBS_BASH = $script:Box.Bash
    }
    AfterEach { if (-not $script:TreeError) { $global:CronFake.Faults | Should -BeNullOrEmpty } }

    It 'the registration script exists' {
        Test-Path -LiteralPath (Join-Path $script:Checkout 'install' 'win' 'cron-jobs-schedule.ps1') | Should -BeTrue
    }

    It 'registering keeps both old tasks; release --keep cron-jobs then removes them' {
        Add-CronFakeTask $script:Old
        Add-CronFakeTask $script:Nightly
        $r = Invoke-Register3228
        $r.Code | Should -Be 0 -Because $r.Text
        $global:CronFake.Tasks.Count | Should -Be 3 -Because 'the new task is proven before an old one goes'
        $r = Invoke-Sched3228 @('release', '--keep', 'task-scheduler:cron-jobs')
        $r.Code | Should -Be 0 -Because $r.Text
        @($global:CronFake.Tasks.Keys) | Should -Be @($script:New)
    }

    It 'an old task that cannot be removed is named, and the new one stays' {
        Add-CronFakeTask $script:Old
        (Invoke-Register3228).Code | Should -Be 0
        $global:CronFake.Unregister[$script:Old] = 'refuse'
        $r = Invoke-Sched3228 @('release', '--keep', 'task-scheduler:cron-jobs')
        $r.Code | Should -Be 1 -Because $r.Text
        $r.Lines | Should -Contain 'LEFTOVER=task-scheduler:audit-test-debt'
        $global:CronFake.Tasks.Contains($script:New) | Should -BeTrue
    }

    It 'the task runs bin/cron-jobs of the checkout the script lies in, wherever it is called from' {
        $other = Join-Path $script:Box.Root 'other checkout'
        New-CronSandboxTree $script:Checkout $other
        Push-Location -LiteralPath $script:Box.Home
        try { $r = Invoke-Sched3228 @('register', '--name', 'cron-jobs', '--times', '3:00') -Tree $other } finally { Pop-Location }
        $r.Code | Should -Be 0 -Because $r.Text
        $line = @($global:CronFake.Registered.Actions)[0].Arguments.Replace('\', '/').ToLowerInvariant()
        $line.Contains((Norm (Join-Path $other 'bin' 'cron-jobs'))) | Should -BeTrue -Because $line
        $line.Contains((Norm $script:Box.Tree)) | Should -BeFalse -Because $line
    }

    It 'register writes no install marker: the caller does, once the task is proven' {
        (Invoke-Register3228).Code | Should -Be 0
        foreach ($p in Get-CronSandboxMarker) { Test-Path -LiteralPath $p | Should -BeFalse -Because $p }
    }

    Context 'node resolution (#3228 reopen)' {
        It 'the task runs the absolute path of CRON_JOBS_NODE, not the bare word node' {
            $r = Invoke-Register3228
            $r.Code | Should -Be 0 -Because $r.Text
            Get-Execute | Should -Be (Norm $script:Box.Node)
        }

        It '--node wins over CRON_JOBS_NODE' {
            $mine = Add-Node3228 (Join-Path $script:Box.Root 'arg-node')
            $r = Invoke-Sched3228 @('register', '--name', 'cron-jobs', '--times', '3:00', '--node', $mine)
            $r.Code | Should -Be 0 -Because $r.Text
            Get-Execute | Should -Be (Norm $mine)
        }

        It 'without CRON_JOBS_NODE, the task runs the node on PATH' {
            $dir = Join-Path $script:Box.Root 'path-node'
            $node = Add-Node3228 $dir
            Use-PathNode3228 $dir
            $r = Invoke-Register3228
            $r.Code | Should -Be 0 -Because $r.Text
            Get-Execute | Should -Be (Norm $node)
        }

        It 'fnm''s per-shell node is swapped for the default alias (<case>)' -ForEach @(
            @{ case = 'FNM_MULTISHELL_PATH set'; set = $true }
            @{ case = 'only the folder name tells'; set = $false }
        ) {
            $env:FNM_DIR = Join-Path $script:Box.Root 'fnm'
            $alias = Add-Node3228 (Join-Path $env:FNM_DIR 'aliases' 'default')
            $multi = Join-Path $script:Box.Root 'fnm_multishells' '123_456'
            Add-Node3228 $multi | Out-Null
            if ($set) { $env:FNM_MULTISHELL_PATH = $multi }
            Use-PathNode3228 $multi
            $r = Invoke-Register3228
            $r.Code | Should -Be 0 -Because $r.Text
            Get-Execute | Should -Be (Norm $alias) -Because 'the per-shell dir is gone after reboot'
        }

        It 'fails before touching any task and names CRON_JOBS_NODE: <case>' -ForEach @(
            @{ case = 'no node at all'; how = 'none' }
            @{ case = 'CRON_JOBS_NODE names a missing file'; how = 'missing' }
            @{ case = 'CRON_JOBS_NODE names a program that exits 1'; how = 'exit1' }
            @{ case = 'an fnm per-shell node and no FNM_DIR'; how = 'no-fnm-dir' }
            @{ case = 'an fnm per-shell node and no default alias'; how = 'no-alias' }
        ) {
            Add-CronFakeTask $script:Old
            $multi = Join-Path $script:Box.Root 'fnm_multishells' '789_0'
            switch ($how) {
                'none' { Use-PathNode3228 '' }
                'missing' { $env:CRON_JOBS_NODE = Join-Path $script:Box.Root 'no-such-node.exe' }
                'exit1' {
                    $env:CRON_JOBS_NODE = Join-Path $script:Box.Root 'exit1-node.cmd'
                    Set-Content -LiteralPath $env:CRON_JOBS_NODE -Value '@exit /b 1'
                }
                default {
                    Add-Node3228 $multi | Out-Null
                    $env:FNM_MULTISHELL_PATH = $multi
                    if ($how -eq 'no-alias') { $env:FNM_DIR = Join-Path $script:Box.Root 'fnm-empty' }
                    Use-PathNode3228 $multi
                }
            }
            Assert-Untouched3228 (Invoke-Register3228) 'CRON_JOBS_NODE'
        }

        It 'list and release need no node' {
            Add-CronFakeTask $script:New
            Add-CronFakeTask $script:Old
            Use-PathNode3228 ''
            (Invoke-Sched3228 @('list')).Code | Should -Be 0
            $r = Invoke-Sched3228 @('release')
            $r.Code | Should -Be 0 -Because $r.Text
            $global:CronFake.Tasks.Count | Should -Be 0
        }
    }

    # Pattern A split: the bash resolution (#2488) and relative CRON_JOBS_NODE (#3228 p3-11) Contexts live in the
    # sibling fragment dir; dot-sourced during discovery, so they register inside this Describe (one case, one target).
    . (Join-Path $PSScriptRoot 'feature-3228-cron-jobs-schedule' 'resolution.ps1')

    # node and bash come from the arguments here, never from the environment, and a task of someone else is there.
    Context 'list, register and release (#3383)' {
        BeforeEach {
            Remove-Item Env:CRON_JOBS_NODE, Env:CRON_JOBS_BASH -ErrorAction SilentlyContinue
            Add-CronFakeTask 'other-task' -Times '09:30'
        }
        AfterEach {
            if (-not $script:TreeError) {
                $global:CronFake.Tasks.Contains('other-task') | Should -BeTrue -Because 'a task of someone else is never touched'
                Test-Path -LiteralPath $script:Box.ToolLog | Should -BeFalse -Because 'no bare node or child shell may start'
            }
        }

        . (Join-Path $PSScriptRoot 'feature-3228-cron-jobs-schedule' 'list-register.ps1')
        . (Join-Path $PSScriptRoot 'feature-3228-cron-jobs-schedule' 'release.ps1')
        . (Join-Path $PSScriptRoot 'feature-3228-cron-jobs-schedule' 'uninstalled-mark.ps1')
    }
}
