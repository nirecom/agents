# Shared sandbox helpers for the real-child-process profile-snippet.ps1 tests:
# tests/install/main-profile-codes-subprocess.Tests.ps1 (startup auto-fetch) and
# tests/install/main-profile-codes.Tests.ps1 (codes() auto-push, fragment main-profile-codes/subprocess-push.ps1).
# Dot-source from BeforeAll after setting $script:AgentsDir.

# A mirror of the agents tree plus a private HOME. profile-snippet.ps1
# pins $env:AGENTS_MAIN_ROOT to its own parent, so a copy of the snippet
# is the only way to control which config the gate reads. No .env is
# written: a missing .env is a silent no-op in hooks/lib/load-env.js,
# which leaves the process environment as the single SESSION_SYNC source.
function New-RealSandbox {
    param([switch]$WithGitRepo)

    $root   = Join-Path $env:TEMP "profile-subproc-$(Get-Random)"
    $mirror = Join-Path $root "agents"
    $sbHome = Join-Path $root "home"
    $stubs  = Join-Path $root "stubs"
    $noNode = Join-Path $root "nonode"
    $calls  = Join-Path $root "calls"

    foreach ($d in @(
        (Join-Path $mirror "bin"), (Join-Path $mirror "hooks"),
        (Join-Path $mirror "install\win"),
        (Join-Path $sbHome ".claude"), $stubs, $noNode, $calls)) {
        New-Item -ItemType Directory -Path $d -Force | Out-Null
    }

    Copy-Item (Join-Path $script:AgentsDir "profile-snippet.ps1")   (Join-Path $mirror "profile-snippet.ps1")
    Copy-Item (Join-Path $script:AgentsDir "bin\get-config-var.ps1") (Join-Path $mirror "bin\get-config-var.ps1")
    Copy-Item (Join-Path $script:AgentsDir "bin\codes-launch.ps1") (Join-Path $mirror "bin\codes-launch.ps1")
    Copy-Item (Join-Path $script:AgentsDir "hooks\lib") (Join-Path $mirror "hooks\lib") -Recurse -Force
    # config-flag.js requires ../workflow-state/plan-step-table, and the startup
    # fetch runs bin/session-sync-engine, whose require chain reaches
    # bin/lib/session-sync and hooks/workflow-state/state-io.
    Copy-Item (Join-Path $script:AgentsDir "hooks\workflow-state") (Join-Path $mirror "hooks\workflow-state") -Recurse -Force
    Copy-Item (Join-Path $script:AgentsDir "bin\session-sync-engine") (Join-Path $mirror "bin\session-sync-engine")
    New-Item -ItemType Directory -Path (Join-Path $mirror "bin\lib") -Force | Out-Null
    Copy-Item (Join-Path $script:AgentsDir "bin\lib\session-sync") (Join-Path $mirror "bin\lib\session-sync") -Recurse -Force

    # Recording stubs — each appends one line per invocation, so both
    # "was it called" and "with which arguments" are observable.
    Set-Content -Path (Join-Path $mirror "bin\session-sync.ps1") -Value @(
        "Add-Content -Path '$calls\sync.calls' -Value ('was-called ' + (`$args -join ' '))")
    Set-Content -Path (Join-Path $mirror "bin\wait-vscode-window.ps1") -Value @(
        "Add-Content -Path '$calls\wait.calls' -Value ('was-called ' + (`$args -join ' '))")
    Set-Content -Path (Join-Path $mirror "install\win\dotfileslink.ps1") -Value '# no-op stub'
    Set-Content -Path (Join-Path $stubs "code.cmd") -Value @(
        '@echo off', "echo was-called %* >> `"$calls\code.calls`"", 'exit /b 0')
    Set-Content -Path (Join-Path $noNode "node.cmd") -Value @(
        '@echo off', 'echo node: simulated failure 1>&2', 'exit /b 127')

    $sb = @{
        Root = $root; Mirror = $mirror; Home = $sbHome; Stubs = $stubs
        NoNode = $noNode; Calls = $calls
        Projects = (Join-Path $sbHome ".claude\projects")
        GitConfig = (Join-Path $root "gitconfig"); RemoteHead = $null
    }

    Set-Content -Path $sb.GitConfig -Value @(
        '[user]', '  name = Session Sync Test', '  email = session-sync-test@example.com'
        '[init]', '  defaultBranch = main', '[commit]', '  gpgSign = false'
        '[advice]', '  detachedHead = false'
        '[maintenance]', '  auto = false', '[gc]', '  auto = 0')

    if ($WithGitRepo) { Initialize-SandboxRepo -Sandbox $sb }
    $sb
}

# Real repositories, so fetch and merge are real operations:
#   remote.git  <- seed (2 commits, second pushed after the clone)
#   ~/.claude/projects  <- clone at commit 1 (origin/main at commit 1)
# A correctly gated ON run therefore fetches (origin/main reaches the tip) and
# integrates (the tip becomes an ancestor of HEAD); a gated-off run leaves
# both untouched, which is what distinguishes "no fetch" from "fetched
# but did not merge".
function Initialize-SandboxRepo {
    param([Parameter(Mandatory)]$Sandbox)
    $prevNoSystem = $env:GIT_CONFIG_NOSYSTEM
    $prevGlobal   = $env:GIT_CONFIG_GLOBAL
    $env:GIT_CONFIG_NOSYSTEM = '1'
    $env:GIT_CONFIG_GLOBAL   = $Sandbox.GitConfig
    try {
        $remote = Join-Path $Sandbox.Root "remote.git"
        $seed   = Join-Path $Sandbox.Root "seed"
        git init --bare $remote *> $null
        git clone $remote $seed *> $null
        Set-Content -Path (Join-Path $seed "a.jsonl") -Value '{"a":1}'
        git -C $seed add -A *> $null
        git -C $seed commit -m "base" *> $null
        git -C $seed push -u origin main *> $null

        git clone $remote $Sandbox.Projects *> $null
        Remove-Item (Join-Path $Sandbox.Projects ".git\FETCH_HEAD") -Force -ErrorAction SilentlyContinue

        Set-Content -Path (Join-Path $seed "b.jsonl") -Value '{"b":2}'
        git -C $seed add -A *> $null
        git -C $seed commit -m "advance" *> $null
        git -C $seed push *> $null
        $Sandbox.RemoteHead = (git -C $seed rev-parse HEAD).Trim()
    } finally {
        if ($null -eq $prevNoSystem) { Remove-Item Env:GIT_CONFIG_NOSYSTEM -ErrorAction SilentlyContinue }
        else { $env:GIT_CONFIG_NOSYSTEM = $prevNoSystem }
        if ($null -eq $prevGlobal) { Remove-Item Env:GIT_CONFIG_GLOBAL -ErrorAction SilentlyContinue }
        else { $env:GIT_CONFIG_GLOBAL = $prevGlobal }
    }
}

# $HOME is ReadOnly+AllScope, so the child driver overrides it globally
# before dot-sourcing; that is also what a real profile load looks like.
function Invoke-ChildProfile {
    param([Parameter(Mandatory)]$Sandbox, [string]$CodesTarget, [int]$TimeoutSec = 60)

    $lines = @(
        '$ErrorActionPreference = "Continue"'
        # A run inside Claude Code inherits CLAUDECODE; with redirected output the
        # snippet would then take its CC-launched-shell skip and never fetch.
        'Remove-Item Env:CLAUDECODE -ErrorAction SilentlyContinue'
        # The engine's integration resolves the plans dir; keep it (and its state pair) in the sandbox.
        "`$env:WORKFLOW_PLANS_DIR = '$($Sandbox.Root)\plans'"
        "`$env:WORKFLOW_STATE_DIR = '$($Sandbox.Root)\state'"
        "Set-Variable -Name HOME -Value '$($Sandbox.Home)' -Scope Global -Force"
        "`$env:GIT_CONFIG_NOSYSTEM = '1'"
        "`$env:GIT_CONFIG_GLOBAL = '$($Sandbox.GitConfig)'"
        ". '$($Sandbox.Mirror)\profile-snippet.ps1'")
    if ($CodesTarget) { $lines += "codes '$CodesTarget'" }
    $driver = Join-Path $Sandbox.Root "driver.ps1"
    Set-Content -Path $driver -Value $lines

    $stdout = Join-Path $Sandbox.Root "child.out"
    $stderr = Join-Path $Sandbox.Root "child.err"
    $p = Start-Process pwsh -ArgumentList '-NoProfile', '-NonInteractive', '-File', $driver `
        -NoNewWindow -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    if (-not $p.WaitForExit($TimeoutSec * 1000)) {
        $p.Kill()
        throw "child profile load exceeded ${TimeoutSec}s"
    }
    @{ ExitCode = $p.ExitCode
       Output = ((Get-Content $stdout -Raw -ErrorAction SilentlyContinue) +
                 (Get-Content $stderr -Raw -ErrorAction SilentlyContinue)) }
}

# codes() detaches its work into a grandchild process, so the marker
# files appear asynchronously.
function Wait-ForCallFile {
    param([Parameter(Mandatory)][string]$Path, [int]$TimeoutSec = 30)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (Test-Path $Path) { return $true }
        Start-Sleep -Milliseconds 200
    }
    return $false
}

# BeforeEach / AfterEach bodies: save and restore the process env a case mutates.
function Save-SubprocTestEnv {
    $script:SavedSessionSync    = $env:SESSION_SYNC
    $script:SavedAgentsMainRoot = $env:AGENTS_MAIN_ROOT
    $script:SavedPath           = $env:PATH
    $script:Sandbox             = $null
}

function Restore-SubprocTestEnv {
    if ($null -eq $script:SavedSessionSync) { Remove-Item Env:SESSION_SYNC -ErrorAction SilentlyContinue }
    else { $env:SESSION_SYNC = $script:SavedSessionSync }
    if ($null -eq $script:SavedAgentsMainRoot) { Remove-Item Env:AGENTS_MAIN_ROOT -ErrorAction SilentlyContinue }
    else { $env:AGENTS_MAIN_ROOT = $script:SavedAgentsMainRoot }
    $env:PATH = $script:SavedPath
    if ($script:Sandbox) {
        Remove-Item -Recurse -Force $script:Sandbox.Root -ErrorAction SilentlyContinue
    }
}
