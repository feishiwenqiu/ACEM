# Run all checks. Default = no sound, no GPU work: unit tests + MCP stdio smoke (no speak).
#   -Full : also real synthesis + playback (Slice 1 E2E), MCP smoke with speak, and the offline check.
param([switch]$Full)
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$env:PYTHONIOENCODING = 'utf-8'
$py = '.venv\Scripts\python.exe'
$fail = 0
Write-Host '== unit tests'; & $py -m pytest -q; if ($LASTEXITCODE) { $fail++ }
if ($Full) {
    Write-Host '== Slice 1 E2E (plays audio)'; & $py scripts\slice1_e2e.py; if ($LASTEXITCODE) { $fail++ }
    Write-Host '== MCP stdio smoke (plays audio)'; & $py scripts\mcp_smoke.py; if ($LASTEXITCODE) { $fail++ }
    Write-Host '== offline synthesis check'; powershell -NoProfile -ExecutionPolicy Bypass -File scripts\offline_check.ps1
} else {
    Write-Host '== MCP stdio smoke (no audio)'; & $py scripts\mcp_smoke.py --no-speak; if ($LASTEXITCODE) { $fail++ }
}
if ($fail) { Write-Host "FAILED: $fail check group(s)" -ForegroundColor Red; exit 1 }
Write-Host 'ALL CHECKS PASSED' -ForegroundColor Green
