# Tests: install/win/nightly-jobs-schedule.ps1
# Tags: TL2, scope:issue-specific, pwsh-required, installer, scheduler, test-debt, nightly-jobs, migration, qcd-kpi, node-resolution, fnm, install-marker, bash-resolution
# #3228 (detail plan S6): install/win/nightly-jobs-schedule.ps1 [-Uninstall] removes the #2488 task 'audit-test-debt'
# when Get-ScheduledTask finds it, then registers one daily 'agents-nightly-jobs' running this checkout's absolute
# bin/nightly-jobs. If removing the old task fails it registers nothing and fails (throw or non-zero exit) naming
# audit-test-debt; -Uninstall removes both. Every ScheduledTasks cmdlet is mocked over an in-memory task table.
# TL3 gap: the real Task Scheduler (principal, run-as-user, a task the user cannot delete) and a real daily fire are
# never touched. Closest-to-action: run the installer on a Windows host and check
# `Get-ScheduledTask agents-nightly-jobs, audit-test-debt` by hand.

BeforeAll {
    . (Join-Path $PSScriptRoot '..' 'lib' 'harness.ps1')
    Enter-HarnessIsolation
    Remove-Item Env:CLAUDE_CODE_SESSION_ID -ErrorAction SilentlyContinue
    $script:AgentsDir = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
    $script:Script = Join-Path $script:AgentsDir 'install' 'win' 'nightly-jobs-schedule.ps1'
    $global:Sched3228Script = $script:Script
    $script:New = 'agents-nightly-jobs'
    $script:Old = 'audit-test-debt'
    # #3228 reopen D6: every case pins the node the installer resolves (NIGHTLY_JOBS_NODE) and the state dir the
    # install marker lands in (AGENTS_STATE_DIR); the four env vars below are restored in AfterAll.
    $script:RealNode = (Get-Command node -CommandType Application | Select-Object -First 1).Source
    $script:NodeEnv = 'AGENTS_STATE_DIR', 'NIGHTLY_JOBS_NODE', 'FNM_DIR', 'FNM_MULTISHELL_PATH', 'NIGHTLY_JOBS_BASH', 'AGENTS_BASH_PATH'
    # #2488: the installer resolves bash as well (NIGHTLY_JOBS_BASH first); pin a real one, symmetric with node.
    # Windows pins Git's bin/bash.exe (three dirs above `git --exec-path`), the MINGW64 one the run needs.
    $script:RealBash = if ($IsWindows) {
        Join-Path ([IO.Path]::GetFullPath((Join-Path (& git --exec-path) '..' '..' '..'))) 'bin' 'bash.exe'
    } else { (Get-Command bash -CommandType Application | Select-Object -First 1).Source }
    $script:SavedNodeEnv = @{}
    foreach ($k in $script:NodeEnv) { $script:SavedNodeEnv[$k] = [Environment]::GetEnvironmentVariable($k) }
    # Hosts without the ScheduledTasks module get placeholder commands so Mock has something to replace.
    foreach ($n in 'Register-ScheduledTask', 'Unregister-ScheduledTask', 'Get-ScheduledTask',
        'New-ScheduledTaskAction', 'New-ScheduledTaskTrigger', 'New-ScheduledTaskSettingsSet') {
        if (-not (Get-Command $n -ErrorAction SilentlyContinue)) {
            Set-Item -Path "function:global:$n" -Value { param([Parameter(ValueFromRemainingArguments)]$Rest) }
        }
    }
    # The real Register-ScheduledTask binds -Action / -Trigger / -Settings by CIM class, so the mocks hand back
    # empty CIM instances of the classes it requires.
    function global:New-SchedTest3228Cim([string]$Class) {
        $t = 'Microsoft.Management.Infrastructure.CimInstance' -as [type]
        if ($t) { return $t::new($Class, 'Root/Microsoft/Windows/TaskScheduler') }
        [pscustomobject]@{ CimClass = $Class }
    }
    # Invoke-Sched3228 [args] — runs the installer; returns @{ Failed; Text } where Failed is a throw or a non-zero exit.
    function global:Invoke-Sched3228 {
        $global:LASTEXITCODE = 0
        $failed = $false
        $text = try { & $global:Sched3228Script @args *>&1 | ForEach-Object { "$_" } } catch { $failed = $true; "$_" }
        if ($global:LASTEXITCODE -ne 0) { $failed = $true }
        @{ Failed = $failed; Text = (@($text) -join "`n") }
    }
}
AfterAll {
    foreach ($k in $script:NodeEnv) { [Environment]::SetEnvironmentVariable($k, $script:SavedNodeEnv[$k]) }
    Remove-Variable -Name SchedTest3228, Sched3228Script -Scope Global -ErrorAction SilentlyContinue
    Remove-Item function:global:New-SchedTest3228Cim -ErrorAction SilentlyContinue
    Remove-Item function:global:Invoke-Sched3228 -ErrorAction SilentlyContinue
    Exit-HarnessIsolation
}

Describe 'nightly-jobs-schedule' -Tag 'target:install/win/nightly-jobs-schedule.ps1' {
    BeforeEach {
        # Mock bodies do not see the It scope, so the task table lives in one global, reset per It.
        # FailOld = $true makes Unregister-ScheduledTask of 'audit-test-debt' throw (the removal fault).
        $global:SchedTest3228 = @{ Tasks = @{}; Faults = [System.Collections.Generic.List[string]]::new(); Daily = 0
            Actions = [System.Collections.Generic.List[string]]::new(); Calls = [System.Collections.Generic.List[string]]::new()
            FailOld = $false; At = [System.Collections.Generic.List[string]]::new()
            Execute = [System.Collections.Generic.List[string]]::new() }
        $env:AGENTS_STATE_DIR = Join-Path $TestDrive ('state-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        $env:NIGHTLY_JOBS_NODE = $script:RealNode
        $env:NIGHTLY_JOBS_BASH = $script:RealBash
        Remove-Item Env:FNM_DIR, Env:FNM_MULTISHELL_PATH, Env:AGENTS_BASH_PATH -ErrorAction SilentlyContinue
        Mock New-ScheduledTaskAction {
            $bound = @($PesterBoundParameters.Values | ForEach-Object { "$_" })
            $global:SchedTest3228.Actions.Add($bound -join ' ')
            $global:SchedTest3228.Execute.Add("$Execute")
            New-SchedTest3228Cim 'MSFT_TaskAction'
        }
        Mock New-ScheduledTaskTrigger {
            if ($Daily) { $global:SchedTest3228.Daily++ }
            if ($At) { $global:SchedTest3228.At.Add(([datetime]$At).ToString('HH:mm')) }
            New-SchedTest3228Cim 'MSFT_TaskTrigger'
        }
        Mock New-ScheduledTaskSettingsSet { New-SchedTest3228Cim 'MSFT_TaskSettings' }
        Mock Get-ScheduledTask {
            $s = $global:SchedTest3228
            $n = [string]@($TaskName)[0]
            if ($n -and $s.Tasks.ContainsKey($n)) { return $s.Tasks[$n] }
            if ($n) { return $null }
            $s.Tasks.Values
        }
        Mock Register-ScheduledTask {
            $s = $global:SchedTest3228
            $n = [string]@($TaskName)[0]
            $s.Calls.Add("register $n")
            if ($s.Tasks.ContainsKey($n) -and -not $Force) {
                $s.Faults.Add("register over existing $n without -Force")
                throw "Cannot create a file when that file already exists: $n"
            }
            $s.Tasks[$n] = [pscustomobject]@{ TaskName = $n }
            $s.Tasks[$n]
        }
        Mock Unregister-ScheduledTask {
            $s = $global:SchedTest3228
            $n = [string]@($TaskName)[0]
            $s.Calls.Add("unregister $n")
            if ($s.FailOld -and $n -eq 'audit-test-debt') { throw "Access is denied: $n" }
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
        Test-Path -LiteralPath $script:Script | Should -BeTrue -Because 'not implemented: install/win/nightly-jobs-schedule.ps1'
    }

    It 'registering twice leaves exactly one daily agents-nightly-jobs task (idempotent)' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        & $script:Script
        & $script:Script
        @($global:SchedTest3228.Tasks.Keys) | Should -Be @($script:New)
        $global:SchedTest3228.Faults | Should -BeNullOrEmpty
        $global:SchedTest3228.Daily | Should -BeGreaterThan 0
        $global:SchedTest3228.At | Should -Not -BeNullOrEmpty -Because 'the daily trigger names its time with -At'
        @($global:SchedTest3228.At | Where-Object { $_ -ne '03:00' }) | Should -BeNullOrEmpty -Because 'the task fires at 03:00'
        Should -Invoke Register-ScheduledTask -Scope It -Times 1
    }

    It 'the task action runs this checkout''s bin/nightly-jobs by its absolute path' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        & $script:Script
        $want = (Join-Path $script:AgentsDir 'bin' 'nightly-jobs').Replace('\', '/')
        $actions = @($global:SchedTest3228.Actions | ForEach-Object { $_.Replace('\', '/') })
        $actions | Should -Not -BeNullOrEmpty
        @($actions | Where-Object { $_.ToLowerInvariant().Contains($want.ToLowerInvariant()) }) |
            Should -HaveCount $actions.Count -Because "every action names $want"
    }

    It '-Uninstall removes the task with -Confirm:$false' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        & $script:Script
        & $script:Script -Uninstall
        $global:SchedTest3228.Tasks.Count | Should -Be 0
        $global:SchedTest3228.Faults | Should -BeNullOrEmpty
        Should -Invoke Unregister-ScheduledTask -Scope It -Times 1 -Exactly
    }

    It '-Uninstall when no task exists does not error and unregisters nothing' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        { & $script:Script -Uninstall } | Should -Not -Throw
        $global:SchedTest3228.Faults | Should -BeNullOrEmpty
        Should -Invoke Unregister-ScheduledTask -Scope It -Times 0 -Exactly
    }

    It 'an old audit-test-debt task is removed before agents-nightly-jobs is registered' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
        $r = Invoke-Sched3228
        $r.Failed | Should -BeFalse -Because $r.Text
        @($global:SchedTest3228.Tasks.Keys) | Should -Be @($script:New)
        $global:SchedTest3228.Faults | Should -BeNullOrEmpty
        $calls = @($global:SchedTest3228.Calls)
        $calls.IndexOf("unregister $($script:Old)") | Should -BeGreaterOrEqual 0
        $calls.IndexOf("unregister $($script:Old)") | Should -BeLessThan $calls.IndexOf("register $($script:New)")
    }

    It 're-running after the migration leaves one task and unregisters the old one no more' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
        & $script:Script
        & $script:Script
        @($global:SchedTest3228.Tasks.Keys) | Should -Be @($script:New)
        $global:SchedTest3228.Faults | Should -BeNullOrEmpty
        @($global:SchedTest3228.Calls | Where-Object { $_ -eq "unregister $($script:Old)" }) | Should -HaveCount 1
    }

    It 'a failed removal of the old task registers nothing and fails naming audit-test-debt' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
        $global:SchedTest3228.FailOld = $true
        $r = Invoke-Sched3228
        $r.Failed | Should -BeTrue -Because 'the old task could not be removed'
        $r.Text | Should -Match 'audit-test-debt'
        $global:SchedTest3228.Tasks.ContainsKey($script:New) | Should -BeFalse
        $global:SchedTest3228.Tasks.ContainsKey($script:Old) | Should -BeTrue
        Should -Invoke Register-ScheduledTask -Scope It -Times 0 -Exactly
    }

    It '-Uninstall removes both the new and the old task' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        $global:SchedTest3228.Tasks[$script:New] = [pscustomobject]@{ TaskName = $script:New }
        $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
        $r = Invoke-Sched3228 -Uninstall
        $r.Failed | Should -BeFalse -Because $r.Text
        $global:SchedTest3228.Tasks.Count | Should -Be 0
        $global:SchedTest3228.Faults | Should -BeNullOrEmpty
        Should -Invoke Register-ScheduledTask -Scope It -Times 0 -Exactly
    }

    It '-Uninstall with only the old task removes it' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
        $r = Invoke-Sched3228 -Uninstall
        $r.Failed | Should -BeFalse -Because $r.Text
        $global:SchedTest3228.Tasks.Count | Should -Be 0
        $global:SchedTest3228.Faults | Should -BeNullOrEmpty
    }

    # PML2 (#3245 installer step retargeted): -AgentsDir <dir> makes the task run <dir>/bin/nightly-jobs from <dir>.
    # The script has no [CmdletBinding()], so before this change an -AgentsDir lands in $args unbound: the -Uninstall
    # case below passes either way; the other three fail until the parameter exists.
    It '-AgentsDir makes every action name that dir''s bin/nightly-jobs, not this checkout''s' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        $dir = Join-Path $TestDrive 'other-agents'
        New-Item -ItemType Directory -Path (Join-Path $dir 'bin') -Force | Out-Null
        $r = Invoke-Sched3228 -AgentsDir $dir
        $r.Failed | Should -BeFalse -Because $r.Text
        @($global:SchedTest3228.Tasks.Keys) | Should -Be @($script:New)
        $want = (Join-Path (Resolve-Path -LiteralPath $dir).Path 'bin' 'nightly-jobs').Replace('\', '/').ToLowerInvariant()
        $own = (Join-Path $script:AgentsDir 'bin' 'nightly-jobs').Replace('\', '/').ToLowerInvariant()
        $actions = @($global:SchedTest3228.Actions | ForEach-Object { $_.Replace('\', '/').ToLowerInvariant() })
        $actions | Should -Not -BeNullOrEmpty
        @($actions | Where-Object { $_.Contains($want) }) | Should -HaveCount $actions.Count -Because "every action names $want"
        @($actions | Where-Object { $_.Contains($own) }) | Should -BeNullOrEmpty
    }

    It '-AgentsDir sets the action''s working directory to that dir' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        $dir = Join-Path $TestDrive 'wd-agents'
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        & $script:Script -AgentsDir $dir
        Should -Invoke New-ScheduledTaskAction -Scope It -Times 1 -Exactly -ParameterFilter {
            $WorkingDirectory -and ($WorkingDirectory.TrimEnd('\', '/') -eq (Resolve-Path -LiteralPath $dir).Path.TrimEnd('\', '/'))
        }
    }

    It 'a relative -AgentsDir is resolved against the current location' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        $dir = Join-Path $TestDrive 'rel-agents'
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        Push-Location -LiteralPath $TestDrive
        try { $r = Invoke-Sched3228 -AgentsDir 'rel-agents' } finally { Pop-Location }
        $r.Failed | Should -BeFalse -Because $r.Text
        $want = (Join-Path (Resolve-Path -LiteralPath $dir).Path 'bin' 'nightly-jobs').Replace('\', '/').ToLowerInvariant()
        @($global:SchedTest3228.Actions | Where-Object { $_.Replace('\', '/').ToLowerInvariant().Contains($want) }) |
            Should -Not -BeNullOrEmpty -Because ($global:SchedTest3228.Actions -join ' | ')
    }

    It '-Uninstall -AgentsDir removes the task' {
        Test-Path -LiteralPath $script:Script | Should -BeTrue
        $dir = Join-Path $TestDrive 'un-agents'
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        $global:SchedTest3228.Tasks[$script:New] = [pscustomobject]@{ TaskName = $script:New }
        $r = Invoke-Sched3228 -Uninstall -AgentsDir $dir
        $r.Failed | Should -BeFalse -Because $r.Text
        $global:SchedTest3228.Tasks.Count | Should -Be 0
        $global:SchedTest3228.Faults | Should -BeNullOrEmpty
        Should -Invoke Register-ScheduledTask -Scope It -Times 0 -Exactly
    }

    # #3228 reopen D1 + D4: the task runs node by the absolute path Resolve-NightlyNode found (NIGHTLY_JOBS_NODE, then
    # Get-Command node, with the fnm multishell path swapped for FNM_DIR\aliases\default\node.exe), resolved before any
    # task is touched; a successful register writes the install marker <AGENTS_STATE_DIR>/logs/nightly-install.json.
    Context 'node resolution and install marker (#3228 reopen)' {
        BeforeAll {
            function script:Norm([string]$p) { ([IO.Path]::GetFullPath($p)).Replace('\', '/').TrimEnd('/').ToLowerInvariant() }
            function script:MarkerPath { Join-Path $env:AGENTS_STATE_DIR 'logs' 'nightly-install.json' }
            # Use-FakeNodeOnPath <source|$null> - Get-Command node answers with <source> (or nothing) and NIGHTLY_JOBS_NODE is unset.
            function script:Use-FakeNodeOnPath([string]$Source) {
                Remove-Item Env:NIGHTLY_JOBS_NODE -ErrorAction SilentlyContinue
                $global:SchedTest3228.FakeNode = $Source
                Mock Get-Command -ParameterFilter { @($Name) -contains 'node' } {
                    $src = $global:SchedTest3228.FakeNode
                    if ($src) { [pscustomobject]@{ Name = 'node.exe'; Source = $src; Path = $src; CommandType = 'Application' } }
                }
            }
            # Assert-NodeRefusal $r - nothing was unregistered or registered, the old task is kept, and the message
            # names both ways out.
            function script:Assert-NodeRefusal($r) {
                $r.Failed | Should -BeTrue -Because 'no node could be resolved'
                $r.Text | Should -Match 'NIGHTLY_JOBS_NODE'
                $r.Text | Should -Match 'AUDIT_TEST_DEBT_SCHEDULE=off'
                Should -Invoke Unregister-ScheduledTask -Scope It -Times 0 -Exactly
                Should -Invoke Register-ScheduledTask -Scope It -Times 0 -Exactly
                $global:SchedTest3228.Tasks.ContainsKey($script:Old) | Should -BeTrue -Because 'the old task is removed only after node resolves'
                $global:SchedTest3228.Tasks.ContainsKey($script:New) | Should -BeFalse
            }
        }

        It '-Execute is the absolute node path from NIGHTLY_JOBS_NODE, not the bare word node' {
            $r = Invoke-Sched3228
            $r.Failed | Should -BeFalse -Because $r.Text
            $global:SchedTest3228.Execute | Should -HaveCount 1
            Norm $global:SchedTest3228.Execute[0] | Should -Be (Norm $env:NIGHTLY_JOBS_NODE)
        }

        It 'without NIGHTLY_JOBS_NODE, -Execute is the Source Get-Command node gives' {
            Use-FakeNodeOnPath $script:RealNode
            $r = Invoke-Sched3228
            $r.Failed | Should -BeFalse -Because $r.Text
            Norm $global:SchedTest3228.Execute[0] | Should -Be (Norm $script:RealNode)
        }

        It 'a node under FNM_MULTISHELL_PATH is swapped for FNM_DIR\aliases\default\node.exe' {
            $fnm = Join-Path $TestDrive 'fnm'
            $alias = Join-Path $fnm 'aliases' 'default'
            New-Item -ItemType Directory -Path $alias -Force | Out-Null
            $aliasNode = Join-Path $alias 'node.exe'
            try { New-Item -ItemType HardLink -Path $aliasNode -Target $script:RealNode -ErrorAction Stop | Out-Null }
            catch { Copy-Item -LiteralPath $script:RealNode -Destination $aliasNode }
            $multi = Join-Path $TestDrive 'fnm_multishells' '123_456'
            New-Item -ItemType Directory -Path $multi -Force | Out-Null
            $env:FNM_DIR = $fnm
            $env:FNM_MULTISHELL_PATH = $multi
            Use-FakeNodeOnPath (Join-Path $multi 'node.exe')
            $r = Invoke-Sched3228
            $r.Failed | Should -BeFalse -Because $r.Text
            Norm $global:SchedTest3228.Execute[0] | Should -Be (Norm $aliasNode) -Because 'the per-shell fnm dir is gone after reboot'
        }

        It 'no node on PATH and no NIGHTLY_JOBS_NODE: fails before touching any task' {
            $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
            Use-FakeNodeOnPath $null
            Assert-NodeRefusal (Invoke-Sched3228)
        }

        It 'NIGHTLY_JOBS_NODE naming a missing file: fails before touching any task' {
            $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
            $env:NIGHTLY_JOBS_NODE = Join-Path $TestDrive 'no-such-node.exe'
            Assert-NodeRefusal (Invoke-Sched3228)
        }

        It 'an fnm multishell node with FNM_DIR missing: fails before touching any task' {
            $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
            $multi = Join-Path $TestDrive 'fnm_multishells' '789_0'
            New-Item -ItemType Directory -Path $multi -Force | Out-Null
            $env:FNM_DIR = Join-Path $TestDrive 'no-fnm-dir'
            $env:FNM_MULTISHELL_PATH = $multi
            Use-FakeNodeOnPath (Join-Path $multi 'node.exe')
            Assert-NodeRefusal (Invoke-Sched3228)
        }

        It 'a successful register writes the install marker naming the scheduler and the node' {
            $r = Invoke-Sched3228
            $r.Failed | Should -BeFalse -Because $r.Text
            Test-Path -LiteralPath (MarkerPath) | Should -BeTrue -Because 'the installer runs bin/nightly-jobs --mark-installed'
            $m = Get-Content -LiteralPath (MarkerPath) -Raw | ConvertFrom-Json
            "$($m.scheduler)" | Should -Not -BeNullOrEmpty
            Norm "$($m.node)" | Should -Be (Norm $env:NIGHTLY_JOBS_NODE)
            { [datetime]::Parse("$($m.ts)") } | Should -Not -Throw
        }

        It 'a refused install writes no marker' {
            Use-FakeNodeOnPath $null
            (Invoke-Sched3228).Failed | Should -BeTrue
            Test-Path -LiteralPath (MarkerPath) | Should -BeFalse
        }

        It 'a marker write that fails makes the installer fail' {
            $file = Join-Path $TestDrive 'state-is-a-file'
            Set-Content -LiteralPath $file -Value 'x'
            $env:AGENTS_STATE_DIR = $file
            $r = Invoke-Sched3228
            $r.Failed | Should -BeTrue -Because 'an unwritten marker is reported, not swallowed'
        }

        It '-Uninstall removes the install marker' {
            (Invoke-Sched3228).Failed | Should -BeFalse
            Test-Path -LiteralPath (MarkerPath) | Should -BeTrue
            $r = Invoke-Sched3228 -Uninstall
            $r.Failed | Should -BeFalse -Because $r.Text
            Test-Path -LiteralPath (MarkerPath) | Should -BeFalse
        }

        It '-Uninstall with no resolvable node still removes the tasks (warning only)' {
            $global:SchedTest3228.Tasks[$script:New] = [pscustomobject]@{ TaskName = $script:New }
            $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
            Use-FakeNodeOnPath $null
            $r = Invoke-Sched3228 -Uninstall
            $r.Failed | Should -BeFalse -Because $r.Text
            $global:SchedTest3228.Tasks.Count | Should -Be 0
        }

        It 'NIGHTLY_JOBS_NODE naming a file that exists but exits 1: fails before touching any task' {
            $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
            if ($IsWindows) {
                $bad = Join-Path $TestDrive 'exit1-node.cmd'
                Set-Content -LiteralPath $bad -Value '@exit /b 1'
            } else {
                $bad = Join-Path $TestDrive 'exit1-node'
                Set-Content -LiteralPath $bad -Value "#!/bin/sh`nexit 1"
                & chmod +x $bad
            }
            $env:NIGHTLY_JOBS_NODE = $bad
            Assert-NodeRefusal (Invoke-Sched3228)
        }

        It 'an fnm multishell node with FNM_DIR present but no default-alias node: fails before touching any task' {
            $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
            $fnm = Join-Path $TestDrive 'fnm-no-alias'
            New-Item -ItemType Directory -Path (Join-Path $fnm 'aliases') -Force | Out-Null
            $multi = Join-Path $TestDrive 'fnm_multishells' '321_0'
            New-Item -ItemType Directory -Path $multi -Force | Out-Null
            $env:FNM_DIR = $fnm
            $env:FNM_MULTISHELL_PATH = $multi
            Use-FakeNodeOnPath (Join-Path $multi 'node.exe')
            Assert-NodeRefusal (Invoke-Sched3228)
        }

        It 'FNM_MULTISHELL_PATH unset: a fnm_multishells segment in the node path still selects the default alias' {
            $fnm = Join-Path $TestDrive 'fnm-seg'
            $alias = Join-Path $fnm 'aliases' 'default'
            New-Item -ItemType Directory -Path $alias -Force | Out-Null
            $aliasNode = Join-Path $alias 'node.exe'
            try { New-Item -ItemType HardLink -Path $aliasNode -Target $script:RealNode -ErrorAction Stop | Out-Null }
            catch { Copy-Item -LiteralPath $script:RealNode -Destination $aliasNode }
            $multi = Join-Path $TestDrive 'fnm_multishells' '555_1'
            New-Item -ItemType Directory -Path $multi -Force | Out-Null
            $env:FNM_DIR = $fnm
            Use-FakeNodeOnPath (Join-Path $multi 'node.exe')
            $r = Invoke-Sched3228
            $r.Failed | Should -BeFalse -Because $r.Text
            Norm $global:SchedTest3228.Execute[0] | Should -Be (Norm $aliasNode) -Because 'the fnm_multishells segment marks a per-shell node'
        }
    }

    # #2488 (detail plan, installer step): Resolve-NightlyBash runs `bin/nightly-jobs --resolve-bash` right after node
    # resolves and before any task is touched; the action's -Argument becomes `"<cli>" --bash "<bash>"`.
    # -Uninstall never resolves bash.
    Context 'bash resolution (#2488)' {
        It 'the action Argument passes --bash with the quoted NIGHTLY_JOBS_BASH path' {
            $r = Invoke-Sched3228
            $r.Failed | Should -BeFalse -Because $r.Text
            $want = ('--bash "' + $env:NIGHTLY_JOBS_BASH + '"').Replace('\', '/').ToLowerInvariant()
            $actions = @($global:SchedTest3228.Actions | ForEach-Object { $_.Replace('\', '/').ToLowerInvariant() })
            $actions | Should -HaveCount 1
            $actions[0].Contains($want) | Should -BeTrue -Because "the action is [$($actions[0])], want [$want]"
        }

        It 'an unresolvable NIGHTLY_JOBS_BASH fails before touching any task' {
            $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
            $env:NIGHTLY_JOBS_BASH = Join-Path $TestDrive 'no-such-bash.exe'
            $r = Invoke-Sched3228
            $r.Failed | Should -BeTrue -Because 'no bash could be resolved'
            $r.Text | Should -Match 'NIGHTLY_JOBS_BASH'
            Should -Invoke Unregister-ScheduledTask -Scope It -Times 0 -Exactly
            Should -Invoke Register-ScheduledTask -Scope It -Times 0 -Exactly
            $global:SchedTest3228.Tasks.ContainsKey($script:Old) | Should -BeTrue -Because 'the old task is removed only after bash resolves'
            $global:SchedTest3228.Tasks.ContainsKey($script:New) | Should -BeFalse
        }

        It '-Uninstall with an unresolvable NIGHTLY_JOBS_BASH still removes the tasks' {
            $global:SchedTest3228.Tasks[$script:New] = [pscustomobject]@{ TaskName = $script:New }
            $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
            $env:NIGHTLY_JOBS_BASH = Join-Path $TestDrive 'no-such-bash.exe'
            $r = Invoke-Sched3228 -Uninstall
            $r.Failed | Should -BeFalse -Because $r.Text
            $global:SchedTest3228.Tasks.Count | Should -Be 0
        }
    }
}
