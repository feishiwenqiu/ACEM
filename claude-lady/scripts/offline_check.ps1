# Verify the TTS worker synthesizes without network access:
#  - dead proxy + offline flags make any HTTP attempt fail fast,
#  - every 200 ms we record non-loopback TCP connections owned by the worker process.
# Usage: powershell -File scripts\offline_check.ps1 [-Python worker\.venv-rocm\Scripts\python.exe]
param([string]$Python = "worker\.venv-rocm\Scripts\python.exe")
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$env:HTTP_PROXY = 'http://127.0.0.1:9'; $env:HTTPS_PROXY = 'http://127.0.0.1:9'; $env:NO_PROXY = ''
$env:HF_HUB_OFFLINE = '1'; $env:TRANSFORMERS_OFFLINE = '1'; $env:MODELSCOPE_OFFLINE = '1'; $env:PYTHONIOENCODING = 'utf-8'
$out = Join-Path $root 'data\outputs\offline_check.wav'
$p = Start-Process -FilePath (Join-Path $root $Python) -ArgumentList @('worker\app.py', '--selftest', $out, '主人，这句话是在离线条件下合成的。') `
    -NoNewWindow -PassThru -RedirectStandardOutput (Join-Path $root 'data\logs\offline_check.out') -RedirectStandardError (Join-Path $root 'data\logs\offline_check.err')
$remote = @{}
while (-not $p.HasExited) {
    Get-NetTCPConnection -OwningProcess $p.Id -ErrorAction SilentlyContinue |
        Where-Object { $_.RemoteAddress -notin @('127.0.0.1', '::1', '0.0.0.0', '::') } |
        ForEach-Object { $remote["$($_.RemoteAddress):$($_.RemotePort)"] = $_.State }
    Start-Sleep -Milliseconds 200
}
$result = Get-Content (Join-Path $root 'data\logs\offline_check.out') | Select-String '^\{' | Select-Object -Last 1
[pscustomobject]@{
    exit_code          = $p.ExitCode
    external_tcp_conns = if ($remote.Count) { ($remote.Keys -join ', ') } else { 'none' }
    result             = "$result"
} | Format-List
