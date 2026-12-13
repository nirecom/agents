# Tests: bin/get-config-var.ps1
# Tags: bin, pwsh, env, config, tests, scope:common, pwsh-required
# lang-check: ignore -- Unicode value samples are functional test data
# Pester tests for get-config-var.ps1 covering the #954 exit-code matrix
# and the #893 symlink/SCRIPT_DIR resolution path.
#
# Pre-implementation: most assertions will fail until /write-code updates
# bin/get-config-var.ps1. The OFF-value, explicit-ON, and value-mode
# $LASTEXITCODE=0 tests cover existing behaviour and must pass.

Describe 'get-config-var.ps1 --IsOff exit code matrix' {
    BeforeAll {
        $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
        $script:helper = Join-Path $script:repoRoot 'bin\get-config-var.ps1'
        $script:tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("gcv-" + [guid]::NewGuid().ToString('N').Substring(0,8))
        New-Item -ItemType Directory -Path $script:tmp -Force | Out-Null
    }

    AfterAll {
        if (Test-Path $script:tmp) {
            Remove-Item -Recurse -Force $script:tmp -ErrorAction SilentlyContinue
        }
    }

    BeforeEach {
        [System.Environment]::SetEnvironmentVariable('GETCFG_TESTVAR', $null, 'Process')
        [System.Environment]::SetEnvironmentVariable('AGENTS_MAIN_ROOT', $script:tmp, 'Process')
    }

    Context 'OFF values exit 0 (vocabulary: off only, case-insensitive)' {
        It "exits 0 for OFF value '<v>'" -TestCases @(
            @{ v = 'off' }, @{ v = 'OFF' }, @{ v = 'Off' }
        ) {
            param($v)
            [System.Environment]::SetEnvironmentVariable('GETCFG_TESTVAR', $v, 'Process')
            $null = & pwsh -NoProfile -File $script:helper -IsOff GETCFG_TESTVAR on 2>&1
            $LASTEXITCODE | Should -Be 0
        }
    }

    Context 'Explicit ON values exit 1 (vocabulary: on only, case-insensitive)' {
        It "exits 1 for ON value '<v>'" -TestCases @(
            @{ v = 'on' }, @{ v = 'ON' }, @{ v = 'On' }
        ) {
            param($v)
            [System.Environment]::SetEnvironmentVariable('GETCFG_TESTVAR', $v, 'Process')
            $null = & pwsh -NoProfile -File $script:helper -IsOff GETCFG_TESTVAR off 2>&1
            $LASTEXITCODE | Should -Be 1
        }
    }

    Context 'Formerly-synonymous values now exit 3 (not in off/on vocabulary)' {
        It "exits 3 for non-vocabulary value '<v>'" -TestCases @(
            @{ v = '0' }, @{ v = 'false' }, @{ v = 'no' }, @{ v = 'disabled' },
            @{ v = '1' }, @{ v = 'true' }, @{ v = 'yes' }, @{ v = 'enabled' }
        ) {
            param($v)
            [System.Environment]::SetEnvironmentVariable('GETCFG_TESTVAR', $v, 'Process')
            $null = & pwsh -NoProfile -File $script:helper -IsOff GETCFG_TESTVAR on 2>&1
            $LASTEXITCODE | Should -Be 3
        }
    }

    Context '#954 exit code matrix' {
        It 'unset key with no default exits 2' {
            $null = & pwsh -NoProfile -File $script:helper -IsOff GETCFG_TESTVAR 2>&1
            $LASTEXITCODE | Should -Be 2
        }

        It 'typo value exits 3 (unrecognized)' {
            [System.Environment]::SetEnvironmentVariable('GETCFG_TESTVAR', 'offf', 'Process')
            $null = & pwsh -NoProfile -File $script:helper -IsOff GETCFG_TESTVAR on 2>&1
            $LASTEXITCODE | Should -Be 3
        }

        It 'internal failure exits 4 (no load-env.js sibling)' {
            $isoDir = Join-Path $script:tmp 'iso'
            New-Item -ItemType Directory -Path $isoDir -Force | Out-Null
            $copy = Join-Path $isoDir 'get-config-var.ps1'
            Copy-Item -Path $script:helper -Destination $copy -Force
            [System.Environment]::SetEnvironmentVariable('AGENTS_MAIN_ROOT', $null, 'Process')
            $null = & pwsh -NoProfile -File $copy -IsOff GETCFG_TESTVAR on 2>&1
            $LASTEXITCODE | Should -Be 4
        }
    }

    Context 'C8: value-mode preserves $LASTEXITCODE=0' {
        It 'value-mode (no -IsOff) leaves $LASTEXITCODE = 0' {
            $envDir = Join-Path $script:tmp 'c8'
            New-Item -ItemType Directory -Path $envDir -Force | Out-Null
            Set-Content -Path (Join-Path $envDir '.env') -Value 'CONFIRM_DETAIL=off' -NoNewline
            [System.Environment]::SetEnvironmentVariable('AGENTS_MAIN_ROOT', $envDir, 'Process')
            $out = (& pwsh -NoProfile -File $script:helper CONFIRM_DETAIL on 2>&1) -join ''
            $LASTEXITCODE | Should -Be 0
            $out | Should -Be 'off'
        }
    }
}

# #2508 S3 / #2361: -Multi writes the config block (one node call, provenance:false), its values
# decode with [Uri]::UnescapeDataString as codes-launch.ps1 decodes them, a bad spec exits 64,
# and -Multi never writes the #2361 warning even in a linked worktree with no .env.
Describe 'get-config-var.ps1 -Multi config block' {
    BeforeAll {
        $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
        $script:helper = Join-Path $script:repoRoot 'bin\get-config-var.ps1'
        $script:mtmp = Join-Path ([System.IO.Path]::GetTempPath()) ("gcvm-" + [guid]::NewGuid().ToString('N').Substring(0,8))
        New-Item -ItemType Directory -Path $script:mtmp -Force | Out-Null
        $script:cfg = Join-Path $script:mtmp 'cfg'
        New-Item -ItemType Directory -Path $script:cfg -Force | Out-Null
        Set-Content -Path (Join-Path $script:cfg '.env') -Value "CF_M1=on`n" -NoNewline
        $script:main = Join-Path $script:mtmp 'main'
        $script:linked = Join-Path $script:mtmp 'linked'
        & git init -q $script:main
        & git -C $script:main config core.hooksPath /dev/null
        & git -C $script:main -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m init
        & git -C $script:main worktree add -q -b gcvm-a $script:linked 2>$null
        # Runs the helper in a child pwsh so the string[] binds as an array; returns stdout lines.
        function script:InvokeMulti([string[]]$Specs, [string]$Root, [string]$ErrFile) {
            [System.Environment]::SetEnvironmentVariable('AGENTS_MAIN_ROOT', $Root, 'Process')
            $list = ($Specs | ForEach-Object { "'" + $_ + "'" }) -join ','
            $cmd = "& '" + $script:helper + "' -Multi @(" + $list + "); exit `$LASTEXITCODE"
            if ($ErrFile) { return @(& pwsh -NoProfile -Command $cmd 2>$ErrFile) }
            return @(& pwsh -NoProfile -Command $cmd 2>$null)
        }
    }

    AfterAll {
        & git -C $script:main worktree remove --force $script:linked 2>$null
        if (Test-Path $script:mtmp) {
            Remove-Item -Recurse -Force $script:mtmp -ErrorAction SilentlyContinue
        }
    }

    BeforeEach {
        foreach ($k in @('CF_M1', 'CF_M2', 'CF_P1')) { [System.Environment]::SetEnvironmentVariable($k, $null, 'Process') }
    }

    It 'writes the block in spec order with the count' {
        $lines = InvokeMulti @('CF_M1', 'CF_M2=%27a%0A') $script:cfg $null
        $LASTEXITCODE | Should -Be 0
        $lines | Should -Be @('@@config-block v1 begin', 'var CF_M1 on =on', 'var CF_M2 unrecognized =%27a%0A', '@@config-block v1 end 2')
    }

    It 'keeps the S14 values apart and each decodes back with UnescapeDataString' {
        $vals = @('', "'", '"', ';', '=', '%', '\', "`n", '$(x)', "日本é")
        $encs = @('', '%27', '%22', '%3B', '%3D', '%25', '%5C', '%0A', '%24%28x%29', '%E6%97%A5%E6%9C%AC%C3%A9')
        $specs = for ($i = 0; $i -lt $encs.Count; $i++) { "CF_V$i=" + $encs[$i] }
        $lines = InvokeMulti $specs $script:cfg $null
        $LASTEXITCODE | Should -Be 0
        $lines.Count | Should -Be ($encs.Count + 2)
        $lines[-1] | Should -Be "@@config-block v1 end $($encs.Count)"
        for ($i = 0; $i -lt $encs.Count; $i++) {
            $m = [regex]::Match($lines[$i + 1], '^var (CF_V\d+) [a-z]+ =(\S*)$')
            $m.Success | Should -BeTrue
            $m.Groups[1].Value | Should -Be "CF_V$i"
            [Uri]::UnescapeDataString($m.Groups[2].Value) | Should -BeExactly $vals[$i]
        }
    }

    It "rejects bad spec '<bad>' with exit 64" -TestCases @(
        @{ bad = '1ABC' }, @{ bad = 'A-B' }, @{ bad = 'A=%G1' }, @{ bad = 'A=%4' }, @{ bad = 'A=x;y' }, @{ bad = '=x' }
    ) {
        param($bad)
        $null = InvokeMulti @('CF_OK', $bad) $script:cfg $null
        $LASTEXITCODE | Should -Be 64
    }

    It 'starts Node.js exactly once for several specs' {
        # NODE_OPTIONS --require runs the counter in every node process the child pwsh starts,
        # whatever arguments the helper passes, so per-spec node calls show up as extra lines.
        $counter = Join-Path $script:mtmp 'node-starts.txt'
        $probe = Join-Path $script:mtmp 'count-node.js'
        Remove-Item $counter -ErrorAction SilentlyContinue
        Set-Content -Path $probe -Value ("require('fs').appendFileSync('" + ($counter -replace '\\', '/') + "', 'start\n');")
        $saved = $env:NODE_OPTIONS
        try {
            $env:NODE_OPTIONS = '--require ' + ($probe -replace '\\', '/')
            $lines = InvokeMulti @('CF_M1', 'CF_M2', 'CF_P1=on') $script:cfg $null
        } finally {
            if ($null -eq $saved) { Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue } else { $env:NODE_OPTIONS = $saved }
        }
        $LASTEXITCODE | Should -Be 0
        $lines[-1] | Should -Be '@@config-block v1 end 3'
        @(Get-Content $counter -ErrorAction SilentlyContinue).Count | Should -Be 1 -Because 'one node call resolves every spec'
    }

    It 'writes no #2361 warning in a linked worktree without .env' {
        $errFile = Join-Path $script:mtmp 'multi.err'
        $lines = InvokeMulti @('CF_P1=on') $script:linked $errFile
        $LASTEXITCODE | Should -Be 0
        $lines | Should -Be @('@@config-block v1 begin', 'var CF_P1 on =on', '@@config-block v1 end 1')
        (Get-Content -Raw -Path $errFile -ErrorAction SilentlyContinue) | Should -BeNullOrEmpty
    }
}
