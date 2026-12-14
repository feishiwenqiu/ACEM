# Register claude-lady in Claude Desktop (backs up the config, merges only mcpServers.claude-lady).
#   powershell -ExecutionPolicy Bypass -File scripts\install_mcp.ps1 [-Uninstall] [-DryRun]
param([switch]$Uninstall, [switch]$DryRun)
$root = Split-Path -Parent $PSScriptRoot
$py = Join-Path $root '.venv\Scripts\python.exe'
$argsList = @((Join-Path $root 'scripts\install_mcp.py'))
if ($Uninstall) { $argsList += '--uninstall' }
if ($DryRun) { $argsList += '--dry-run' }
$env:PYTHONIOENCODING = 'utf-8'
& $py @argsList
exit $LASTEXITCODE
