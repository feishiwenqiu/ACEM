# Claude Lady V0.1 — reproducible setup (Windows 11, uv). Everything stays under the project folder + F:\AIRag\.cache.
# Downloads (ask the owner first): CosyVoice source (pinned commit), Matcha-TTS (pinned zip), Fun-CosyVoice3-0.5B (~8 GB),
# wetext zh/en TN resources, Python wheels. -Rocm additionally downloads AMD ROCm 7.2.1 PyTorch wheels (~2.1 GB).
# Never installs drivers or changes system settings.
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 [-Rocm] [-SkipModel]
param([switch]$Rocm, [switch]$SkipModel, [string]$Mirror = 'https://mirrors.aliyun.com/pypi/simple/')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$env:UV_PYTHON = '3.12'                 # this machine sets UV_PYTHON=3.13 globally; the project needs 3.12
$env:UV_DEFAULT_INDEX = $Mirror; $env:UV_HTTP_TIMEOUT = '300'
if (-not $env:UV_CACHE_DIR) { $env:UV_CACHE_DIR = Join-Path (Split-Path $root) '.cache\uv' }
$CosyCommit = '06becc8476ae40d1cb9afe8143e7311e650a301c'
$MatchaCommit = 'dd9105b34bf2be2230f4aa1e4769fb586a3c824e'

Write-Host '== 1/5 MCP venv'; Set-Location $root; uv sync

Write-Host '== 2/5 CosyVoice source (pinned)'
$vendor = Join-Path $root 'worker\vendor'; New-Item -ItemType Directory -Force $vendor | Out-Null
$cosy = Join-Path $vendor 'CosyVoice'
if (-not (Test-Path "$cosy\.git")) { git clone https://github.com/FunAudioLLM/CosyVoice.git $cosy }
git -C $cosy fetch --depth 1 origin $CosyCommit 2>$null; git -C $cosy checkout -q $CosyCommit
$matcha = Join-Path $cosy 'third_party\Matcha-TTS'
if (-not (Test-Path "$matcha\matcha")) {
    $zip = Join-Path $env:TEMP 'matcha.zip'; $x = Join-Path $env:TEMP 'matcha-x'
    curl.exe -L --retry 5 -o $zip "https://codeload.github.com/shivammehta25/Matcha-TTS/zip/$MatchaCommit"
    Expand-Archive $zip -DestinationPath $x -Force
    if (Test-Path $matcha) { Remove-Item $matcha -Recurse -Force }
    Move-Item (Get-ChildItem $x -Directory | Select-Object -First 1).FullName $matcha
}

Write-Host '== 3/5 worker venv (CPU torch, locked)'
Set-Location (Join-Path $root 'worker')
if (-not (Test-Path '.venv\Scripts\python.exe')) { uv venv .venv --python 3.12 }
uv pip sync --python .venv\Scripts\python.exe requirements.lock

if ($Rocm) {
    Write-Host '== 3b/5 worker venv (AMD ROCm 7.2.1, Windows, RX 7000/9000; driver >= 26.2.2)'
    $d = Join-Path (Split-Path $root) '.cache\dl\rocm'; New-Item -ItemType Directory -Force $d | Out-Null
    $base = 'https://repo.radeon.com/rocm/windows/rocm-rel-7.2.1/'
    $files = 'rocm_sdk_core-7.2.1-py3-none-win_amd64.whl', 'rocm_sdk_devel-7.2.1-py3-none-win_amd64.whl',
             'rocm_sdk_libraries_custom-7.2.1-py3-none-win_amd64.whl', 'rocm-7.2.1.tar.gz',
             'torch-2.9.1%2Brocm7.2.1-cp312-cp312-win_amd64.whl', 'torchaudio-2.9.1%2Brocm7.2.1-cp312-cp312-win_amd64.whl'
    $local = foreach ($f in $files) { $o = Join-Path $d ([uri]::UnescapeDataString($f)); curl.exe -L -sS -C - --retry 5 -o $o "$base$f"; $o }
    if (-not (Test-Path '.venv-rocm\Scripts\python.exe')) { uv venv .venv-rocm --python 3.12 }
    uv pip install --python .venv-rocm\Scripts\python.exe @local
    $lock = Join-Path $env:TEMP 'lady-lock-rocm.txt'
    Get-Content requirements.lock | Where-Object { $_ -notmatch '^(torch|torchaudio)==' } | Set-Content $lock -Encoding utf8
    uv pip install --python .venv-rocm\Scripts\python.exe -r $lock
    .venv-rocm\Scripts\python.exe -c "import torch; print('ROCm GPU:', torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else '-')"
}

if (-not $SkipModel) {
    Write-Host '== 4/5 model + wetext (ModelScope; one file at a time to avoid rate limits)'
    $env:MODELSCOPE_CACHE = Join-Path $root 'data\cache\modelscope'
    .venv\Scripts\python.exe -c "from modelscope import snapshot_download; snapshot_download('FunAudioLLM/Fun-CosyVoice3-0.5B-2512', local_dir=r'$root\data\models\Fun-CosyVoice3-0.5B')"
    $py = @"
import os, time
from modelscope.hub.file_download import model_file_download
dst = r'$root\data\models\wetext'
for f in [f'{l}/tn/{n}' for l in ('zh','en') for n in ('tagger.fst','verbalizer.fst','verbalizer_remove_erhua.fst')]:
    if os.path.exists(os.path.join(dst, f)): continue
    for i in range(6):
        try: model_file_download('pengzhendong/wetext', f, local_dir=dst); break
        except Exception as e: print('retry', f, e); time.sleep(20 * (i + 1))
"@
    $py | .venv\Scripts\python.exe -
}

Write-Host '== 5/5 config'
Set-Location $root
if (-not (Test-Path 'config\config.toml')) { Copy-Item 'config\config.example.toml' 'config\config.toml' }
if ($Rocm) { (Get-Content config\config.toml) -replace '^worker_python = .*$', 'worker_python = "worker/.venv-rocm/Scripts/python.exe"' | Set-Content config\config.toml -Encoding utf8 }
Write-Host 'Done. Next: scripts\run_checks.ps1, then scripts\install_mcp.ps1'
