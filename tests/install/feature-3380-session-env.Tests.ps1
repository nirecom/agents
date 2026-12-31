# Tests: install/win/session-env.ps1, install/win/lib/stable-node.ps1, install/win/dotfileslink.ps1
# Tags: TL2, scope:issue-specific, pwsh-required, installer, session-env, launcher, execution-policy, node-resolution
# lang-check: ignore -- the Japanese argument is launcher input that must be passed through unchanged.
# #3380: the Windows mirror of feature-3380-session-env.sh. The nightly task's own use of the shared node resolver
# stays covered by feature-3228-nightly-jobs-schedule.Tests.ps1.
# TL3 gap: the real HKCU:\Environment write (REG_EXPAND_SZ, the change broadcast), as every run writes a JSON store;
# a command typed at a real terminal, so the winpty hop and an inherited terminal stdin never run; a real blocking
# execution policy, as it is a user setting and an override variable stands in for it.
# Closest-to-action mitigation: run install.ps1, open a new terminal of each kind, and start wf-spawn and pm-spawn.

if ($env:OS -ne 'Windows_NT') { Write-Host 'SKIP: Windows-only installer files'; exit 77 }

BeforeAll {
    . (Join-Path $PSScriptRoot '..' 'lib' 'harness.ps1')
    Enter-HarnessIsolation
    $script:Checkout = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
    $script:Root = Join-Path ([System.IO.Path]::GetTempPath()) ('env3380-' + [guid]::NewGuid().ToString('N'))
    # The blank in the name proves that every launcher quotes its root.
    $script:Main = Join-Path $script:Root 'main checkout'
    $script:Home3380 = Join-Path $script:Root 'home'
    $script:Stub = Join-Path $script:Root 'stub'
    $script:Fnm = Join-Path $script:Root 'fnm'
    $script:Multi = Join-Path $script:Root 'fnm_multishells' '1'
    $script:FnmDefault = Join-Path $script:Fnm 'aliases' 'default'
    foreach ($d in 'bin/lib', 'hooks/lib', 'skills/workflow-init', 'rules', 'agents') {
        New-Item -ItemType Directory -Path (Join-Path $script:Main $d) -Force | Out-Null
    }
    foreach ($d in $script:Home3380, $script:Stub, (Split-Path $script:FnmDefault), (Split-Path $script:Multi)) {
        New-Item -ItemType Directory -Path $d -Force | Out-Null
    }
    Copy-Item -LiteralPath (Join-Path $script:Checkout 'install') -Destination $script:Main -Recurse
    foreach ($rel in 'bin/lib/main-worktree.sh', 'hooks/lib/main-worktree.js', 'hooks/lib/git-common-dir.js') {
        Copy-Item -LiteralPath (Join-Path $script:Checkout $rel) -Destination (Join-Path $script:Main $rel)
    }
    Set-Content -LiteralPath (Join-Path $script:Main 'CLAUDE.md') -Value ''
    New-HarnessGitRepo -Path $script:Main

    # fnm's own layout: both the per-shell folder and the default alias are links to one node folder.
    $script:Node = & node -p 'process.execPath'
    foreach ($link in $script:FnmDefault, $script:Multi) {
        New-Item -ItemType Junction -Path $link -Target (Split-Path $script:Node) | Out-Null
    }

    function script:Write-Text([string]$Path, [string]$Text, [bool]$Bom = $false) {
        [System.IO.File]::WriteAllText($Path, $Text, [System.Text.UTF8Encoding]::new($Bom))
    }

    # Invoke-Child <exe> <argument list or one raw command line> <env> — ExitCode and Output; $null in <env> unsets.
    function script:Invoke-Child([string]$Exe, $Arguments, [hashtable]$Env = @{}) {
        $psi = [System.Diagnostics.ProcessStartInfo]::new($Exe)
        if ($Arguments -is [string]) { $psi.Arguments = $Arguments } else { foreach ($a in $Arguments) { $psi.ArgumentList.Add($a) } }
        $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true; $psi.WorkingDirectory = $script:Root
        $psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
        foreach ($n in 'AGENTS_MAIN_ROOT', 'NIGHTLY_JOBS_NODE') { $psi.Environment.Remove($n) | Out-Null }
        foreach ($n in $Env.Keys) {
            if ($null -eq $Env[$n]) { $psi.Environment.Remove($n) | Out-Null } else { $psi.Environment[$n] = [string]$Env[$n] }
        }
        $p = [System.Diagnostics.Process]::Start($psi)
        $p.StandardInput.Close()
        $out = $p.StandardOutput.ReadToEndAsync(); $err = $p.StandardError.ReadToEndAsync()
        if (-not $p.WaitForExit(60000)) { $p.Kill($true); throw "timed out: $Exe" }
        # Pester cannot write its XML report when a failure message holds a colour code.
        [pscustomobject]@{ ExitCode = $p.ExitCode; Output = ($out.Result + $err.Result) -replace "`e\[[\d;]*m" }
    }

    function script:Invoke-Script([string]$Rel, [string[]]$Arguments = @(), [hashtable]$Env = @{}, [string]$From = $script:Main) {
        $file = Join-Path $From $Rel
        $file | Should -Exist
        Invoke-Child 'pwsh' (@('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $file) + $Arguments) $Env
    }

    # What the real user would lose if a run ignored its override. Registry values are read without expanding %...%.
    function script:Get-RealUserState {
        $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
        try {
            foreach ($n in $key.GetValueNames() | Sort-Object) {
                "$n|$($key.GetValueKind($n))|$($key.GetValue($n, $null, 'DoNotExpandEnvironmentNames'))"
            }
        } finally { $key.Dispose() }
        foreach ($p in '.profile', '.gitconfig', '.local/bin/*') {
            Get-Item -Path (Join-Path $HOME $p) -Force -ErrorAction SilentlyContinue |
                ForEach-Object { "$($_.FullName)|$($_.LastWriteTimeUtc.Ticks)" }
        }
    }
    # Compared as one boolean, so a failure never prints the user's own values.
    $script:RealBefore = (Get-RealUserState) -join "`n"
    function script:Test-RealUserStateKept { ((Get-RealUserState) -join "`n") -ceq $script:RealBefore }
}

AfterAll {
    foreach ($link in $script:FnmDefault, $script:Multi) {
        if ($link -and (Test-Path -LiteralPath $link)) { [System.IO.Directory]::Delete($link) }
    }
    if ($script:Root) { Remove-Item -LiteralPath $script:Root -Recurse -Force -ErrorAction SilentlyContinue }
    Exit-HarnessIsolation
}

Describe 'the persistent user environment' -Tag 'target:install/win/session-env.ps1' {
    BeforeAll {
        # Invoke-SessionEnv <store> — session-env.ps1 with a JSON store in place of the user environment.
        function script:Invoke-SessionEnv([string]$Store, [string]$From = $script:Main) {
            Invoke-Script 'install/win/session-env.ps1' @('-EnvStore', $Store) @{
                FNM_DIR = $script:Fnm; FNM_MULTISHELL_PATH = $script:Multi; PATH = "$($script:Multi);$env:PATH"
            } $From
        }
        function script:New-Store([hashtable]$Values) {
            $file = Join-Path $script:Root ('store-' + [guid]::NewGuid().ToString('N') + '.json')
            Write-Text $file ($Values | ConvertTo-Json -Depth 3)
            $file
        }
        function script:Read-Store([string]$Store) { Get-Content -LiteralPath $Store -Raw | ConvertFrom-Json }
    }

    It 'adds the node folder last and keeps the rest of Path (<Kind>)' -ForEach @(
        @{ Kind = 'ExpandString'; Path = '%USERPROFILE%\bin;C:\b;C:\a;%SystemRoot%\x' }
        @{ Kind = 'String'; Path = 'C:\b;C:\a' }
    ) {
        $store = New-Store @{ Path = @{ kind = $Kind; value = $Path }; OTHER = @{ kind = 'ExpandString'; value = '%TEMP%\o' } }
        $r = Invoke-SessionEnv $store
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $got = Read-Store $store
        $got.Path.value | Should -BeExactly "$Path;$($script:FnmDefault)"
        $got.Path.kind | Should -BeExactly $Kind
        $got.OTHER.value | Should -BeExactly '%TEMP%\o'
        [System.IO.Path]::GetFullPath($got.AGENTS_MAIN_ROOT.value) | Should -Be $script:Main
        $first = Get-Content -LiteralPath $store -Raw
        (Invoke-SessionEnv $store).ExitCode | Should -Be 0
        Get-Content -LiteralPath $store -Raw | Should -BeExactly $first
    }

    It 'leaves Path alone when it already holds the node folder in another spelling' {
        $path = "C:\b;$($script:FnmDefault.ToUpperInvariant())\;C:\a"
        $store = New-Store @{ Path = @{ kind = 'ExpandString'; value = $path } }
        $r = Invoke-SessionEnv $store
        $r.ExitCode | Should -Be 0 -Because $r.Output
        (Read-Store $store).Path.value | Should -BeExactly $path
    }

    It 'updates only what is missing or outdated (root: <Root>, node folder in Path: <InPath>)' -ForEach @(
        @{ Root = 'outdated'; InPath = $true }
        @{ Root = 'outdated'; InPath = $false }
        @{ Root = 'current'; InPath = $false }
        @{ Root = 'none'; InPath = $true }
    ) {
        $path = if ($InPath) { "C:\b;$($script:FnmDefault);C:\a" } else { 'C:\b;C:\a' }
        $values = @{ Path = @{ kind = 'ExpandString'; value = $path }; OTHER = @{ kind = 'ExpandString'; value = '%TEMP%\o' } }
        if ($Root -ne 'none') {
            $held = if ($Root -eq 'current') { $script:Main } else { 'C:\old checkout' }
            $values.AGENTS_MAIN_ROOT = @{ kind = 'String'; value = $held }
        }
        $store = New-Store $values
        $r = Invoke-SessionEnv $store
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $got = Read-Store $store
        [System.IO.Path]::GetFullPath($got.AGENTS_MAIN_ROOT.value) | Should -Be $script:Main
        $got.Path.value | Should -BeExactly $(if ($InPath) { $path } else { "$path;$($script:FnmDefault)" })
        $got.Path.kind | Should -BeExactly 'ExpandString'
        $got.OTHER.value | Should -BeExactly '%TEMP%\o'
        $got.OTHER.kind | Should -BeExactly 'ExpandString'
    }

    It 'creates Path when the user has none' {
        $store = New-Store @{}
        $r = Invoke-SessionEnv $store
        $r.ExitCode | Should -Be 0 -Because $r.Output
        (Read-Store $store).Path.value | Should -BeExactly $script:FnmDefault
    }

    It 'records the main checkout when run from a linked worktree' {
        $linked = Join-Path $script:Root 'linked'
        & git -C $script:Main -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m init
        & git -C $script:Main worktree add -q --detach $linked 2>&1 | Out-Null
        foreach ($d in 'install', 'bin', 'hooks') { Copy-Item -LiteralPath (Join-Path $script:Main $d) -Destination $linked -Recurse }
        $store = New-Store @{}
        $r = Invoke-SessionEnv $store $linked
        $r.ExitCode | Should -Be 0 -Because $r.Output
        [System.IO.Path]::GetFullPath((Read-Store $store).AGENTS_MAIN_ROOT.value) | Should -Be $script:Main
    }

    It 'leaves the real user environment as it was' {
        (Invoke-SessionEnv (New-Store @{})).ExitCode | Should -Be 0
        Test-RealUserStateKept | Should -BeTrue
    }
}

Describe 'the stable node folder' -Tag 'target:install/win/lib/stable-node.ps1' {
    It 'writes nothing when the default node is <Name>' -ForEach @(
        @{ Name = 'missing'; Content = $null }
        @{ Name = 'not-runnable'; Content = 'not a program' }
    ) {
        $dir = Join-Path $script:Root "fnm-$Name"
        New-Item -ItemType Directory -Path (Join-Path $dir 'aliases' 'default') -Force | Out-Null
        if ($Content) { Set-Content -LiteralPath (Join-Path $dir 'aliases' 'default' 'node.exe') -Value $Content }
        $store = Join-Path $script:Root "store-$Name.json"
        Write-Text $store '{"Path":{"kind":"ExpandString","value":"%TEMP%\\a"}}'
        $before = Get-Content -LiteralPath $store -Raw
        $r = Invoke-Script 'install/win/session-env.ps1' @('-EnvStore', $store) @{
            FNM_DIR = $dir; FNM_MULTISHELL_PATH = $script:Multi; PATH = "$($script:Multi);$env:PATH"
        }
        Get-Content -LiteralPath $store -Raw | Should -BeExactly $before
        $r.Output.Trim() | Should -Not -BeNullOrEmpty
    }
}

Describe 'the terminal launchers' -Tag 'target:install/win/dotfileslink.ps1' {
    BeforeAll {
        # The stub records what reaches bin/<name> and exits 7, so a launcher that loses the exit code shows.
        $recorder = @'
#!/usr/bin/env node
const raw = process.argv.slice(2);
const args = raw[0] === "--argv-b64" ? JSON.parse(Buffer.from(raw[1], "base64").toString("utf8")) : raw;
require("fs").writeFileSync(process.env.ARGV_OUT, JSON.stringify({ name: require("path").basename(process.argv[1]), args }));
process.exit(7);
'@
        # listed-later proves that the list decides, not two names written in the installer.
        $script:Listed = 'wf-spawn', 'pm-spawn', 'listed-later'
        foreach ($n in $script:Listed) { Write-Text (Join-Path $script:Main 'bin' $n) $recorder }
        Write-Text (Join-Path $script:Main 'bin' 'older-command') "#!/usr/bin/env bash`n"
        Write-Text (Join-Path $script:Main 'install' 'native-path-commands.txt') "# comment`n`nwf-spawn`npm-spawn`r`nlisted-later`n"
        Write-Text (Join-Path $script:Main 'install' 'path-exposed-commands.txt') "older-command`n"
        # No wait for a running Claude Code, no settings write, no download.
        Write-Text (Join-Path $script:Main 'install' 'lib' 'wait-cc-exit.ps1') 'exit 1'
        Write-Text (Join-Path $script:Stub 'uv.cmd') "@exit /b 0`r`n"
        Write-Text (Join-Path $script:Stub 'winpty') "#!/usr/bin/env bash`necho called >`"`$WINPTY_OUT`"`nexec `"`$@`"`n"

        $script:LocalBin = Join-Path $script:Home3380 '.local' 'bin'
        function script:Invoke-DotfilesLink([string]$Policy = 'RemoteSigned') {
            Invoke-Script 'install/win/dotfileslink.ps1' @() @{
                DOTFILESLINK_HOME_OVERRIDE = $script:Home3380; DOTFILESLINK_SKIP_PRIV_CHECK = '1'
                DOTFILESLINK_EXECUTION_POLICY_OVERRIDE = $Policy; PATH = "$($script:Stub);$env:PATH"
            }
        }
        function script:Get-LauncherState {
            (Get-ChildItem -LiteralPath $script:LocalBin -File | Sort-Object Name |
                ForEach-Object { "$($_.Name)|$((Get-FileHash -LiteralPath $_.FullName).Hash)" }) -join "`n"
        }
        $script:Generated = Invoke-DotfilesLink
        $script:FirstState = Get-LauncherState

        # Git for Windows' bash; the bash of System32 and WindowsApps is WSL's.
        $script:GitBash = @(Get-Command bash -CommandType Application -All -ErrorAction SilentlyContinue).Source +
            (Join-Path $env:ProgramFiles 'Git' 'bin' 'bash.exe') |
            Where-Object { $_ -and $_ -notmatch '\\(System32|WindowsApps)\\' -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

        $script:QuotedArgs = '調査 & 報告', '^', '!', '/foo', "'", "it's"
        $script:BareArgs = '007', '1.10', ':', '--local-llm', '-v', '-Debug', '-e'
        $script:NotForCmd = '%PATH%', '"', 'a "b" \'

        # Invoke-Launcher <shell> <name> — types the command in that shell; returns what bin/<name> got.
        function script:Invoke-Launcher([string]$Shell, [string]$Name) {
            $file = Join-Path $script:Root "argv-$([guid]::NewGuid().ToString('N')).json"
            $winpty = Join-Path $script:Root 'winpty-called'
            $childEnv = @{ ARGV_OUT = $file; WINPTY_OUT = $winpty; PATH = "$($script:LocalBin);$($script:Stub);$env:PATH" }
            $sent = $script:QuotedArgs + $script:BareArgs
            if ($Shell -ne 'cmd.exe') { $sent += $script:NotForCmd }
            $quote = switch ($Shell) {
                'cmd.exe' { { "`"$_`"" } }
                'Git Bash' { { "'" + ($_ -replace "'", "'\''") + "'" } }
                default { { "'" + ($_ -replace "'", "''") + "'" } }
            }
            $words = @($sent | ForEach-Object { if ($_ -in $script:BareArgs) { $_ } else { & $quote } })
            $line = "$Name $($words -join ' ')"
            $r = switch ($Shell) {
                'cmd.exe' { Invoke-Child 'cmd.exe' "/d /s /c `"$line`"" $childEnv }
                'Git Bash' {
                    $driver = Join-Path $script:Root 'driver.sh'
                    Write-Text $driver "export PATH=`"`$(cygpath -u '$($script:LocalBin)'):`$(cygpath -u '$($script:Stub)'):`$PATH`"`n$line`n"
                    Invoke-Child $script:GitBash @($driver) $childEnv
                }
                default {
                    $driver = Join-Path $script:Root 'driver.ps1'
                    Write-Text $driver "$line`r`nexit `$LASTEXITCODE`r`n" $true
                    Invoke-Child $Shell @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $driver) $childEnv
                }
            }
            $got = if (Test-Path -LiteralPath $file) { Get-Content -LiteralPath $file -Raw | ConvertFrom-Json }
            [pscustomobject]@{ ExitCode = $r.ExitCode; Output = $r.Output; Sent = $sent; Got = $got; Winpty = Test-Path -LiteralPath $winpty }
        }
    }

    It 'generates three launchers for every listed command, and the same ones on a second run' {
        $script:Generated.ExitCode | Should -Be 0 -Because $script:Generated.Output
        foreach ($n in $script:Listed) {
            foreach ($ext in '.ps1', '.cmd', '') { Join-Path $script:LocalBin "$n$ext" | Should -Exist }
        }
        (Invoke-DotfilesLink).ExitCode | Should -Be 0
        Get-LauncherState | Should -BeExactly $script:FirstState
    }

    It 'still generates the launchers of the older list' {
        foreach ($ext in '.cmd', '') { Join-Path $script:LocalBin "older-command$ext" | Should -Exist }
        Join-Path $script:LocalBin 'older-command.ps1' | Should -Not -Exist
    }

    It '<Name> passes every argument unchanged from <Shell>' -ForEach @(
        foreach ($shell in 'pwsh', 'powershell.exe', 'cmd.exe', 'Git Bash') {
            foreach ($name in 'wf-spawn', 'pm-spawn') { @{ Shell = $shell; Name = $name } }
        }
    ) {
        $exe = if ($Shell -eq 'Git Bash') { $script:GitBash } else { Get-Command $Shell -CommandType Application -ErrorAction SilentlyContinue }
        if (-not $exe) { Set-ItResult -Skipped -Because "$Shell is not installed here"; return }
        $r = Invoke-Launcher $Shell $Name
        $r.Got | Should -Not -BeNullOrEmpty -Because "bin/$Name must have run; output: $($r.Output)"
        $r.Got.name | Should -BeExactly $Name
        $r.Got.args -join "`n" | Should -BeExactly ($r.Sent -join "`n")
        $r.ExitCode | Should -Be 7
        # No shell here has a terminal on stdin, so nothing may go through winpty.
        $r.Winpty | Should -BeFalse
    }

    It 'shows the one-line policy fix only when the policy blocks scripts (<Policy>)' -ForEach @(
        @{ Policy = 'Restricted'; Lines = 1 }
        @{ Policy = 'AllSigned'; Lines = 1 }
        @{ Policy = 'RemoteSigned'; Lines = 0 }
        @{ Policy = 'Unrestricted'; Lines = 0 }
    ) {
        $read = {
            Get-ExecutionPolicy -List | ForEach-Object { "$($_.Scope)=$($_.ExecutionPolicy)" }
            Get-ItemProperty -Path 'HKCU:\SOFTWARE\Microsoft\PowerShell\1\ShellIds\Microsoft.PowerShell' -ErrorAction SilentlyContinue |
                Select-Object -Property ExecutionPolicy | Out-String
        }
        $before = (& $read) -join "`n"
        $r = Invoke-DotfilesLink $Policy
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $fix = @($r.Output -split "`r?`n" | Where-Object { $_ -match 'Set-ExecutionPolicy' -and $_ -match 'RemoteSigned' -and $_ -match 'CurrentUser' })
        $fix.Count | Should -Be $Lines -Because $r.Output
        (& $read) -join "`n" | Should -BeExactly $before
    }

    It 'leaves the real home and user environment as they were' {
        $script:FirstState | Should -Not -BeNullOrEmpty
        Test-RealUserStateKept | Should -BeTrue
    }
}
