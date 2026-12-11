#Requires -Version 5.1
# Automatically commit and push working-tree changes.
#
# Usage:
#   scripts\autocommit.ps1 start [seconds]   # runs in the foreground; Ctrl+C stops it; auto-stops after 30 minutes
#   scripts\autocommit.ps1 stop
#   scripts\autocommit.ps1 restart [seconds]
#   scripts\autocommit.ps1 status
#   scripts\autocommit.ps1 logs
#   scripts\autocommit.ps1 logs --follow
#   scripts\autocommit.ps1 run [seconds]
#   scripts\autocommit.ps1 once
#
# Logs:
#   .planning/autocommit/logs/<branch-name>.log
#
# State:
#   .git/alphonse-autocommit/ (or the worktree equivalent)

param(
    [Parameter(Position = 0)]
    [string]$Command = "",

    [Parameter(Position = 1)]
    [string]$Arg1 = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$INTERVAL_DEFAULT = 30
$MAX_RUN_SECONDS = 1800

function Get-RepoRoot {
    $root = git rev-parse --show-toplevel 2>$null
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Error: not inside a Git repository."
        exit 1
    }
    return $root.Trim()
}

$ROOT = Get-RepoRoot
Set-Location $ROOT

function Get-StateDir {
    $p = git rev-parse --git-path alphonse-autocommit 2>$null
    if ($LASTEXITCODE -ne 0) { return Join-Path $ROOT ".git\alphonse-autocommit" }
    return $p.Trim()
}

$LOG_DIR   = Join-Path $ROOT ".planning\autocommit\logs"
$STATE_DIR = Get-StateDir
$PID_FILE  = Join-Path $STATE_DIR "pid"
$STOP_FILE = Join-Path $STATE_DIR "stop"
$LOCK_FILE = Join-Path $STATE_DIR "lock"

New-Item -ItemType Directory -Force -Path $LOG_DIR   | Out-Null
New-Item -ItemType Directory -Force -Path $STATE_DIR | Out-Null

function ConvertTo-BranchFileName([string]$branch) {
    $branch = $branch -replace '%', '%25'
    $branch = $branch -replace '/', '%2F'
    return $branch
}

function Get-BranchLog([string]$branch) {
    return Join-Path $LOG_DIR "$(ConvertTo-BranchFileName $branch).log"
}

function Get-CurrentBranch {
    $b = git branch --show-current 2>$null
    if ($LASTEXITCODE -ne 0) { return "" }
    return $b.Trim()
}

function Write-Log([string]$branch, [string]$message) {
    $file = Get-BranchLog $branch
    $ts   = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    Add-Content -Path $file -Value "$ts $message" -Encoding UTF8
}

function Test-Running {
    if (-not (Test-Path $PID_FILE)) { return $false }
    $pid = (Get-Content $PID_FILE -Raw).Trim()
    if ($pid -notmatch '^\d+$')    { return $false }
    try {
        $p = Get-Process -Id ([int]$pid) -ErrorAction Stop
        return $true
    } catch {
        return $false
    }
}

function Test-HasConflicts {
    $conflicts = git diff --name-only --diff-filter=U 2>$null
    return ($null -ne $conflicts -and $conflicts.Trim() -ne "")
}

function Get-CommitMessage {
    $files = git diff --cached --name-only 2>$null
    if (-not $files -or $files.Trim() -eq "") {
        return "chore(autosave): update working tree"
    }

    $fileList = $files -split "`n" | Where-Object { $_ -ne "" }

    $added    = @(git diff --cached --diff-filter=A --name-only 2>$null | Where-Object { $_ -ne "" }).Count
    $modified = @(git diff --cached --diff-filter=M --name-only 2>$null | Where-Object { $_ -ne "" }).Count
    $deleted  = @(git diff --cached --diff-filter=D --name-only 2>$null | Where-Object { $_ -ne "" }).Count
    $renamed  = @(git diff --cached --diff-filter=R --name-only 2>$null | Where-Object { $_ -ne "" }).Count

    $type = "chore"
    if ($fileList | Where-Object { $_ -match '(^|/)(\.github/workflows|\.gitlab-ci|ci)(/|$)|(^|/)[^/]*ci[^/]*\.ya?ml$' }) {
        $type = "ci"
    } elseif ($fileList | Where-Object { $_ -match '(^|/)(tests?|__tests__|spec)(/|$)|(^|/).*\.(test|spec)\.[^./]+$' }) {
        $type = "test"
    } elseif ($fileList | Where-Object { $_ -match '(^|/)(docs|doc)(/|$)|\.mdx?$|(^|/)(README|CHANGELOG|LICENSE)(\..*)?$' }) {
        $type = "docs"
    }

    $action = "update"
    if ($added -gt 0 -and $modified -eq 0 -and $deleted -eq 0 -and $renamed -eq 0) {
        $action = "add"
    } elseif ($deleted -gt 0 -and $added -eq 0 -and $modified -eq 0 -and $renamed -eq 0) {
        $action = "remove"
    } elseif ($renamed -gt 0 -and $added -eq 0 -and $modified -eq 0 -and $deleted -eq 0) {
        $action = "rename"
    }

    $count = $fileList.Count
    $areas = ($fileList | ForEach-Object {
        $parts = $_ -split "/"
        if ($parts.Count -gt 1) { $parts[-2] } else { "root" }
    } | Sort-Object -Unique).Count

    if ($count -eq 1) {
        $file   = $fileList[0]
        $base   = [System.IO.Path]::GetFileNameWithoutExtension($file)
        $base   = $base -replace '\.(test|spec)$', ''
        $dir    = [System.IO.Path]::GetDirectoryName($file) -replace '\\', '/'
        if ($dir -eq "" -or $dir -eq ".") {
            $subject = "$action $base"
        } else {
            $parent = Split-Path $dir -Leaf
            if ($base -eq $parent -or $base -eq "index") {
                $subject = "$action $parent"
            } else {
                $subject = "$action $parent $base"
            }
        }
    } else {
        $scope = ($fileList | ForEach-Object {
            $parts = $_ -split "/"
            if ($parts.Count -gt 1) { $parts[-2] } else { "root" }
        } | Group-Object | Sort-Object Count -Descending | Select-Object -First 1).Name
        if (-not $scope) { $scope = "project" }
        if ($areas -eq 1) {
            $subject = "$action $scope files"
        } else {
            $subject = "$action $count files across $areas areas"
        }
    }

    $subject = $subject.ToLower() -replace '[^a-z0-9 _-]', ' ' -replace '\s+', ' '
    $subject = $subject.Trim().TrimEnd('.')
    if (-not $subject) { $subject = "$action files" }

    $prefix = "$type(autosave): "
    $msg    = "$prefix$subject"
    if ($msg.Length -gt 100) {
        $msg = $msg.Substring(0, 100) -replace '\s+\S+$', ''
    }

    return $msg
}

function Push-Changes([string]$branch) {
    $logFile = Get-BranchLog $branch
    git remote get-url origin 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Log $branch "PUSH FAILED: origin remote not configured"
        return $false
    }

    $upstream = git rev-parse --abbrev-ref '@{upstream}' 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $upstream -or $upstream.Trim() -eq "") {
        git push -u origin $branch >> $logFile 2>&1
        if ($LASTEXITCODE -eq 0) {
            Write-Log $branch "Pushed $branch and configured upstream"
            return $true
        } else {
            Write-Log $branch "PUSH FAILED: origin/$branch"
            return $false
        }
    }

    $ahead = (git rev-list --count '@{upstream}..HEAD' 2>$null).Trim()
    if (-not $ahead) { $ahead = "0" }

    if ([int]$ahead -gt 0) {
        git push >> $logFile 2>&1
        if ($LASTEXITCODE -eq 0) {
            Write-Log $branch "Pushed $branch ($ahead commits)"
        } else {
            Write-Log $branch "PUSH FAILED: $upstream"
            return $false
        }
    }
    return $true
}

function Invoke-CommitChanges([string]$branch) {
    if (Test-HasConflicts) {
        Write-Log $branch "SKIPPED: unresolved merge conflicts"
        return $false
    }

    $status = git status --porcelain 2>$null
    if ($status -and $status.Trim() -ne "") {
        git add . 2>$null
        if ($LASTEXITCODE -ne 0) {
            Write-Log $branch "STAGING FAILED"
            return $false
        }

        $cached = git diff --cached --quiet 2>$null
        if ($LASTEXITCODE -ne 0) {
            $message = Get-CommitMessage
            git commit -q -m $message 2>$null
            if ($LASTEXITCODE -eq 0) {
                $oneline = git log -1 --oneline 2>$null
                Write-Log $branch "Committed: $oneline"
            } else {
                Write-Log $branch "COMMIT FAILED"
                return $false
            }
        }
    }
    return $true
}

function Invoke-Cycle {
    $branch = Get-CurrentBranch
    if (-not $branch) {
        Write-Log "detached-HEAD" "SKIPPED: detached HEAD"
        return $false
    }
    if (Test-HasConflicts) {
        Write-Log $branch "SKIPPED: unresolved merge conflicts"
        return $false
    }
    if (-not (Invoke-CommitChanges $branch)) { return $false }
    return Push-Changes $branch
}

function Invoke-AcquireLock {
    # New-Item fails atomically if the file exists, giving us a lightweight lock.
    try {
        $null = New-Item -ItemType File -Path $LOCK_FILE -ErrorAction Stop
        return $true
    } catch {
        return $false
    }
}

function Invoke-ReleaseLock {
    Remove-Item -Path $LOCK_FILE -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $PID_FILE  -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $STOP_FILE -Force -ErrorAction SilentlyContinue
}

function Invoke-Run([int]$interval) {
    if ($interval -lt 1) {
        Write-Error "Error: interval must be a positive number of seconds."
        exit 1
    }

    if (-not (Invoke-AcquireLock)) {
        Write-Error "Error: autocommit is already running or a stale lock exists."
        exit 1
    }

    $currentPid = $PID
    Set-Content -Path $PID_FILE -Value $currentPid -Encoding UTF8

    $branch = Get-CurrentBranch
    if (-not $branch) {
        Write-Error "Error: cannot run autocommit from detached HEAD."
        Invoke-ReleaseLock
        exit 1
    }

    Write-Log $branch "Autocommit started (pid $currentPid, interval ${interval}s)"

    $deadline = (Get-Date).AddSeconds($MAX_RUN_SECONDS)
    $warned   = $false
    $timedOut = $false

    try {
        while (-not (Test-Path $STOP_FILE)) {
            Start-Sleep -Seconds $interval

            if (Test-Path $STOP_FILE) { break }

            $now = Get-Date
            if ($now -ge $deadline) {
                $timedOut = $true
                break
            }

            if (-not $warned -and $now -ge $deadline.AddSeconds(-300)) {
                $warned = $true
                Write-Log $branch "5 minutes left before auto-stop. Run autocommit.ps1 start to continue after it stops."
                Write-Warning "5 minutes left before autocommit auto-stops. Run scripts\autocommit.ps1 start to continue."
            }

            Invoke-Cycle | Out-Null
        }
    } finally {
        if ($timedOut) {
            $msg = "Autocommit auto-stopped after 30 minutes. Run scripts\autocommit.ps1 start to continue."
            Write-Host $msg
            Write-Log $branch $msg
        } else {
            Write-Log $branch "Autocommit process stopped"
        }
        Invoke-ReleaseLock
    }
}

function Invoke-Start([int]$interval) {
    if (Test-Running) {
        $pid = (Get-Content $PID_FILE -Raw).Trim()
        Write-Host "Autocommit already running (pid $pid)"
        return
    }

    Remove-Item -Path $STOP_FILE -Force -ErrorAction SilentlyContinue

    Write-Host "Autocommit running every ${interval}s in this terminal. Ctrl+C stops it; auto-stops after 30 minutes."
    Write-Host "Logs: $LOG_DIR"
    Invoke-Run $interval
}

function Invoke-Stop {
    if (-not (Test-Running)) {
        Write-Host "Autocommit is not running"
        Remove-Item -Path $PID_FILE  -Force -ErrorAction SilentlyContinue
        Remove-Item -Path $STOP_FILE -Force -ErrorAction SilentlyContinue
        return
    }

    $pid = (Get-Content $PID_FILE -Raw).Trim()
    Set-Content -Path $STOP_FILE -Value "" -Encoding UTF8
    Write-Host "Stopping autocommit (pid $pid)..."

    for ($i = 0; $i -lt 60; $i++) {
        try {
            Get-Process -Id ([int]$pid) -ErrorAction Stop | Out-Null
        } catch {
            Write-Host "Autocommit stopped"
            return
        }
        Start-Sleep -Seconds 1
    }

    Write-Host "Autocommit is still stopping. No force kill was performed."
}

function Invoke-Status {
    if (Test-Running) {
        $pid = (Get-Content $PID_FILE -Raw).Trim()
        Write-Host "Autocommit running (pid $pid)"
    } else {
        Write-Host "Autocommit stopped"
    }

    Write-Host "Repository: $ROOT"
    Write-Host "Logs: $LOG_DIR"

    $branch = Get-CurrentBranch
    if ($branch) { Write-Host "Current branch: $branch" }

    if ($branch) {
        $logFile = Get-BranchLog $branch
        if (Test-Path $logFile) {
            Write-Host ""
            Write-Host "Recent log:"
            Get-Content $logFile -Tail 10
        }
    }
}

function Invoke-Logs([string]$flag) {
    $branch = Get-CurrentBranch
    if (-not $branch) {
        Write-Error "Error: cannot determine current branch."
        exit 1
    }

    $logFile = Get-BranchLog $branch
    if (-not (Test-Path $logFile)) {
        Write-Host "No log exists for branch: $branch"
        return
    }

    if ($flag -eq "--follow") {
        Get-Content $logFile -Wait
    } else {
        Get-Content $logFile
    }
}

function Invoke-Once {
    $branch = Get-CurrentBranch
    if (-not $branch) {
        Write-Error "Error: cannot run from detached HEAD."
        exit 1
    }
    Write-Log $branch "Running one autocommit cycle"
    Invoke-Cycle | Out-Null
}

$interval = $INTERVAL_DEFAULT
if ($Arg1 -match '^\d+$') { $interval = [int]$Arg1 }

switch ($Command) {
    "start"   { Invoke-Start $interval }
    "stop"    { Invoke-Stop }
    "restart" { Invoke-Stop; Invoke-Start $interval }
    "status"  { Invoke-Status }
    "logs"    { Invoke-Logs $Arg1 }
    "run"     { Invoke-Run $interval }
    "once"    { Invoke-Once }
    default {
        Write-Host "Usage: scripts\autocommit.ps1 {start [seconds]|stop|restart [seconds]|status|logs [--follow]|once}"
        exit 1
    }
}
