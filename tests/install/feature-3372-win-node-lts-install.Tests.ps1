# Tests: install.ps1, install/win/node.ps1
# Tags: TL2, installer, fnm, node, clean-install, scope:issue-specific, pwsh-required
# #3372: a Windows machine with fnm but no Node gets Node LTS before the first install step.
# TL3 gap (what this test does NOT catch):
# - real fnm / winget, a real fnm multishell directory, and the network; fnm and npm are .ps1 stand-ins.
# - off Windows, install.ps1 runs as a copy whose non-Windows refusal is switched off, so Windows path and
#   .cmd resolution are seen only when this file runs on Windows.
# Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.

BeforeAll {
    . (Join-Path $PSScriptRoot '..' 'lib' 'harness.ps1')
    . (Join-Path $PSScriptRoot '..' 'lib' 'pester-process-helpers.ps1')
    Enter-HarnessIsolation
    $script:AgentsDir = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
    $script:NodeStep = Join-Path $script:AgentsDir 'install' 'win' 'node.ps1'
    $script:InstallCalls = @('fnm install --lts', 'fnm default lts-latest', 'fnm use lts-latest')
    $script:Manual = 'fnm install --lts'

    # State lives on disk: <dir>/calls.txt, versions/<name>, default; <dir>/fnm_multishells/new is the shell
    # directory `fnm env` puts on PATH. `fnm use` fills the one FNM_MULTISHELL_PATH names with npm and, like the
    # real one, fails without it. <dir>/fail-<command> makes one command exit 1; fail-npm makes `use` leave no npm.
    $script:FnmStub = @'
$dir = $env:FAKE_FNM_DIR
$command = "$($args[0])"
if ($command -eq 'list') { Get-ChildItem -Path (Join-Path $dir 'versions') -Name -ErrorAction SilentlyContinue; exit 0 }
if ($command -ne 'env') { Add-Content -LiteralPath (Join-Path $dir 'calls.txt') -Value "fnm $($args -join ' ')" }
if (Test-Path -LiteralPath (Join-Path $dir "fail-$command")) { exit 1 }
$ms = Join-Path $dir 'fnm_multishells' 'new'
switch ($command) {
    'env' {
        "`$env:PATH = '$ms' + [IO.Path]::PathSeparator + `$env:PATH"
        "`$env:FNM_MULTISHELL_PATH = '$ms'"
    }
    'install' { New-Item -ItemType Directory -Path (Join-Path $dir 'versions' 'lts') -Force | Out-Null }
    'uninstall' { Remove-Item -LiteralPath (Join-Path $dir 'versions' "$($args[1])") -Recurse }
    'default' {
        if (-not (Test-Path -LiteralPath (Join-Path $dir 'versions' 'lts'))) { exit 1 }
        Set-Content -LiteralPath (Join-Path $dir 'default') -Value "$($args[1])"
    }
    'use' {
        if (-not $env:FNM_MULTISHELL_PATH -or -not (Test-Path -LiteralPath (Join-Path $dir 'versions' 'lts'))) { exit 1 }
        if (-not (Test-Path -LiteralPath (Join-Path $dir 'fail-npm'))) { Set-Content -LiteralPath (Join-Path $env:FNM_MULTISHELL_PATH 'npm.ps1') -Value "'fake-npm'" }
    }
    default { exit 9 }
}
exit 0
'@
    # Runs one script in-process, as install.ps1 and its caller do, then records what npm resolves to.
    $script:DriverText = @'
param([string]$Entry, [string]$Dir)
$global:PROFILE = Join-Path $Dir 'profile' 'profile.ps1'
$global:LASTEXITCODE = 0
& $Entry
$code = $LASTEXITCODE
if (Get-Command npm -ErrorAction SilentlyContinue) { Set-Content -LiteralPath (Join-Path $Dir 'npm-after.txt') -Value "$(npm)" }
exit $code
'@

    # New-NodeFixture [-NpmInstalled] [-Fail <fnm command>] [-OldVersion <name>] [-OlderShell] — a temp dir with
    # the stand-ins; -NpmInstalled makes v20.1.0 the default; an old version is installed in fnm but is not the
    # default, so no npm resolves; -OlderShell adds the npm directory an earlier `fnm use` left, and a default
    # naming a missing version.
    function New-NodeFixture([switch]$NpmInstalled, [string]$Fail, [string]$OldVersion, [switch]$OlderShell) {
        $dir = Join-Path $TestDrive ([guid]::NewGuid().ToString('N').Substring(0, 8))
        New-Item -ItemType Directory -Path (Join-Path $dir 'fnm_multishells' 'new'), (Join-Path $dir 'bin'), (Join-Path $dir 'home') -Force | Out-Null
        Set-Content -LiteralPath (Join-Path $dir 'bin' 'fnm.ps1') -Value $script:FnmStub
        Set-Content -LiteralPath (Join-Path $dir 'driver.ps1') -Value $script:DriverText
        if ($NpmInstalled) {
            Set-Content -LiteralPath (Join-Path $dir 'fnm_multishells' 'new' 'npm.ps1') -Value "'fake-npm'"
            New-Item -ItemType Directory -Path (Join-Path $dir 'versions' 'v20.1.0') -Force | Out-Null
            Set-Content -LiteralPath (Join-Path $dir 'default') -Value 'v20.1.0'
        }
        if ($OlderShell) {
            New-Item -ItemType Directory -Path (Join-Path $dir 'fnm_multishells' 'older') -Force | Out-Null
            Set-Content -LiteralPath (Join-Path $dir 'fnm_multishells' 'older' 'npm.ps1') -Value "'older-npm'"
            Set-Content -LiteralPath (Join-Path $dir 'default') -Value 'v16.0.0'
        }
        if ($Fail) { New-Item -ItemType File -Path (Join-Path $dir "fail-$Fail") | Out-Null }
        if ($OldVersion) { New-Item -ItemType Directory -Path (Join-Path $dir 'versions' $OldVersion) -Force | Out-Null }
        $dir
    }

    # PATH holds the stand-ins only (pwsh adds its own directory), so no host fnm, node or npm resolves.
    function Invoke-Fixture([string]$Dir, [string]$Entry) {
        $path = Join-Path $Dir 'bin'
        if ($IsWindows) { $path += [IO.Path]::PathSeparator + (Join-Path $env:SystemRoot 'System32') }
        $older = Join-Path $Dir 'fnm_multishells' 'older'
        if (Test-Path -LiteralPath $older) { $path = $older + [IO.Path]::PathSeparator + $path } else { $older = $null }
        $homeDir = Join-Path $Dir 'home'
        $r = Invoke-PwshChild -File (Join-Path $Dir 'driver.ps1') -ArgumentList $Entry, $Dir -Environment @{
            PATH = $path; HOME = $homeDir; USERPROFILE = $homeDir; FAKE_FNM_DIR = $Dir
            FNM_MULTISHELL_PATH = $older; FNM_DIR = $null; WAIT_CC_RESULT = $null
        }
        $read = { param($Name) $f = Join-Path $Dir $Name; if (Test-Path -LiteralPath $f) { Get-Content -LiteralPath $f } }
        [pscustomobject]@{
            ExitCode = $r.ExitCode
            Output   = $r.Output -replace "\x1b\[[0-9;]*m", ''
            Calls    = @(& $read 'calls.txt')
            Default  = "$(& $read 'default')"
            NpmAfter = "$(& $read 'npm-after.txt')"
            Versions = @(Get-ChildItem -Path (Join-Path $Dir 'versions') -Name -ErrorAction SilentlyContinue | Sort-Object)
        }
    }

    function Invoke-NodeStep([switch]$NpmInstalled, [string]$Fail, [string]$OldVersion, [switch]$OlderShell) {
        $script:NodeStep | Should -Exist -Because 'install/win/node.ps1 is the step under test'
        Invoke-Fixture (New-NodeFixture -NpmInstalled:$NpmInstalled -Fail $Fail -OldVersion $OldVersion -OlderShell:$OlderShell) $script:NodeStep
    }

    # Invoke-Installer — install.ps1 in a fake checkout: every install\win step it names is a stub that logs
    # "step <file> npm=<resolved>" to calls.txt; node.ps1 is the real one unless -StubNode. -NpmOnPath puts npm
    # on PATH without fnm; -Winget adds a winget that only logs its arguments to calls.txt.
    function Invoke-Installer([switch]$NpmInstalled, [string]$Fail, [string]$OldVersion, [switch]$NoFnm, [switch]$StubNode, [switch]$NpmOnPath, [switch]$Winget) {
        $dir = New-NodeFixture -NpmInstalled:$NpmInstalled -Fail $Fail -OldVersion $OldVersion
        $root = Join-Path $dir 'agents'
        $win = Join-Path $root 'install' 'win'
        New-Item -ItemType Directory -Path $win, (Join-Path $root 'install' 'lib') -Force | Out-Null
        $text = Get-Content -LiteralPath (Join-Path $script:AgentsDir 'install.ps1') -Raw
        $steps = @([regex]::Matches($text, 'install\\win\\([\w-]+)\.ps1') | ForEach-Object { $_.Groups[1].Value }) + 'node' | Sort-Object -Unique
        foreach ($step in $steps) {
            Set-Content -LiteralPath (Join-Path $win "$step.ps1") -Value @(
                '$found = [bool](Get-Command npm -ErrorAction SilentlyContinue)'
                "Add-Content -LiteralPath (Join-Path `$env:FAKE_FNM_DIR 'calls.txt') -Value `"step $step npm=`$found`""
                'exit 0'
            )
        }
        if (-not $StubNode -and (Test-Path -LiteralPath $script:NodeStep)) { Copy-Item -LiteralPath $script:NodeStep -Destination $win -Force }
        Set-Content -LiteralPath (Join-Path $root 'install' 'lib' 'wait-cc-exit.ps1') -Value 'exit 0'
        Set-Content -LiteralPath (Join-Path $dir 'bin' 'git.ps1') -Value 'exit 0'
        if ($NoFnm) { Remove-Item -LiteralPath (Join-Path $dir 'bin' 'fnm.ps1') }
        if ($NpmOnPath) { Set-Content -LiteralPath (Join-Path $dir 'bin' 'npm.ps1') -Value "'fake-npm'" }
        if ($Winget) {
            Set-Content -LiteralPath (Join-Path $dir 'bin' 'winget.ps1') -Value @(
                'Add-Content -LiteralPath (Join-Path $env:FAKE_FNM_DIR ''calls.txt'') -Value "winget $($args -join '' '')"'
                'exit 0'
            )
        }
        if (-not $IsWindows) {
            # $IsWindows is a constant, so the refusal is switched off in the copy.
            $guard = '$IsWindows -eq $false'
            ([regex]::Matches($text, [regex]::Escape($guard))).Count | Should -Be 1 -Because 'the refusal is the only platform check in install.ps1'
            $text = $text.Replace($guard, '$false')
        }
        Set-Content -LiteralPath (Join-Path $root 'install.ps1') -Value $text
        Invoke-Fixture $dir (Join-Path $root 'install.ps1')
    }
}

AfterAll { Exit-HarnessIsolation }

Describe 'node.ps1 installs Node LTS through fnm' -Tag 'target:install/win/node.ps1' {
    It 'npm that only the fnm environment exposes: nothing is installed' {
        $r = Invoke-NodeStep -NpmInstalled
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $r.Calls | Should -BeNullOrEmpty
        $r.Default | Should -BeExactly 'v20.1.0'
        $r.Versions | Should -Be @('v20.1.0')
    }

    # Loading `fnm env` first and then dropping older multishell entries from PATH would lose this npm.
    It 'npm only in an older fnm_multishells directory, no valid default: nothing changes and npm still works' {
        $r = Invoke-NodeStep -OlderShell -OldVersion 'v18.0.0'
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $r.Calls | Should -BeNullOrEmpty
        $r.Default | Should -BeExactly 'v16.0.0'
        $r.Versions | Should -Be @('v18.0.0')
        $r.NpmAfter | Should -BeExactly 'older-npm'
    }

    It 'no npm: install, default and use run in this order, and npm then works in the same process' {
        $r = Invoke-NodeStep
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $r.Calls | Should -Be $script:InstallCalls
        $r.Default | Should -BeExactly 'lts-latest'
        $r.NpmAfter | Should -BeExactly 'fake-npm'
    }

    It 'an old Node without a default: LTS becomes the default and the old version stays' {
        $r = Invoke-NodeStep -OldVersion 'v18.0.0'
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $r.Default | Should -BeExactly 'lts-latest'
        $r.Versions | Should -Be @('lts', 'v18.0.0')
        $r.Calls | Should -Be $script:InstallCalls -Because 'no other fnm command, uninstall included, may run'
        $r.NpmAfter | Should -BeExactly 'fake-npm'
    }

    It 'fnm <Command> fails: non-zero exit with the manual command' -ForEach @(
        @{ Command = 'install'; Reached = 1 }
        @{ Command = 'default'; Reached = 2 }
        @{ Command = 'use'; Reached = 3 }
    ) {
        $r = Invoke-NodeStep -Fail $Command -OldVersion 'v18.0.0'
        $r.ExitCode | Should -Not -Be 0 -Because $r.Output
        $r.Calls | Should -Be $script:InstallCalls[0..($Reached - 1)]
        $r.Versions | Should -Contain 'v18.0.0'
        $r.Output | Should -Match ([regex]::Escape($script:Manual))
    }

    It 'every fnm command succeeds but no npm appears: non-zero exit with the manual command' {
        $r = Invoke-NodeStep -Fail 'npm'
        $r.ExitCode | Should -Not -Be 0 -Because $r.Output
        $r.Calls | Should -Be $script:InstallCalls
        $r.Output | Should -Match ([regex]::Escape($script:Manual))
    }

    # Without the fnm environment the installed npm never reaches PATH, so exit 0 would mislead the caller.
    It 'fnm env fails: non-zero exit with the manual command' {
        $r = Invoke-NodeStep -Fail 'env'
        $r.ExitCode | Should -Not -Be 0 -Because $r.Output
        $r.Output | Should -Match ([regex]::Escape($script:Manual))
    }
}

Describe 'install.ps1 installs Node before its first step' -Tag 'target:install.ps1' {
    It 'no npm: Node is installed before dotfileslink.ps1, which already sees npm' {
        $r = Invoke-Installer
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $r.Calls[0..3] | Should -Be ($script:InstallCalls + 'step dotfileslink npm=True') -Because $r.Output
        $r.Output | Should -Match '=== Done ==='
    }

    It 'an old Node without a default: LTS becomes the default before the first step and the old version stays' {
        $r = Invoke-Installer -OldVersion 'v18.0.0'
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $r.Calls[0..3] | Should -Be ($script:InstallCalls + 'step dotfileslink npm=True') -Because $r.Output
        $r.Calls | Where-Object { $_ -like 'fnm *' } | Should -Be $script:InstallCalls -Because 'no other fnm command, uninstall included, may run'
        $r.Default | Should -BeExactly 'lts-latest'
        $r.Versions | Should -Be @('lts', 'v18.0.0')
    }

    It 'the Node step fails: install.ps1 stops non-zero before any step' {
        $r = Invoke-Installer -Fail 'install'
        $r.ExitCode | Should -Not -Be 0 -Because $r.Output
        $r.Calls | Should -Be @('fnm install --lts') -Because $r.Output
        $r.Output | Should -Match ([regex]::Escape($script:Manual))
        $r.Output | Should -Match 'Nightly jobs schedule: not run'
    }

    It 'npm already installed: no install, and the steps run' {
        $r = Invoke-Installer -NpmInstalled
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $r.Calls | Where-Object { $_ -like 'fnm *' } | Should -BeNullOrEmpty
        $r.Default | Should -BeExactly 'v20.1.0'
        $r.Versions | Should -Be @('v20.1.0')
        $r.Calls | Should -Contain 'step dotfileslink npm=True'
    }

    It 'npm already on PATH and fnm env fails: no install, and the steps run' {
        $r = Invoke-Installer -NpmOnPath -Fail 'env'
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $r.Calls | Where-Object { $_ -like 'fnm *' } | Should -BeNullOrEmpty
        $r.Calls | Should -Contain 'step dotfileslink npm=True'
        $r.Output | Should -Match '=== Done ==='
    }

    It 'fnm missing with winget: winget installs Schniz.fnm, then install.ps1 stops before the Node step' {
        $r = Invoke-Installer -NoFnm -StubNode -Winget
        $r.ExitCode | Should -Not -Be 0 -Because $r.Output
        $r.Calls | Should -HaveCount 1 -Because $r.Output
        $r.Calls[0] | Should -Match '^winget install (.* )?Schniz\.fnm( |$)'
        $r.Output | Should -Match 'Restart your terminal and re-run install\.ps1\.'
    }

    It 'fnm missing: install.ps1 stops before the Node step' {
        $r = Invoke-Installer -NoFnm -StubNode
        $r.ExitCode | Should -Not -Be 0 -Because $r.Output
        $r.Calls | Should -BeNullOrEmpty
        $r.Output | Should -Match 'Restart your terminal and re-run install\.ps1\.'
    }
}
