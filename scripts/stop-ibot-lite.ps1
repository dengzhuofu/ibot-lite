# Stop iBot Lite processes (ASCII-safe PowerShell)
param(
    [int]$Port = 6173
)
$Root = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $Root 'logs'

function Stop-ProcessTree([int]$TargetPid) {
    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $TargetPid" -ErrorAction SilentlyContinue
    foreach ($c in $children) {
        Stop-ProcessTree -TargetPid ([int]$c.ProcessId)
    }
    Stop-Process -Id $TargetPid -Force -ErrorAction SilentlyContinue
}

foreach ($name in @('backend', 'frontend')) {
    $pidFile = Join-Path $LogDir "$name.pid"
    if (Test-Path $pidFile) {
        $procId = (Get-Content $pidFile -Raw).Trim()
        if ($procId -match '^\d+$') {
            Stop-ProcessTree -TargetPid ([int]$procId)
            Write-Host "[iBot Lite] Stopped $name (PID=$procId)"
        }
        Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
    }
}

# Also stop any lingering listener on the backend port (e.g. uv venv child python.exe)
$listeners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
foreach ($lpid in $listeners) {
    if ($lpid -and $lpid -gt 0) {
        Stop-ProcessTree -TargetPid ([int]$lpid)
        Write-Host "[iBot Lite] Stopped listener on port $Port (PID=$lpid)"
    }
}
