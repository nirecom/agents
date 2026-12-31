# Tests: install/win/audit-test-debt.ps1, install.ps1
# Tags: TL2, scope:issue-specific, pwsh-required, installer, scheduler, test-debt, config-flag, test-lang-exception:text-only, nightly-jobs, node-resolution, install-marker
# #2488: the install.ps1 step for the test debt audit schedule; mirror of feature-2488-audit-test-debt-installer-step.sh.
# Assumed interface: no argument; runs install/win/nightly-jobs-schedule.ps1 (#3228; the #2488 schedule script is gone)
# in this process; success is what Invoke-InstallStep reads (no throw, $LASTEXITCODE 0). AUDIT_TEST_DEBT_SCHEDULE
# off -> unregister, on / unset -> register, other -> names the value and exit 1. The task runs the main checkout's
# bin/nightly-jobs ($env:AGENTS_MAIN_ROOT, else the parent of git's common dir).
# ScheduledTasks cmdlets are mocked; every run goes through a copied tree with no .env.
# TL3 gap: the real Task Scheduler and install.ps1 running this step end to end.
# Closest-to-action: run install.ps1 on a Windows host and check `Get-ScheduledTask audit-test-debt`.

BeforeAll {
    . (Join-Path $PSScriptRoot '..' 'lib' 'harness.ps1')
    Enter-HarnessIsolation
    Remove-Item Env:CLAUDE_CODE_SESSION_ID -ErrorAction SilentlyContinue
    $script:AgentsDir = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
    $script:StepRel = 'install/win/audit-test-debt.ps1'
    $script:Root = Join-Path ([System.IO.Path]::GetTempPath()) ('step2488-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $script:Root -Force | Out-Null
    $script:Saved = @{}
    foreach ($n in 'AGENTS_MAIN_ROOT', 'AUDIT_TEST_DEBT_SCHEDULE', 'CLAUDE_TRANSCRIPT_BASE_DIR', 'PATH',
        'AGENTS_STATE_DIR', 'NIGHTLY_JOBS_NODE', 'FNM_DIR', 'FNM_MULTISHELL_PATH') {
        $script:Saved[$n] = [Environment]::GetEnvironmentVariable($n)
    }
    # #3228 reopen D6: the schedule script resolves node (NIGHTLY_JOBS_NODE first) and writes its install marker under
    # AGENTS_STATE_DIR; every case pins both (BeforeEach).
    $script:RealNode = (Get-Command node -CommandType Application | Select-Object -First 1).Source
    $env:CLAUDE_TRANSCRIPT_BASE_DIR = Join-Path $script:Root 'transcripts'
    New-Item -ItemType Directory -Path $env:CLAUDE_TRANSCRIPT_BASE_DIR -Force | Out-Null
    Remove-Item Env:AUDIT_TEST_DEBT_SCHEDULE -ErrorAction SilentlyContinue

    # A child pwsh / powershell would escape the mocks and reach the real Task Scheduler: these stubs answer
    # first on PATH, refuse, and leave a marker the cases check.
    $script:StubDir = Join-Path $script:Root 'stub'
    $script:ChildMarker = Join-Path $script:Root 'child-shell-started'
    New-Item -ItemType Directory -Path $script:StubDir -Force | Out-Null
    foreach ($n in 'pwsh', 'powershell') {
        Set-Content -LiteralPath (Join-Path $script:StubDir "$n.cmd") -Value "@echo started>`"$script:ChildMarker`"`r`n@exit /b 99"
    }
    $env:PATH = $script:StubDir + [System.IO.Path]::PathSeparator + $script:Saved['PATH']

    foreach ($n in 'Register-ScheduledTask', 'Unregister-ScheduledTask', 'Get-ScheduledTask',
        'New-ScheduledTaskAction', 'New-ScheduledTaskTrigger', 'New-ScheduledTaskSettingsSet') {
        if (-not (Get-Command $n -ErrorAction SilentlyContinue)) {
            Set-Item -Path "function:global:$n" -Value { param([Parameter(ValueFromRemainingArguments)]$Rest) }
        }
    }
    function global:New-StepTest2488Cim([string]$Class) {
        $t = 'Microsoft.Management.Infrastructure.CimInstance' -as [type]
        if ($t) { return $t::new($Class, 'Root/Microsoft/Windows/TaskScheduler') }
        [pscustomobject]@{ CimClass = $Class }
    }

    # New-StepTree2488 <dir> [<rel to drop>] — a checkout copy: the step, the schedule script, the CLI and the config chain.
    function script:New-StepTree2488([string]$Dir, [string]$Drop = '') {
        foreach ($d in 'install/win', 'bin', 'hooks') { New-Item -ItemType Directory -Path (Join-Path $Dir $d) -Force | Out-Null }
        $step = Join-Path $script:AgentsDir $script:StepRel
        if (Test-Path -LiteralPath $step) { Copy-Item -LiteralPath $step -Destination (Join-Path $Dir $script:StepRel) }
        foreach ($rel in 'install/win/nightly-jobs-schedule.ps1', 'bin/get-config-var.ps1', 'bin/get-config-var', 'bin/nightly-jobs', 'bin/audit-test-debt') {
            Copy-Item -LiteralPath (Join-Path $script:AgentsDir $rel) -Destination (Join-Path $Dir $rel)
        }
        # #3380: the schedule script's node resolver lives in the lib/ beside it.
        $winLib = Join-Path $script:AgentsDir 'install/win/lib'
        if (Test-Path -LiteralPath $winLib) { Copy-Item -LiteralPath $winLib -Destination (Join-Path $Dir 'install/win') -Recurse }
        foreach ($rel in 'hooks/lib', 'hooks/workflow-state') {
            Copy-Item -LiteralPath (Join-Path $script:AgentsDir $rel) -Destination (Join-Path $Dir 'hooks') -Recurse
        }
        # The schedule script runs this tree's bin/nightly-jobs --mark-installed, which needs its bin/lib modules.
        New-Item -ItemType Directory -Path (Join-Path $Dir 'bin/lib') -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $script:AgentsDir 'bin/lib/nightly-jobs') -Destination (Join-Path $Dir 'bin/lib') -Recurse
        # #2488: bin/lib/nightly-jobs/{run,bash}.js require ../bash-path (--resolve-bash); without it the schedule script
        # finds no bash and registers nothing. git-for-windows-locate.js comes with the hooks/lib copy above.
        Copy-Item -LiteralPath (Join-Path $script:AgentsDir 'bin/lib/bash-path.js') -Destination (Join-Path $Dir 'bin/lib')
        if ($Drop) { Remove-Item -LiteralPath (Join-Path $Dir $Drop) -Force }
        $Dir
    }

    # Invoke-Step2488 <step> <env> — runs the step the way Invoke-InstallStep does; $null in <env> removes the variable.
    function script:Invoke-Step2488([string]$Step, [hashtable]$Vars) {
        $before = @{}
        foreach ($k in $Vars.Keys) { $before[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $Vars[$k]) }
        $global:LASTEXITCODE = 0
        $threw = $null
        $out = ''
        Push-Location -LiteralPath $script:Root
        try {
            $out = & $Step *>&1 | Out-String
        } catch {
            $threw = $_
        } finally {
            Pop-Location
            foreach ($k in $before.Keys) { [Environment]::SetEnvironmentVariable($k, $before[$k]) }
        }
        [pscustomobject]@{ Code = $global:LASTEXITCODE; Threw = $threw; Out = $out }
    }

    # Get-Naming2488 <dir> — the recorded actions that name <dir>/bin/nightly-jobs, compared case-insensitively.
    function script:Get-Naming2488([string]$Dir) {
        $want = (Join-Path $Dir 'bin' 'nightly-jobs').Replace('\', '/').ToLowerInvariant()
        @($global:StepTest2488.Actions | Where-Object { $_.Replace('\', '/').ToLowerInvariant().Contains($want) })
    }

    $script:Main = New-StepTree2488 (Join-Path $script:Root 'main-tree')
    $script:MainStep = Join-Path $script:Main $script:StepRel
}
AfterAll {
    foreach ($n in $script:Saved.Keys) { [Environment]::SetEnvironmentVariable($n, $script:Saved[$n]) }
    Remove-Variable -Name StepTest2488 -Scope Global -ErrorAction SilentlyContinue
    Remove-Item function:global:New-StepTest2488Cim -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $script:Root -Recurse -Force -ErrorAction SilentlyContinue
    Exit-HarnessIsolation
}

Describe 'audit-test-debt installer step' -Tag 'target:install/win/audit-test-debt.ps1' {
    BeforeEach {
        $global:StepTest2488 = @{ Tasks = @{}; Faults = [System.Collections.Generic.List[string]]::new()
            Actions = [System.Collections.Generic.List[string]]::new(); Execute = [System.Collections.Generic.List[string]]::new() }
        Remove-Item -LiteralPath $script:ChildMarker -ErrorAction SilentlyContinue
        $env:AGENTS_STATE_DIR = Join-Path $script:Root ('state-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        $env:NIGHTLY_JOBS_NODE = $script:RealNode
        Remove-Item Env:FNM_DIR, Env:FNM_MULTISHELL_PATH -ErrorAction SilentlyContinue
        Mock New-ScheduledTaskAction {
            $bound = @($PesterBoundParameters.Values | ForEach-Object { "$_" })
            $global:StepTest2488.Actions.Add($bound -join ' ')
            $global:StepTest2488.Execute.Add("$Execute")
            New-StepTest2488Cim 'MSFT_TaskAction'
        }
        Mock New-ScheduledTaskTrigger { New-StepTest2488Cim 'MSFT_TaskTrigger' }
        Mock New-ScheduledTaskSettingsSet { New-StepTest2488Cim 'MSFT_TaskSettings' }
        Mock Get-ScheduledTask {
            $s = $global:StepTest2488
            $n = [string]@($TaskName)[0]
            if ($n -and $s.Tasks.ContainsKey($n)) { return $s.Tasks[$n] }
            if ($n) { return $null }
            $s.Tasks.Values
        }
        Mock Register-ScheduledTask {
            $s = $global:StepTest2488
            $n = [string]@($TaskName)[0]
            if ($s.Tasks.ContainsKey($n) -and -not $Force) {
                $s.Faults.Add("register over existing $n without -Force")
                throw "Cannot create a file when that file already exists: $n"
            }
            $s.Tasks[$n] = [pscustomobject]@{ TaskName = $n }
            $s.Tasks[$n]
        }
        Mock Unregister-ScheduledTask {
            $s = $global:StepTest2488
            $n = [string]@($TaskName)[0]
            if (-not $s.Tasks.ContainsKey($n)) {
                $s.Faults.Add("unregister of absent $n")
                throw "No MSFT_ScheduledTask objects found with property 'TaskName' equal to '$n'."
            }
            $s.Tasks.Remove($n)
        }
    }
    AfterEach {
        Test-Path -LiteralPath $script:ChildMarker | Should -BeFalse -Because 'the step must not start a child shell outside the mocks'
    }

    It 'the installer step exists' {
        Test-Path -LiteralPath (Join-Path $script:AgentsDir $script:StepRel) | Should -BeTrue -Because "not implemented: $script:StepRel"
    }

    It 'unset registers one agents-nightly-jobs task naming the main checkout''s bin/nightly-jobs' {
        Test-Path -LiteralPath $script:MainStep | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $script:Main 'install/win/audit-test-debt-schedule.ps1') | Should -BeFalse -Because 'fixture: the #2488 schedule script is gone'
        $r = Invoke-Step2488 $script:MainStep @{ AGENTS_MAIN_ROOT = $script:Main; AUDIT_TEST_DEBT_SCHEDULE = $null }
        $r.Threw | Should -BeNullOrEmpty
        $r.Code | Should -Be 0 -Because $r.Out
        @($global:StepTest2488.Tasks.Keys) | Should -Be @('agents-nightly-jobs')
        @(Get-Naming2488 $script:Main) | Should -Not -BeNullOrEmpty -Because ($global:StepTest2488.Actions -join ' | ')
    }

    It 'on twice leaves one task (idempotent), then off removes it and off again exits 0' {
        Test-Path -LiteralPath $script:MainStep | Should -BeTrue
        foreach ($i in 1, 2) {
            $r = Invoke-Step2488 $script:MainStep @{ AGENTS_MAIN_ROOT = $script:Main; AUDIT_TEST_DEBT_SCHEDULE = 'on' }
            $r.Threw | Should -BeNullOrEmpty
            $r.Code | Should -Be 0 -Because $r.Out
        }
        @($global:StepTest2488.Tasks.Keys) | Should -HaveCount 1
        @(Get-Naming2488 $script:Main) | Should -Not -BeNullOrEmpty
        $r = Invoke-Step2488 $script:MainStep @{ AGENTS_MAIN_ROOT = $script:Main; AUDIT_TEST_DEBT_SCHEDULE = 'off' }
        $r.Threw | Should -BeNullOrEmpty
        $r.Code | Should -Be 0 -Because $r.Out
        $global:StepTest2488.Tasks.Count | Should -Be 0
        $r = Invoke-Step2488 $script:MainStep @{ AGENTS_MAIN_ROOT = $script:Main; AUDIT_TEST_DEBT_SCHEDULE = 'off' }
        $r.Threw | Should -BeNullOrEmpty
        $r.Code | Should -Be 0 -Because $r.Out
        $global:StepTest2488.Faults | Should -BeNullOrEmpty
        Should -Invoke Unregister-ScheduledTask -Scope It -Times 1 -Exactly
    }

    It 'an invalid value names it, exits 1 and neither registers nor unregisters' {
        Test-Path -LiteralPath $script:MainStep | Should -BeTrue
        $bad = 'maybe-' + [guid]::NewGuid().ToString('N').Substring(0, 6)
        $r = Invoke-Step2488 $script:MainStep @{ AGENTS_MAIN_ROOT = $script:Main; AUDIT_TEST_DEBT_SCHEDULE = 'on' }
        $r.Code | Should -Be 0 -Because $r.Out
        $r = Invoke-Step2488 $script:MainStep @{ AGENTS_MAIN_ROOT = $script:Main; AUDIT_TEST_DEBT_SCHEDULE = $bad }
        $r.Threw | Should -BeNullOrEmpty
        $r.Code | Should -Be 1 -Because $r.Out
        $r.Out | Should -Match ([regex]::Escape($bad))
        @($global:StepTest2488.Tasks.Keys) | Should -HaveCount 1
        Should -Invoke Register-ScheduledTask -Scope It -Times 1 -Exactly
        Should -Invoke Unregister-ScheduledTask -Scope It -Times 0 -Exactly
    }

    It 'run from a linked worktree, the task names the main checkout, not the worktree' {
        Test-Path -LiteralPath $script:MainStep | Should -BeTrue
        $repo = New-StepTree2488 (Join-Path $script:Root 'main-repo')
        New-HarnessGitRepo -Path $repo
        & git -C $repo add -A 2>$null
        & git -C $repo -c user.name=t -c user.email=t@example.invalid commit -qm fixture 2>$null
        $LASTEXITCODE | Should -Be 0
        $wt = Join-Path $script:Root 'linked-wt'
        & git -C $repo worktree add -q --detach $wt HEAD 2>$null
        $LASTEXITCODE | Should -Be 0
        $r = Invoke-Step2488 (Join-Path $wt $script:StepRel) @{ AGENTS_MAIN_ROOT = $null; AUDIT_TEST_DEBT_SCHEDULE = 'on' }
        $r.Threw | Should -BeNullOrEmpty
        $r.Code | Should -Be 0 -Because $r.Out
        @(Get-Naming2488 $repo) | Should -Not -BeNullOrEmpty -Because ($global:StepTest2488.Actions -join ' | ')
        @(Get-Naming2488 $wt) | Should -BeNullOrEmpty
    }

    It 'a config failure fails the step and registers nothing' {
        Test-Path -LiteralPath $script:MainStep | Should -BeTrue
        $broken = New-StepTree2488 (Join-Path $script:Root 'broken-tree') 'hooks/lib/load-env.js'
        $r = Invoke-Step2488 (Join-Path $broken $script:StepRel) @{ AGENTS_MAIN_ROOT = $broken; AUDIT_TEST_DEBT_SCHEDULE = 'on' }
        ($null -ne $r.Threw -or $r.Code -ne 0) | Should -BeTrue -Because 'Invoke-InstallStep must see the failure'
        Should -Invoke Register-ScheduledTask -Scope It -Times 0 -Exactly
    }

    # #3228 reopen D1/D4 through the step: the task runs the resolved node by absolute path, the marker lands under
    # AGENTS_STATE_DIR, and an unresolvable node fails the step before any task is touched.
    It 'on registers a task whose -Execute is NIGHTLY_JOBS_NODE and writes the install marker' {
        $r = Invoke-Step2488 $script:MainStep @{ AGENTS_MAIN_ROOT = $script:Main; AUDIT_TEST_DEBT_SCHEDULE = 'on' }
        $r.Threw | Should -BeNullOrEmpty
        $r.Code | Should -Be 0 -Because $r.Out
        $norm = { param($p) ([IO.Path]::GetFullPath($p)).Replace('\', '/').ToLowerInvariant() }
        $global:StepTest2488.Execute | Should -HaveCount 1
        & $norm $global:StepTest2488.Execute[0] | Should -Be (& $norm $script:RealNode)
        Test-Path -LiteralPath (Join-Path $env:AGENTS_STATE_DIR 'logs' 'nightly-install.json') | Should -BeTrue
    }

    It 'an unresolvable node fails the step, registers nothing and names the ways out' {
        $global:StepTest2488.Tasks['audit-test-debt'] = [pscustomobject]@{ TaskName = 'audit-test-debt' }
        $missing = Join-Path $script:Root 'no-such-node.exe'
        $r = Invoke-Step2488 $script:MainStep @{ AGENTS_MAIN_ROOT = $script:Main; AUDIT_TEST_DEBT_SCHEDULE = 'on'; NIGHTLY_JOBS_NODE = $missing }
        ($null -ne $r.Threw -or $r.Code -ne 0) | Should -BeTrue -Because 'Invoke-InstallStep must see the failure'
        "$($r.Threw) $($r.Out)" | Should -Match 'AUDIT_TEST_DEBT_SCHEDULE=off'
        Should -Invoke Register-ScheduledTask -Scope It -Times 0 -Exactly
        Should -Invoke Unregister-ScheduledTask -Scope It -Times 0 -Exactly
        $global:StepTest2488.Tasks.ContainsKey('audit-test-debt') | Should -BeTrue
    }
}

# Static (text-only): install.ps1 end to end installs real packages, so the entrypoint is read, not run.
Describe 'install.ps1 invokes the audit-test-debt step' -Tag 'target:install.ps1' {
    BeforeAll {
        $script:EntryLines = @(Get-Content -LiteralPath (Join-Path $script:AgentsDir 'install.ps1'))
        $script:StepCallRe = '^\s*Invoke-InstallStep\s+"[^"]+"\s+"\$SCRIPT_CHECKOUT_ROOT\\install\\win\\audit-test-debt\.ps1"'
        function script:Get-LineNo2488([string]$Pattern) {
            for ($i = 0; $i -lt $script:EntryLines.Count; $i++) { if ($script:EntryLines[$i] -cmatch $Pattern) { return $i + 1 } }
            0
        }
    }

    It 'install.ps1 runs install\win\audit-test-debt.ps1 once through Invoke-InstallStep' {
        @($script:EntryLines | Where-Object { $_ -cmatch $script:StepCallRe }) | Should -HaveCount 1
    }

    It 'the step runs after the symlink step' {
        $dot = Get-LineNo2488 '^\s*Invoke-InstallStep\s+"[^"]+"\s+"\$SCRIPT_CHECKOUT_ROOT\\install\\win\\dotfileslink\.ps1"'
        $dot | Should -BeGreaterThan 0 -Because 'the dotfileslink.ps1 anchor must exist'
        Get-LineNo2488 $script:StepCallRe | Should -BeGreaterThan $dot
    }

    # #2007 (CPR-ORTH with install.sh): the non-Windows refusal sits before the try, so it prints no nightly line.
    # $IsWindows is a constant, so this path is read, not run.
    It 'install.ps1 prints the nightly line, but not from the non-Windows refusal before the try' {
        $try = Get-LineNo2488 '^try\s*\{'
        $try | Should -BeGreaterThan 0 -Because 'the top-level try anchor must exist'
        $head = $script:EntryLines[0..($try - 2)]
        @($head | Where-Object { $_ -cmatch '\$IsWindows -eq \$false' }) | Should -HaveCount 1
        @($head | Where-Object { $_ -cmatch 'Nightly jobs schedule' }) | Should -BeNullOrEmpty
        @($script:EntryLines[$try..($script:EntryLines.Count - 1)] | Where-Object { $_ -cmatch 'Nightly jobs schedule: ' }) |
            Should -Not -BeNullOrEmpty -Because 'not implemented: the nightly status line'
    }
}

# #2007: install.ps1 runs in a child pwsh from a fake root; every install\win step is a stub script, git / pwsh / fnm
# are .cmd stubs on a PATH of their own, and $PROFILE points at a temp file, so no real package or profile is touched.
# TL3 gap: real winget / fnm and the real $PROFILE; closest-to-action: run install.ps1 on a Windows host.
Describe 'install.ps1 nightly status line and restart notice' -Tag 'target:install.ps1' {
    BeforeAll {
        $script:Pwsh = (Get-Process -Id $PID).Path
        $script:Src = Get-Content -LiteralPath (Join-Path $script:AgentsDir 'install.ps1') -Raw
        $script:StepFiles = @([regex]::Matches($script:Src, '\$SCRIPT_CHECKOUT_ROOT\\install\\win\\([\w.-]+\.ps1)') |
                ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
        $script:Driver = Join-Path $script:Root 'drive2007.ps1'
        Set-Content -LiteralPath $script:Driver -Value @'
param([string]$Entry, [string]$ProfilePath)
$global:PROFILE = $ProfilePath
$global:LASTEXITCODE = 0
& $Entry
exit $LASTEXITCODE
'@
        # Invoke-Install2007 [-Fail <step file>...] [-NoFnm] [-ExistingProfile] — runs install.ps1 in a fresh fake root.
        function script:Invoke-Install2007([string[]]$Fail = @(), [switch]$NoFnm, [switch]$ExistingProfile) {
            $dir = Join-Path $script:Root ('run2007-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
            $win = Join-Path $dir 'install\win'
            $bin = Join-Path $dir 'stubbin'
            New-Item -ItemType Directory -Path $win, $bin, (Join-Path $dir 'install\lib') -Force | Out-Null
            Copy-Item -LiteralPath (Join-Path $script:AgentsDir 'install.ps1') -Destination $dir
            # The child pwsh puts $PSHOME first on PATH, so the real pwsh, not the stub, runs the wait helper.
            Set-Content -LiteralPath (Join-Path $dir 'install\lib\wait-cc-exit.ps1') -Value 'exit 0'
            foreach ($f in $script:StepFiles) {
                $code = if ($Fail -contains $f) { 1 } else { 0 }
                Set-Content -LiteralPath (Join-Path $win $f) -Value "exit $code"
            }
            $tools = @('git', 'pwsh') + $(if ($NoFnm) { @() } else { @('fnm') })
            foreach ($t in $tools) { Set-Content -LiteralPath (Join-Path $bin "$t.cmd") -Value '@exit /b 0' }
            $prof = Join-Path $dir 'profile\Microsoft.PowerShell_profile.ps1'
            if ($ExistingProfile) {
                New-Item -ItemType Directory -Path (Split-Path $prof) -Force | Out-Null
                Set-Content -LiteralPath $prof -Value "# --- BEGIN agents profile sourcing ---`n. `"x\profile-snippet.ps1`"`n# --- END agents profile sourcing ---"
            }
            $savedPath = $env:PATH
            $env:PATH = $bin + [IO.Path]::PathSeparator + (Join-Path $env:SystemRoot 'System32')
            try {
                $out = & $script:Pwsh -NoProfile -NonInteractive -File $script:Driver -Entry (Join-Path $dir 'install.ps1') -ProfilePath $prof 2>&1 | Out-String
                $code = $LASTEXITCODE
            } finally {
                $env:PATH = $savedPath
            }
            $out = $out -replace "\x1b\[[0-9;]*m", ''
            [pscustomobject]@{ Code = $code; Out = $out; Lines = @($out -split "\r?\n") }
        }
        function script:Get-OutLineNo2007([object]$Run, [string]$Pattern) {
            for ($i = 0; $i -lt $Run.Lines.Count; $i++) { if ($Run.Lines[$i] -cmatch $Pattern) { return $i + 1 } }
            0
        }
    }

    It 'the fake root stubs every install\win step install.ps1 names' {
        $script:StepFiles | Should -Contain 'audit-test-debt.ps1'
        $script:StepFiles | Should -Contain 'pwsh.ps1'
    }

    It 'all steps succeed: one "Nightly jobs schedule: ran" line, then Done' -Skip:(-not $IsWindows) {
        $r = Invoke-Install2007 -ExistingProfile
        $r.Code | Should -Be 0 -Because $r.Out
        @($r.Lines | Where-Object { $_ -cmatch '^Nightly jobs schedule: ' }) | Should -Be @('Nightly jobs schedule: ran') -Because $r.Out
        $r.Out | Should -Not -Match '=== Failed \('
        $done = Get-OutLineNo2007 $r '^=== Done ===$'
        $done | Should -BeGreaterThan 0
        Get-OutLineNo2007 $r '^Nightly jobs schedule: ' | Should -BeLessThan $done
    }

    It 'one non-audit step fails: the nightly line reads ran and comes before the Failed heading' -Skip:(-not $IsWindows) {
        $r = Invoke-Install2007 -Fail 'pwsh.ps1' -ExistingProfile
        $r.Code | Should -Be 1 -Because $r.Out
        $failed = Get-OutLineNo2007 $r '^=== Failed \(1 step\(s\)\) ===$'
        $failed | Should -BeGreaterThan 0 -Because $r.Out
        $r.Lines | Should -Contain '  - Installing pwsh (PowerShell) and Pester'
        $nightly = Get-OutLineNo2007 $r '^Nightly jobs schedule: ran$'
        $nightly | Should -BeGreaterThan 0 -Because $r.Out
        $nightly | Should -BeLessThan $failed
        $r.Out | Should -Not -Match '=== Done ==='
    }

    It 'the audit-test-debt step fails: the nightly line reads failed and the list names the step' -Skip:(-not $IsWindows) {
        $r = Invoke-Install2007 -Fail 'audit-test-debt.ps1' -ExistingProfile
        $r.Code | Should -Be 1 -Because $r.Out
        $r.Lines | Should -Contain 'Nightly jobs schedule: failed (see the list below)'
        $r.Lines | Should -Contain '  - Nightly jobs schedule (test debt audit, QCD-KPI)'
    }

    It 'fnm missing stops install.ps1 early, and the nightly line still says not run' -Skip:(-not $IsWindows) {
        $r = Invoke-Install2007 -NoFnm -ExistingProfile
        $r.Code | Should -Be 1 -Because $r.Out
        $r.Out | Should -Match 'Restart your terminal and re-run install\.ps1\.'
        $r.Lines | Should -Contain 'Nightly jobs schedule: not run (install.ps1 stopped before this step)'
        $r.Out | Should -Not -Match '=== Done ==='
    }

    It 'a new profile sourcing plus one failed step still prints the restart notice' -Skip:(-not $IsWindows) {
        $r = Invoke-Install2007 -Fail 'jq.ps1'
        $r.Code | Should -Be 1 -Because $r.Out
        $r.Out | Should -Match 'Added profile sourcing to '
        $r.Out | Should -Match '=== Failed \(1 step\(s\)\) ==='
        $r.Lines | Should -Contain 'Restart PowerShell to apply profile changes.'
    }

    It 'a new profile sourcing on the Done path prints the restart notice once' -Skip:(-not $IsWindows) {
        $r = Invoke-Install2007
        $r.Code | Should -Be 0 -Because $r.Out
        @($r.Lines | Where-Object { $_ -eq 'Restart PowerShell to apply profile changes.' }) | Should -HaveCount 1
    }
}
