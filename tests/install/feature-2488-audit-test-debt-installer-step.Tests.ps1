# Tests: install/win/cron-jobs.ps1, install.ps1
# Tags: TL2, scope:issue-specific, pwsh-required, installer, scheduler, test-debt, test-lang-exception:text-only, cron-jobs, node-resolution
# #2488, #3383: the install.ps1 step for the cron jobs schedule; mirror of feature-2488-audit-test-debt-installer-step.sh.
# The step runs `node <main checkout>/bin/cron-jobs reconcile --from installer` (main checkout: $env:AGENTS_MAIN_ROOT,
# else the parent of git's common dir). Exit 3 (nothing changed for now) is a success that shows its reason; every
# other non-zero exit, and no node, fails the step. bin/cron-jobs is a stand-in that records its call.
# TL3 gap: the real reconcile and Task Scheduler, and install.ps1 running this step end to end.
# Closest-to-action: run install.ps1 on a Windows host and check `Get-ScheduledTask agents-cron-jobs`.

BeforeAll {
    . (Join-Path $PSScriptRoot '..' 'lib' 'harness.ps1')
    Enter-HarnessIsolation
    . (Join-Path $PSScriptRoot 'feature-3383-cron-jobs-schedule' 'fake-scheduler.ps1')
    . (Join-Path $PSScriptRoot 'feature-3383-cron-jobs-schedule' 'sandbox.ps1')
    Reset-CronFake
    Install-CronFakeCommand
    $script:AgentsDir = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
    $script:StepRel = 'install/win/cron-jobs.ps1'
    $script:GitDir = Split-Path -Parent (Get-Command git -CommandType Application | Select-Object -First 1).Source
    Enter-CronSandbox (Join-Path ([System.IO.Path]::GetTempPath()) ('step2488-' + [guid]::NewGuid().ToString('N')))
    $script:Root = $global:CronSandbox.Root
    $script:Sep = [System.IO.Path]::PathSeparator
    # Stubs for pwsh / powershell come first; git and, unless a case drops it, the real node follow.
    $script:NoNodePath = @((Join-Path $script:Root 'shell-stub'), $script:GitDir, (Join-Path $env:SystemRoot 'System32')) -join $script:Sep
    $script:NodePath = $script:NoNodePath + $script:Sep + (Split-Path -Parent $global:CronSandbox.Node)
    New-Item -ItemType Directory -Path (Join-Path $script:Root 'shell-stub') -Force | Out-Null
    foreach ($n in 'pwsh', 'powershell') { Copy-Item -LiteralPath (Join-Path $script:Root "stub/$n.cmd") -Destination (Join-Path $script:Root 'shell-stub') }
    $script:CallFile = Join-Path $script:Root 'reconcile-calls.txt'

    # New-StepTree2488 <dir> - a checkout with a guarded copy of the step and the stand-in bin/cron-jobs.
    function script:New-StepTree2488([string]$Dir) {
        Copy-CronGuarded (Join-Path $script:AgentsDir $script:StepRel) (Join-Path $Dir $script:StepRel)
        Copy-Item -LiteralPath (Join-Path $script:AgentsDir 'install/win/lib') -Destination (Join-Path $Dir 'install/win') -Recurse
        New-Item -ItemType Directory -Path (Join-Path $Dir 'bin') -Force | Out-Null
        Set-Content -LiteralPath (Join-Path $Dir 'bin/cron-jobs') -Value @'
require("fs").appendFileSync(process.env.FAKE_CALLS, JSON.stringify({ file: __filename, args: process.argv.slice(2) }) + "\n");
console.log("stand-in reason: " + process.env.FAKE_EXIT);
process.exit(Number(process.env.FAKE_EXIT));
'@
        $Dir
    }

    # Invoke-Step2488 <step> [-Exit <code>] - runs the step the way Invoke-InstallStep does; Calls is what bin/cron-jobs got.
    function script:Invoke-Step2488([string]$Step, [int]$Exit = 0) {
        Remove-Item -LiteralPath $script:CallFile -ErrorAction SilentlyContinue
        $env:FAKE_CALLS = $script:CallFile
        $env:FAKE_EXIT = "$Exit"
        Push-Location -LiteralPath $script:Root
        try { $r = Invoke-CronScript $Step } finally { Pop-Location; Remove-Item Env:FAKE_CALLS, Env:FAKE_EXIT }
        $calls = @(if (Test-Path -LiteralPath $script:CallFile) { Get-Content -LiteralPath $script:CallFile | ForEach-Object { $_ | ConvertFrom-Json } })
        $r | Add-Member -NotePropertyName Calls -NotePropertyValue $calls -PassThru
    }
    # Assert-Reconcile2488 <run> <checkout> - one call, to <checkout>'s bin/cron-jobs, as the installer.
    function script:Assert-Reconcile2488($Run, [string]$Dir) {
        $Run.Calls | Should -HaveCount 1 -Because $Run.Text
        $Run.Calls[0].args | Should -Be @('reconcile', '--from', 'installer')
        [IO.Path]::GetFullPath($Run.Calls[0].file) | Should -Be ([IO.Path]::GetFullPath((Join-Path $Dir 'bin' 'cron-jobs')))
    }

    $script:TreeError = ''
    $script:Main = Join-Path $script:Root 'main checkout'
    $script:MainStep = Join-Path $script:Main $script:StepRel
    try { New-StepTree2488 $script:Main | Out-Null } catch { $script:TreeError = "$_" }
}
AfterAll {
    if (Get-Command Exit-CronSandbox -ErrorAction Ignore) { Exit-CronSandbox }
    if (Get-Command Uninstall-CronFake -ErrorAction Ignore) { Uninstall-CronFake }
    Exit-HarnessIsolation
}

Describe 'cron jobs installer step' -Tag 'target:install/win/cron-jobs.ps1' {
    BeforeEach {
        if ($script:TreeError) { throw $script:TreeError }
        Reset-CronFake
        Enable-CronFakeMock
        Reset-CronSandbox
        $env:PATH = $script:NodePath
        $env:AGENTS_MAIN_ROOT = $script:Main
    }
    AfterEach {
        $env:AGENTS_MAIN_ROOT = $null
        if (-not $script:TreeError) {
            $global:CronFake.Calls | Should -BeNullOrEmpty -Because 'the step leaves the scheduler to reconcile'
            Test-Path -LiteralPath $global:CronSandbox.ToolLog | Should -BeFalse -Because 'the step must not start a child shell outside the mocks'
        }
    }

    It 'the installer step exists, and the old one is gone' {
        Test-Path -LiteralPath (Join-Path $script:AgentsDir $script:StepRel) | Should -BeTrue -Because "not implemented: $script:StepRel"
        Test-Path -LiteralPath (Join-Path $script:AgentsDir 'install/win/audit-test-debt.ps1') | Should -BeFalse
    }

    It 'runs reconcile --from installer of the main checkout once, and succeeds with it; twice is fine' {
        foreach ($i in 1, 2) {
            $r = Invoke-Step2488 $script:MainStep
            $r.Code | Should -Be 0 -Because $r.Text
            Assert-Reconcile2488 $r $script:Main
        }
    }

    It 'reconcile exit <code> gives step exit <want>, and its reason is shown' -ForEach @(
        @{ code = 1; want = 'non-zero'; ok = $false }
        @{ code = 2; want = 'non-zero'; ok = $false }
        @{ code = 3; want = 'zero'; ok = $true }
        @{ code = 70; want = 'non-zero'; ok = $false }
    ) {
        $r = Invoke-Step2488 $script:MainStep -Exit $code
        ($r.Code -eq 0) | Should -Be $ok -Because $r.Text
        $r.Text | Should -Match "stand-in reason: $code"
        Assert-Reconcile2488 $r $script:Main
    }

    It 'run from a linked worktree, it is the main checkout that reconciles' {
        $repo = New-StepTree2488 (Join-Path $script:Root 'main-repo')
        New-HarnessGitRepo -Path $repo
        & git -C $repo add -A 2>$null
        & git -C $repo -c user.name=t -c user.email=t@example.invalid commit -qm fixture 2>$null
        $LASTEXITCODE | Should -Be 0
        $wt = Join-Path $script:Root 'linked-wt'
        & git -C $repo worktree add -q --detach $wt HEAD 2>$null
        $LASTEXITCODE | Should -Be 0
        $env:AGENTS_MAIN_ROOT = $null
        $r = Invoke-Step2488 (Join-Path $wt $script:StepRel)
        $r.Code | Should -Be 0 -Because $r.Text
        Assert-Reconcile2488 $r $repo
    }

    It 'no node: the step fails, says so, and runs nothing' {
        $env:PATH = $script:NoNodePath
        $r = Invoke-Step2488 $script:MainStep
        $r.Code | Should -Not -Be 0 -Because 'Invoke-InstallStep must see the failure'
        $r.Text | Should -Match '(?i)\bnode\b'
        $r.Calls | Should -BeNullOrEmpty
    }

    It 'no main checkout to name: the step fails and runs nothing' {
        $env:AGENTS_MAIN_ROOT = $null
        $r = Invoke-Step2488 $script:MainStep
        $r.Code | Should -Not -Be 0 -Because 'Invoke-InstallStep must see the failure'
        $r.Calls | Should -BeNullOrEmpty
    }
}

# Static (text-only): install.ps1 end to end installs real packages, so the entrypoint is read, not run.
Describe 'install.ps1 invokes the cron jobs step' -Tag 'target:install.ps1' {
    BeforeAll {
        $script:EntryLines = @(Get-Content -LiteralPath (Join-Path $script:AgentsDir 'install.ps1'))
        $script:StepCallRe = '^\s*Invoke-InstallStep\s+"[^"]+"\s+"\$SCRIPT_CHECKOUT_ROOT\\install\\win\\cron-jobs\.ps1"'
        function script:Get-LineNo2488([string]$Pattern) {
            for ($i = 0; $i -lt $script:EntryLines.Count; $i++) { if ($script:EntryLines[$i] -cmatch $Pattern) { return $i + 1 } }
            0
        }
    }

    It 'install.ps1 runs install\win\cron-jobs.ps1 once through Invoke-InstallStep' {
        @($script:EntryLines | Where-Object { $_ -cmatch $script:StepCallRe }) | Should -HaveCount 1
    }

    It 'the step runs after the symlink step' {
        $dot = Get-LineNo2488 '^\s*Invoke-InstallStep\s+"[^"]+"\s+"\$SCRIPT_CHECKOUT_ROOT\\install\\win\\dotfileslink\.ps1"'
        $dot | Should -BeGreaterThan 0 -Because 'the dotfileslink.ps1 anchor must exist'
        Get-LineNo2488 $script:StepCallRe | Should -BeGreaterThan $dot
    }

    # #2007 (CPR-ORTH with install.sh): the non-Windows refusal sits before the try, so it prints no schedule line.
    # $IsWindows is a constant, so this path is read, not run.
    It 'install.ps1 prints the schedule line, but not from the non-Windows refusal before the try' {
        $try = Get-LineNo2488 '^try\s*\{'
        $try | Should -BeGreaterThan 0 -Because 'the top-level try anchor must exist'
        $head = $script:EntryLines[0..($try - 2)]
        @($head | Where-Object { $_ -cmatch '\$IsWindows -eq \$false' }) | Should -HaveCount 1
        @($head | Where-Object { $_ -cmatch 'Cron jobs schedule' }) | Should -BeNullOrEmpty
        @($script:EntryLines[$try..($script:EntryLines.Count - 1)] | Where-Object { $_ -cmatch 'Cron jobs schedule: ' }) |
            Should -Not -BeNullOrEmpty -Because 'not implemented: the schedule status line'
    }
}

# #2007: install.ps1 runs in a child pwsh from a fake root; every install\win step is a stub script, git / pwsh / fnm
# are .cmd stubs on a PATH of their own, and $PROFILE points at a temp file, so no real package or profile is touched.
# TL3 gap: real winget / fnm and the real $PROFILE; closest-to-action: run install.ps1 on a Windows host.
Describe 'install.ps1 schedule status line and restart notice' -Tag 'target:install.ps1' {
    BeforeAll {
        . (Join-Path $PSScriptRoot '..' 'lib' 'pester-process-helpers.ps1')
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
            $r = Invoke-PwshChild -File $script:Driver -ArgumentList '-Entry', (Join-Path $dir 'install.ps1'), '-ProfilePath', $prof -TimeoutSec 60 -Environment @{
                PATH = $bin + $script:Sep + (Join-Path $env:SystemRoot 'System32')
            }
            $out = $r.Output -replace "\x1b\[[0-9;]*m", ''
            [pscustomobject]@{ Code = $r.ExitCode; Out = $out; Lines = @($out -split "\r?\n") }
        }
        function script:Get-OutLineNo2007([object]$Run, [string]$Pattern) {
            for ($i = 0; $i -lt $Run.Lines.Count; $i++) { if ($Run.Lines[$i] -cmatch $Pattern) { return $i + 1 } }
            0
        }
    }

    It 'the fake root stubs every install\win step install.ps1 names' {
        $script:StepFiles | Should -Contain 'cron-jobs.ps1'
        $script:StepFiles | Should -Contain 'pwsh.ps1'
    }

    It 'all steps succeed: one "Cron jobs schedule: ran" line, then Done' -Skip:(-not $IsWindows) {
        $r = Invoke-Install2007 -ExistingProfile
        $r.Code | Should -Be 0 -Because $r.Out
        @($r.Lines | Where-Object { $_ -cmatch '^Cron jobs schedule: ' }) | Should -Be @('Cron jobs schedule: ran') -Because $r.Out
        $r.Out | Should -Not -Match '=== Failed \('
        $done = Get-OutLineNo2007 $r '^=== Done ===$'
        $done | Should -BeGreaterThan 0
        Get-OutLineNo2007 $r '^Cron jobs schedule: ' | Should -BeLessThan $done
    }

    It 'another step fails: the schedule line reads ran and comes before the Failed heading' -Skip:(-not $IsWindows) {
        $r = Invoke-Install2007 -Fail 'pwsh.ps1' -ExistingProfile
        $r.Code | Should -Be 1 -Because $r.Out
        $failed = Get-OutLineNo2007 $r '^=== Failed \(1 step\(s\)\) ===$'
        $failed | Should -BeGreaterThan 0 -Because $r.Out
        $r.Lines | Should -Contain '  - Installing pwsh (PowerShell) and Pester'
        $schedule = Get-OutLineNo2007 $r '^Cron jobs schedule: ran$'
        $schedule | Should -BeGreaterThan 0 -Because $r.Out
        $schedule | Should -BeLessThan $failed
        $r.Out | Should -Not -Match '=== Done ==='
    }

    It 'the cron jobs step fails: the schedule line reads failed and the list names the step' -Skip:(-not $IsWindows) {
        $r = Invoke-Install2007 -Fail 'cron-jobs.ps1' -ExistingProfile
        $r.Code | Should -Be 1 -Because $r.Out
        $r.Lines | Should -Contain 'Cron jobs schedule: failed (see the list below)'
        @($r.Lines | Where-Object { $_ -cmatch '^  - Cron jobs schedule' }) | Should -HaveCount 1 -Because $r.Out
    }

    It 'fnm missing stops install.ps1 early, and the schedule line still says not run' -Skip:(-not $IsWindows) {
        $r = Invoke-Install2007 -NoFnm -ExistingProfile
        $r.Code | Should -Be 1 -Because $r.Out
        $r.Out | Should -Match 'Restart your terminal and re-run install\.ps1\.'
        $r.Lines | Should -Contain 'Cron jobs schedule: not run (install.ps1 stopped before this step)'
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
