# Fake home, state dir, PATH and checkout for the #3383 / #3228 Pester files; dot-source after fake-scheduler.ps1.
# The checkout holds guarded copies of the scripts under test and a stand-in bin/cron-jobs that only answers resolve-bash.

$global:CronSandboxEnv ='USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'AGENTS_STATE_DIR', 'AGENTS_MAIN_ROOT', 'PATH', 'CRON_JOBS_NODE',
    'CRON_JOBS_BASH', 'CRON_JOBS_SCHEDULE', 'CRON_JOBS_RUN_ID', 'AGENTS_BASH_PATH', 'FNM_DIR', 'FNM_MULTISHELL_PATH', 'CLAUDE_CODE_SESSION_ID'

# Enter-CronSandbox <root> - re-points the home, state and tool lookups below <root>; pair with Exit-CronSandbox.
# PATH keeps only stubs and the OS dir: a stub node, pwsh or powershell records its start and exits 99.
function global:Enter-CronSandbox([string]$Root) {
    $box = @{ Root = $Root; Home = Join-Path $Root 'home'; State = Join-Path $Root 'state'; Tree = Join-Path $Root 'main checkout'
        ToolLog = Join-Path $Root 'tool-started.txt'; Saved = @{}; SavedHome = $HOME; SavedProviderHome = (Get-PSProvider FileSystem).Home }
    foreach ($n in $global:CronSandboxEnv) { $box.Saved[$n] = [Environment]::GetEnvironmentVariable($n) }
    $box.Node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
    # A shell started by fnm answers with a per-shell link; the real file outlives it.
    $box.Node = [string](& $box.Node -p 'process.execPath')
    # The registration script only checks and records the bash path, so a plain file stands in for it.
    $box.Bash = Join-Path $Root 'git tools' 'bash.exe'
    $stub = Join-Path $Root 'stub'
    New-Item -ItemType Directory -Path $box.Home, $box.State, $box.Tree, $stub, (Split-Path -Parent $box.Bash) -Force | Out-Null
    Set-Content -LiteralPath $box.Bash -Value ''
    foreach ($n in 'node', 'pwsh', 'powershell') {
        Set-Content -LiteralPath (Join-Path $stub "$n.cmd") -Value "@echo $n>>`"$($box.ToolLog)`"`r`n@exit /b 99"
    }
    $global:CronSandbox = $box
    foreach ($n in $global:CronSandboxEnv) { [Environment]::SetEnvironmentVariable($n, $null) }
    $env:USERPROFILE = $box.Home
    $env:HOME = $box.Home
    $env:HOMEDRIVE = Split-Path -Qualifier $box.Home
    $env:HOMEPATH = Split-Path -NoQualifier $box.Home
    $env:AGENTS_STATE_DIR = $box.State
    $env:PATH = $stub + [System.IO.Path]::PathSeparator + (Join-Path $env:SystemRoot 'System32')
    # PowerShell fixes $HOME and `~` at start, so the variables above alone would leave them on the real home.
    Set-Variable -Name HOME -Value $box.Home -Scope Global -Force
    (Get-PSProvider FileSystem).Home = $box.Home
}

# Reset-CronSandbox - an empty fake home and state dir, and no tool started yet; call from BeforeEach.
function global:Reset-CronSandbox {
    $box = $global:CronSandbox
    foreach ($d in (Join-Path $box.Home '.agents'), $box.State, $box.ToolLog) {
        if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force }
    }
    New-Item -ItemType Directory -Path $box.State -Force | Out-Null
    $env:AGENTS_STATE_DIR = $box.State
    foreach ($n in 'CRON_JOBS_NODE', 'CRON_JOBS_BASH', 'FNM_DIR', 'FNM_MULTISHELL_PATH') { [Environment]::SetEnvironmentVariable($n, $null) }
}

function global:Exit-CronSandbox {
    $box = $global:CronSandbox
    if ($null -eq $box) { return }
    foreach ($n in $box.Saved.Keys) { [Environment]::SetEnvironmentVariable($n, $box.Saved[$n]) }
    Set-Variable -Name HOME -Value $box.SavedHome -Scope Global -Force
    (Get-PSProvider FileSystem).Home = $box.SavedProviderHome
    Remove-Variable -Name CronSandbox -Scope Global
    Remove-Item -LiteralPath $box.Root -Recurse -Force -ErrorAction SilentlyContinue
}

# New-CronSandboxTree <checkout> <dir> [-Uninstall] [-ChildDir <dir>] - throws `not implemented: <path>` when a source is missing.
function global:New-CronSandboxTree([string]$Checkout, [string]$Dir, [switch]$Uninstall, [string]$ChildDir = '') {
    New-Item -ItemType Directory -Path (Join-Path $Dir 'bin'), (Join-Path $Dir 'install' 'win') -Force | Out-Null
    foreach ($sub in 'lib', 'cron-jobs-schedule') {
        $from = Join-Path $Checkout 'install' 'win' $sub
        foreach ($f in @(Get-ChildItem -LiteralPath $from -Filter '*.ps1' -File -ErrorAction SilentlyContinue)) {
            $to = Join-Path $Dir 'install' 'win' $sub $f.Name
            Copy-CronGuarded $f.FullName $to
            # The call above only checks the source: a dot-sourced part runs inside a guarded script, so it needs no guard.
            Copy-Item -LiteralPath $f.FullName -Destination $to -Force
        }
    }
    Copy-CronGuarded (Join-Path $Checkout 'install' 'win' 'cron-jobs-schedule.ps1') (Join-Path $Dir 'install' 'win' 'cron-jobs-schedule.ps1') $ChildDir
    if ($Uninstall) {
        Copy-CronGuarded (Join-Path $Checkout 'uninstall.ps1') (Join-Path $Dir 'uninstall.ps1')
        $list = Join-Path $Checkout 'install' 'uninstall-leftovers.txt'
        if (-not (Test-Path -LiteralPath $list)) { throw "not implemented: $list" }
        Copy-Item -LiteralPath $list -Destination (Join-Path $Dir 'install')
    }
    Set-Content -LiteralPath (Join-Path $Dir 'bin' 'cron-jobs') -Value @'
const fs = require("fs");
const b = process.env.CRON_JOBS_BASH || "";
if (process.argv[2] !== "resolve-bash") { console.error("fixture: only resolve-bash is answered"); process.exit(97); }
if (!b || !fs.existsSync(b)) { console.error("CRON_JOBS_BASH '" + b + "' does not exist"); process.exit(1); }
console.log(b);
'@
}

# Invoke-CronScript <file> [args] - runs a guarded copy in this process, under the mocks; a hashtable passes named
# parameters. A throw counts as exit 1, as `pwsh -File` reports it. Text is every stream, joined.
function global:Invoke-CronScript([string]$File, $Arguments = @()) {
    if (-not (Test-Path -LiteralPath $File)) { throw "not implemented: $File" }
    Assert-CronFakeActive
    $global:LASTEXITCODE = 0
    $threw = $false
    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    $lines = [System.Collections.Generic.List[string]]::new()
    try { & $File @Arguments *>&1 | ForEach-Object { $lines.Add("$_") } } catch { $threw = $true; $lines.Add("$_") }
    [pscustomobject]@{ Code = if ($threw) { 1 } else { $global:LASTEXITCODE }; Lines = $lines.ToArray(); Text = $lines -join "`n"; Seconds = $watch.Elapsed.TotalSeconds }
}

function global:Write-CronSandboxFile([string]$Path, [string]$Text) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $Path) -Force | Out-Null
    [System.IO.File]::WriteAllText($Path, $Text)
}

# Get-CronSandboxMarker - the new and the old marker in each of the two log dirs.
function global:Get-CronSandboxMarker {
    foreach ($d in $global:CronSandbox.State, (Join-Path $global:CronSandbox.Home '.agents')) {
        foreach ($f in 'cron-jobs-install.json', 'nightly-install.json') { Join-Path $d 'logs' $f }
    }
}

# Get-CronSandboxPcFile <relative path> - a file of ~/.agents/cron-jobs in the fake home.
function global:Get-CronSandboxPcFile([string]$Rel) { Join-Path $global:CronSandbox.Home '.agents' 'cron-jobs' $Rel }

function global:Write-CronSandboxMark { Write-CronSandboxFile (Get-CronSandboxPcFile 'uninstalled.json') '{"v":1,"at":"2026-01-02T03:04:05.000Z"}' }
