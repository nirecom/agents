# Tests: bin/codes-launch.ps1
# Tags: TL2, bin, codes-launch, config-block, vscode, session-sync, pwsh-required, subprocess, scope:issue-specific
#
# #2508 S12/S13 pwsh twin of tests/bin/codes-launch-config-block.sh: codes-launch.ps1 starts
# node once (vscode-cc-repair with --prune-incremental, --launch-folder and six --config-var
# specs), reads the config block from its stdout, decodes values with
# [Uri]::UnescapeDataString, falls back to get-config-var.ps1 -Multi on an invalid block,
# and turns SESSION_SYNC on only for kind `on`. Runs the launcher in a real child pwsh with
# recording stubs (repair index.js, get-config-var.ps1, code.cmd, session-sync.ps1).

BeforeDiscovery {
    $script:CanRun = ($IsWindows -and (Get-Command pwsh -ErrorAction SilentlyContinue) -and
        (Get-Command node -CommandType Application -ErrorAction SilentlyContinue))
}

BeforeAll {
    $script:AgentsDir = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
    $script:NodeExe = if ($IsWindows) { (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source } else { $null }
    $script:Specs = @('SESSION_SYNC=off', 'ANTHROPIC_DEFAULT_FABLE_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL',
        'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL')
    $script:GoodVars = @(
        'var SESSION_SYNC off =off'
        'var ANTHROPIC_DEFAULT_FABLE_MODEL unrecognized =a%20b%25c'
        'var ANTHROPIC_DEFAULT_OPUS_MODEL unrecognized =claude-opus-5%5B1m%5D'
        'var ANTHROPIC_DEFAULT_SONNET_MODEL unrecognized =x%5Cn'
        'var ANTHROPIC_DEFAULT_HAIKU_MODEL unrecognized ='
        'var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =sub-1')

    function New-Block([string[]]$Vars) {
        @('@@config-block v1 begin') + $Vars + @("@@config-block v1 end $($Vars.Count)")
    }

    # Mirror tree + recording stubs. Every stub writes into $root, never into the real HOME.
    function New-LaunchSandbox {
        $root = Join-Path $env:TEMP "codes-block-$(Get-Random)"
        $mirror = Join-Path $root 'agents'
        foreach ($d in @((Join-Path $mirror 'bin\vscode-cc-repair'), (Join-Path $mirror 'hooks'),
                (Join-Path $root 'home\.claude'), (Join-Path $root 'stubs'), (Join-Path $root 'nonode'),
                (Join-Path $root 'proj'))) {
            New-Item -ItemType Directory -Path $d -Force | Out-Null
        }
        Copy-Item (Join-Path $script:AgentsDir 'bin\codes-launch.ps1') (Join-Path $mirror 'bin\codes-launch.ps1')
        Copy-Item (Join-Path $script:AgentsDir 'hooks\lib') (Join-Path $mirror 'hooks\lib') -Recurse -Force
        # config-flag.js requires ../workflow-state/plan-step-table (dependency-free).
        New-Item -ItemType Directory -Path (Join-Path $mirror 'hooks\workflow-state') -Force | Out-Null
        Copy-Item (Join-Path $script:AgentsDir 'hooks\workflow-state\plan-step-table.js') (Join-Path $mirror 'hooks\workflow-state\plan-step-table.js')
        $r = $root -replace '\\', '/'
        Set-Content -Path (Join-Path $mirror 'bin\vscode-cc-repair\index.js') -Value @(
            "const fs = require('fs'); const r = '$r';"
            "fs.appendFileSync(r + '/repair.calls', JSON.stringify(process.argv.slice(2)) + '\n');"
            "try { process.stdout.write(fs.readFileSync(r + '/repair-stdout.txt')); } catch (e) {}"
            "let c = 0; try { c = Number(fs.readFileSync(r + '/repair-exit.txt', 'utf8').trim()) || 0; } catch (e) {}"
            "process.exitCode = c;")
        Set-Content -Path (Join-Path $mirror 'bin\get-config-var.ps1') -Value @(
            "Add-Content -Path '$root\gcv.calls' -Value (`$args -join ' ')"
            "if (`$args -contains '-Multi' -and (Test-Path '$root\gcv-multi.txt')) { Get-Content '$root\gcv-multi.txt' }"
            "`$c = 0; if (Test-Path '$root\gcv-exit.txt') { `$c = [int](Get-Content '$root\gcv-exit.txt' -Raw).Trim() }"
            'exit $c')
        Set-Content -Path (Join-Path $mirror 'bin\session-sync.ps1') -Value "Add-Content -Path '$root\sync.calls' -Value (`$args -join ' ')"
        Set-Content -Path (Join-Path $mirror 'bin\wait-vscode-window.ps1') -Value "Add-Content -Path '$root\wait.calls' -Value (`$args -join ' ')"
        Set-Content -Path (Join-Path $root 'dump.js') -Value @(
            "const fs = require('fs'); const r = '$r'; const o = {};"
            "for (const k of ['ANTHROPIC_DEFAULT_FABLE_MODEL','ANTHROPIC_DEFAULT_OPUS_MODEL','ANTHROPIC_DEFAULT_SONNET_MODEL','ANTHROPIC_DEFAULT_HAIKU_MODEL','CLAUDE_CODE_SUBAGENT_MODEL']) o[k] = k in process.env ? process.env[k] : null;"
            "fs.writeFileSync(r + '/code.env', JSON.stringify(o));"
            "fs.appendFileSync(r + '/code.calls', JSON.stringify(process.argv.slice(2)) + '\n');")
        # code.cmd uses the absolute node path so the nonode PATH entry cannot break the recorder.
        Set-Content -Path (Join-Path $root 'stubs\code.cmd') -Value @('@echo off', "`"$script:NodeExe`" `"$root\dump.js`" %*")
        Set-Content -Path (Join-Path $root 'nonode\node.cmd') -Value @('@echo off', 'echo node: simulated failure 1>&2', 'exit /b 127')
        @{ Root = $root; Mirror = $mirror; Proj = (Join-Path $root 'proj') }
    }

    function Set-SbFile($Sb, [string]$Name, $Lines) { if (-not $Lines) { $Lines = '' }; Set-Content -Path (Join-Path $Sb.Root $Name) -Value $Lines }

    # Runs the launcher in a child pwsh; LEC= reports $LASTEXITCODE after the call (seeded $SeedLec).
    function Invoke-Launch($Sb, [string]$Target, [switch]$NoNode, [switch]$ExpectSync, [int]$SeedLec = 7) {
        $pathHead = "$($Sb.Root)\stubs"
        if ($NoNode) { $pathHead = "$($Sb.Root)\nonode;$pathHead" }
        $driver = Join-Path $Sb.Root 'driver.ps1'
        Set-Content -Path $driver -Value @(
            '$ErrorActionPreference = "Continue"'
            "Set-Variable -Name HOME -Value '$($Sb.Root)\home' -Scope Global -Force"
            "`$env:USERPROFILE = '$($Sb.Root)\home'"
            "`$env:PATH = '$pathHead;' + `$env:PATH"
            'Remove-Item Env:SESSION_SYNC, Env:CLAUDECODE, Env:CLAUDE_CODE_SESSION_ID, Env:ANTHROPIC_*, Env:CLAUDE_CODE_SUBAGENT_MODEL -ErrorAction SilentlyContinue'
            "Set-Location '$($Sb.Root)'"
            "`$global:LASTEXITCODE = $SeedLec"
            "& '$($Sb.Mirror)\bin\codes-launch.ps1' '$Target'"
            'Write-Output "LEC=$global:LASTEXITCODE"')
        $out = Join-Path $Sb.Root 'launch.out'
        $err = Join-Path $Sb.Root 'launch.err'
        $p = Start-Process pwsh -ArgumentList '-NoProfile', '-NonInteractive', '-File', $driver `
            -NoNewWindow -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
        if (-not $p.WaitForExit(60000)) { $p.Kill(); throw 'codes-launch.ps1 exceeded 60s' }
        $deadline = (Get-Date).AddSeconds(30)
        while (-not (Test-Path (Join-Path $Sb.Root 'code.calls')) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
        if ($ExpectSync) {
            $deadline = (Get-Date).AddSeconds(15)
            while (-not (Test-Path (Join-Path $Sb.Root 'sync.calls')) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
        } else { Start-Sleep -Seconds 3 }
        @{ Out = @(Get-Content $out -ErrorAction SilentlyContinue); Err = (Get-Content $err -Raw -ErrorAction SilentlyContinue) }
    }

    function Get-RepairArgv($Sb) {
        $f = Join-Path $Sb.Root 'repair.calls'
        $calls = [System.Collections.Generic.List[object]]::new()
        if (Test-Path $f) {
            # Add() keeps each argv as one element; pipeline output would flatten a single record.
            foreach ($l in Get-Content $f) { $calls.Add([string[]]@($l | ConvertFrom-Json)) }
        }
        , $calls.ToArray()
    }
    function Get-ConfigVarSpecs([object[]]$Argv) {
        for ($i = 0; $i -lt $Argv.Count - 1; $i++) { if ($Argv[$i] -eq '--config-var') { $Argv[$i + 1] } }
    }
    function Get-NativeLines($Res) { @($Res.Out | Where-Object { $_ -like '`[CC_NATIVE`]*' }) }
    function Remove-Sb($Sb) { if ($Sb) { Remove-Item -Recurse -Force $Sb.Root -ErrorAction SilentlyContinue } }
}

Describe 'repair-started-once-with-the-new-flags' -Tag 'target:bin/codes-launch.ps1' -Skip:(-not $script:CanRun) {
    AfterEach { Remove-Sb $script:Sb }

    It 'starts node once with --prune-incremental, --launch-folder set to the target and the six specs; no get-config-var call' {
        $script:Sb = New-LaunchSandbox
        Set-SbFile $script:Sb 'repair-stdout.txt' (New-Block $script:GoodVars)
        $null = Invoke-Launch $script:Sb $script:Sb.Proj
        $calls = Get-RepairArgv $script:Sb
        $calls.Count | Should -Be 1 -Because 'the repair (the only node start) runs once'
        $argv = $calls[0]
        $argv | Should -Contain '--prune-stub-sessions'
        $argv | Should -Contain '--prune-incremental'
        $i = [array]::IndexOf($argv, '--launch-folder')
        $i | Should -BeGreaterThan -1 -Because 'a folder target is passed as the launch folder'
        (Resolve-Path $argv[$i + 1]).Path | Should -Be (Resolve-Path $script:Sb.Proj).Path
        @(Get-ConfigVarSpecs $argv) | Should -Be $script:Specs
        Test-Path (Join-Path $script:Sb.Root 'gcv.calls') | Should -BeFalse -Because 'a valid block needs no get-config-var fallback'
    }

    It 'a .code-workspace target prunes incrementally but passes no --launch-folder' {
        $script:Sb = New-LaunchSandbox
        $ws = Join-Path $script:Sb.Root 'w.code-workspace'
        Set-Content -Path $ws -Value '{}'
        Set-SbFile $script:Sb 'repair-stdout.txt' (New-Block $script:GoodVars)
        $null = Invoke-Launch $script:Sb $ws
        $argv = (Get-RepairArgv $script:Sb)[0]
        $argv | Should -Contain '--prune-incremental'
        $argv | Should -Not -Contain '--launch-folder'
    }

    It 'an ordinary file target (not a folder, not a .code-workspace) passes no --launch-folder' {
        $script:Sb = New-LaunchSandbox
        $file = Join-Path $script:Sb.Proj 'f.txt'
        Set-Content -Path $file -Value 'x'
        Set-SbFile $script:Sb 'repair-stdout.txt' (New-Block $script:GoodVars)
        $null = Invoke-Launch $script:Sb $file
        $argv = (Get-RepairArgv $script:Sb)[0]
        $argv | Should -Contain '--prune-incremental'
        $argv | Should -Not -Contain '--launch-folder'
        Test-Path (Join-Path $script:Sb.Root 'code.calls') | Should -BeTrue
    }
}

Describe 'valid-block-with-repair-exit-1-is-used' -Tag 'target:bin/codes-launch.ps1' -Skip:(-not $script:CanRun) {
    AfterEach { Remove-Sb $script:Sb }

    It 'a valid block printed before repair exit 1 is used: no fallback, pins and SESSION_SYNC from the block' {
        $script:Sb = New-LaunchSandbox
        Set-SbFile $script:Sb 'repair-stdout.txt' (New-Block (@('var SESSION_SYNC on =on') + $script:GoodVars[1..5]))
        Set-SbFile $script:Sb 'repair-exit.txt' '1'
        Set-SbFile $script:Sb 'gcv-multi.txt' (New-Block @('var SESSION_SYNC off =off', 'var ANTHROPIC_DEFAULT_FABLE_MODEL unrecognized =',
            'var ANTHROPIC_DEFAULT_OPUS_MODEL unrecognized =fallback-opus', 'var ANTHROPIC_DEFAULT_SONNET_MODEL unrecognized =',
            'var ANTHROPIC_DEFAULT_HAIKU_MODEL unrecognized =', 'var CLAUDE_CODE_SUBAGENT_MODEL unrecognized ='))
        $res = Invoke-Launch $script:Sb $script:Sb.Proj -ExpectSync
        Test-Path (Join-Path $script:Sb.Root 'gcv.calls') | Should -BeFalse -Because 'the exit code does not invalidate a valid block'
        Get-NativeLines $res | Should -Contain '[CC_NATIVE] ANTHROPIC_DEFAULT_OPUS_MODEL=claude-opus-5[1m]'
        $envRec = Get-Content (Join-Path $script:Sb.Root 'code.env') -Raw | ConvertFrom-Json
        $envRec.ANTHROPIC_DEFAULT_OPUS_MODEL | Should -BeExactly 'claude-opus-5[1m]'
        (Get-Content (Join-Path $script:Sb.Root 'sync.calls') -Raw -ErrorAction SilentlyContinue) | Should -Match 'push'
        $res.Out | Should -Contain 'LEC=7'
    }
}

Describe 'cc-native-order-decode-and-lastexitcode' -Tag 'target:bin/codes-launch.ps1' -Skip:(-not $script:CanRun) {
    AfterEach { Remove-Sb $script:Sb }

    It 'prints decoded [CC_NATIVE] lines in pin order, pins them into the code window, and restores $LASTEXITCODE' {
        $script:Sb = New-LaunchSandbox
        Set-SbFile $script:Sb 'repair-stdout.txt' (@('already  anthropic.claude-code-1.0.0') + (New-Block $script:GoodVars) + @('prune-summary: pruned=0'))
        $res = Invoke-Launch $script:Sb $script:Sb.Proj
        Get-NativeLines $res | Should -Be @(
            '[CC_NATIVE] ANTHROPIC_DEFAULT_FABLE_MODEL=a b%c'
            '[CC_NATIVE] ANTHROPIC_DEFAULT_OPUS_MODEL=claude-opus-5[1m]'
            '[CC_NATIVE] ANTHROPIC_DEFAULT_SONNET_MODEL=x\n'
            '[CC_NATIVE] CLAUDE_CODE_SUBAGENT_MODEL=sub-1')
        @($res.Out | Where-Object { $_ -match '^(@@config-block|var )' }).Count | Should -Be 0 -Because 'the block is consumed, not echoed'
        $res.Out | Should -Contain 'LEC=7' -Because 'codes must leave the caller''s $LASTEXITCODE untouched'
        $envRec = Get-Content (Join-Path $script:Sb.Root 'code.env') -Raw | ConvertFrom-Json
        $envRec.ANTHROPIC_DEFAULT_FABLE_MODEL | Should -BeExactly 'a b%c'
        $envRec.ANTHROPIC_DEFAULT_OPUS_MODEL | Should -BeExactly 'claude-opus-5[1m]'
        $envRec.ANTHROPIC_DEFAULT_SONNET_MODEL | Should -BeExactly 'x\n'
        $envRec.ANTHROPIC_DEFAULT_HAIKU_MODEL | Should -BeNullOrEmpty
        $envRec.CLAUDE_CODE_SUBAGENT_MODEL | Should -BeExactly 'sub-1'
    }

    It 'quotes, ";", a newline and non-ASCII reach the code process byte-exact through the -Command string' {
        $script:Sb = New-LaunchSandbox
        Set-SbFile $script:Sb 'repair-stdout.txt' (New-Block @(
            'var SESSION_SYNC off =off', 'var ANTHROPIC_DEFAULT_FABLE_MODEL unrecognized =it%27s%20%22q%22'
            'var ANTHROPIC_DEFAULT_OPUS_MODEL unrecognized =a%3Bb%3B%24%28echo%20x%29', 'var ANTHROPIC_DEFAULT_SONNET_MODEL unrecognized =l1%0Al2'
            'var ANTHROPIC_DEFAULT_HAIKU_MODEL unrecognized =%E3%81%82%C3%A9', 'var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =q%27%22%3B%20x'))
        $null = Invoke-Launch $script:Sb $script:Sb.Proj
        $envRec = Get-Content (Join-Path $script:Sb.Root 'code.env') -Raw -Encoding utf8 | ConvertFrom-Json
        $envRec.ANTHROPIC_DEFAULT_FABLE_MODEL | Should -BeExactly "it's `"q`""
        $envRec.ANTHROPIC_DEFAULT_OPUS_MODEL | Should -BeExactly 'a;b;$(echo x)'
        $envRec.ANTHROPIC_DEFAULT_SONNET_MODEL | Should -BeExactly "l1`nl2"
        $envRec.ANTHROPIC_DEFAULT_HAIKU_MODEL | Should -BeExactly ([string][char]0x3042 + [char]0xE9)
        $envRec.CLAUDE_CODE_SUBAGENT_MODEL | Should -BeExactly "q'`"; x"
    }
}

Describe 'session-sync-only-on-kind-on' -Tag 'target:bin/codes-launch.ps1' -Skip:(-not $script:CanRun) {
    AfterEach { Remove-Sb $script:Sb }

    It 'SESSION_SYNC kind <Kind> -> push <Expect>' -ForEach @(
        @{ Kind = 'on'; Expect = $true }
        @{ Kind = 'off'; Expect = $false }
        @{ Kind = 'unrecognized'; Expect = $false }
    ) {
        $script:Sb = New-LaunchSandbox
        Set-SbFile $script:Sb 'repair-stdout.txt' (New-Block (@("var SESSION_SYNC $Kind =x") + $script:GoodVars[1..5]))
        $null = Invoke-Launch $script:Sb $script:Sb.Proj -ExpectSync:$Expect
        Test-Path (Join-Path $script:Sb.Root 'code.calls') | Should -BeTrue -Because 'VS Code launches whatever the toggle says'
        $pushed = (Test-Path (Join-Path $script:Sb.Root 'sync.calls')) -and
            ((Get-Content (Join-Path $script:Sb.Root 'sync.calls') -Raw) -match 'push')
        $pushed | Should -Be $Expect
    }
}

Describe 'invalid-block-falls-back-to-multi' -Tag 'target:bin/codes-launch.ps1' -Skip:(-not $script:CanRun) {
    AfterEach { Remove-Sb $script:Sb }

    It '<Name> -> get-config-var.ps1 -Multi supplies the values' -ForEach @(
        @{ Name = 'bad_count'; Exit = 0 }
        @{ Name = 'bad_noend'; Exit = 0 }
        @{ Name = 'bad_nobegin'; Exit = 0 }
        @{ Name = 'bad_dup'; Exit = 0 }
        @{ Name = 'bad_missing'; Exit = 0 }
        @{ Name = 'bad_grammar'; Exit = 0 }
        @{ Name = 'bad_pct_nonhex'; Exit = 0 }
        @{ Name = 'bad_pct_short'; Exit = 0 }
        @{ Name = 'bad_kind'; Exit = 0 }
        @{ Name = 'bad_kind_case'; Exit = 0 }
        @{ Name = 'bad_none'; Exit = 1 }
    ) {
        # Rows are built here: -ForEach data is evaluated at discovery, before BeforeAll runs.
        $g = $script:GoodVars
        $Lines = switch ($Name) {
            'bad_count'   { @('@@config-block v1 begin') + $g + @('@@config-block v1 end 5') }
            'bad_noend'   { @('@@config-block v1 begin') + $g }
            'bad_nobegin' { $g + @('@@config-block v1 end 6') }
            'bad_dup'     { New-Block ($g + @('var ANTHROPIC_DEFAULT_OPUS_MODEL unrecognized =dup')) }
            'bad_missing' { New-Block $g[0..4] }
            'bad_grammar' { New-Block ($g[0..4] + @('var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =a b')) }
            'bad_pct_nonhex' { New-Block ($g[0..4] + @('var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =a%G1')) }
            'bad_pct_short'  { New-Block ($g[0..4] + @('var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =sub%4')) }
            'bad_kind'       { New-Block (@('var SESSION_SYNC bogus =on') + $g[1..5]) }
            'bad_kind_case'  { New-Block (@('var SESSION_SYNC ON =on') + $g[1..5]) }
            'bad_none'    { @() }
        }
        $script:Sb = New-LaunchSandbox
        Set-SbFile $script:Sb 'repair-stdout.txt' $Lines
        Set-SbFile $script:Sb 'repair-exit.txt' "$Exit"
        Set-SbFile $script:Sb 'gcv-multi.txt' (New-Block @(
            'var SESSION_SYNC on =on', 'var ANTHROPIC_DEFAULT_FABLE_MODEL unrecognized ='
            'var ANTHROPIC_DEFAULT_OPUS_MODEL unrecognized =fallback-opus', 'var ANTHROPIC_DEFAULT_SONNET_MODEL unrecognized ='
            'var ANTHROPIC_DEFAULT_HAIKU_MODEL unrecognized =', 'var CLAUDE_CODE_SUBAGENT_MODEL unrecognized ='))
        $res = Invoke-Launch $script:Sb $script:Sb.Proj -ExpectSync
        $gcv = @(Get-Content (Join-Path $script:Sb.Root 'gcv.calls') -ErrorAction SilentlyContinue)
        $gcv.Count | Should -Be 1 -Because 'one -Multi call replaces the per-variable calls'
        $gcv[0] | Should -BeExactly ('-Multi ' + ($script:Specs -join ' '))
        Get-NativeLines $res | Should -Be @('[CC_NATIVE] ANTHROPIC_DEFAULT_OPUS_MODEL=fallback-opus')
        (Get-Content (Join-Path $script:Sb.Root 'sync.calls') -Raw -ErrorAction SilentlyContinue) | Should -Match 'push'
        $res.Out | Should -Contain 'LEC=7'
    }
}

Describe 'no-node-and-failed-fallback-launch-plain' -Tag 'target:bin/codes-launch.ps1' -Skip:(-not $script:CanRun) {
    AfterEach { Remove-Sb $script:Sb }

    It 'launches VS Code with no pins and no sync when neither node nor the fallback resolves' {
        $script:Sb = New-LaunchSandbox
        Set-SbFile $script:Sb 'gcv-exit.txt' '1'
        $res = Invoke-Launch $script:Sb $script:Sb.Proj -NoNode
        Test-Path (Join-Path $script:Sb.Root 'code.calls') | Should -BeTrue
        Get-NativeLines $res | Should -BeNullOrEmpty
        Test-Path (Join-Path $script:Sb.Root 'sync.calls') | Should -BeFalse
        @(Get-Content (Join-Path $script:Sb.Root 'gcv.calls') -ErrorAction SilentlyContinue) -join "`n" |
            Should -Match '^-Multi ' -Because 'a failed node start falls back to get-config-var.ps1 -Multi'
        $res.Out | Should -Contain 'LEC=7'
    }

    It 'S11: an invalid block whose -Multi fallback is invalid too leaves every value empty and SESSION_SYNC off' {
        $script:Sb = New-LaunchSandbox
        $g = $script:GoodVars
        Set-SbFile $script:Sb 'repair-stdout.txt' (@('@@config-block v1 begin') + $g + @('@@config-block v1 end 5'))
        Set-SbFile $script:Sb 'gcv-multi.txt' (@('@@config-block v1 begin', 'var SESSION_SYNC on =on') + $g[1..5] + @('@@config-block v1 end 9'))
        $res = Invoke-Launch $script:Sb $script:Sb.Proj
        @(Get-Content (Join-Path $script:Sb.Root 'gcv.calls') -ErrorAction SilentlyContinue) -join "`n" |
            Should -Match '^-Multi ' -Because 'the fallback is tried once'
        Get-NativeLines $res | Should -BeNullOrEmpty
        Test-Path (Join-Path $script:Sb.Root 'code.calls') | Should -BeTrue
        Test-Path (Join-Path $script:Sb.Root 'sync.calls') | Should -BeFalse
        $envRec = Get-Content (Join-Path $script:Sb.Root 'code.env') -Raw | ConvertFrom-Json
        foreach ($k in $script:Specs[1..5]) { $envRec.$k | Should -BeNullOrEmpty -Because "$k must not be pinned" }
    }

    It 'S15: a stale $LASTEXITCODE=1 and a no-op get-config-var.ps1 keep SESSION_SYNC off and $LASTEXITCODE at its pre-call value' {
        $script:Sb = New-LaunchSandbox
        # The no-op neither prints nor exits, so a stale exit code of 1 is all the caller can see.
        Set-Content -Path (Join-Path $script:Sb.Mirror 'bin\get-config-var.ps1') -Value '# no-op'
        Set-SbFile $script:Sb 'repair-exit.txt' '1'
        $res = Invoke-Launch $script:Sb $script:Sb.Proj -SeedLec 1
        Test-Path (Join-Path $script:Sb.Root 'code.calls') | Should -BeTrue
        Test-Path (Join-Path $script:Sb.Root 'sync.calls') | Should -BeFalse -Because 'a stale exit code must not read as SESSION_SYNC on'
        Get-NativeLines $res | Should -BeNullOrEmpty
        $res.Out | Should -Contain 'LEC=1'
    }
}
