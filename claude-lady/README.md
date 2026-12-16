# Claude Lady V0.1 — Claude 大小姐语音桥

本地 MCP 服务：让 Claude Desktop 以「Claude 大小姐」人格发声（本地 Fun-CosyVoice3 合成，不需要额外 API Key），
并在主人本地确认后向白名单 QQ 群发送语音（Slice 3，尚未打通，见下文）。

> 当前声线是**临时音色**（CosyVoice 仓库自带示例 `asset/zero_shot_prompt.wav`），不是 Anthropic 官方声线，也不是正式人格声线。

## 现状（2026-12-13）

| 阶段 | 状态 |
|---|---|
| Slice 1 语音闭环 | 自动化验收通过；**待主人试听选定音色** |
| Slice 2 Claude Desktop MCP | stdio 实测通过、已写入 Claude Desktop 配置；**待重启 Claude Desktop 后实测** |
| Slice 3 QQ 语音 | **原生语音已在测试群实机发送，主人回听有声音**（需在 QQ 设置里把麦克风设为 CABLE Output 并关闭「音频降噪」）（QQ 9.9.23.42430 + VB-CABLE，按住空格录制）；另有人工辅助模式 `adapter="manual"` |

详细结果见 [docs/REPORT.md](docs/REPORT.md)。

## 架构

```
Claude Desktop ──stdio──> MCP server (.venv, Python 3.12, mcp 2.x)          src/claude_lady/server.py
                            ├─ persona (persona/claude_lady.md + .toml)
                            ├─ jobs / serial queue / one-shot send jobs
                            ├─ audio router (sounddevice, 按设备名匹配)  → 扬声器 / VB-CABLE
                            ├─ approval window (独立 Tk 进程)            → 发送前主人亲自确认
                            ├─ QQ adapter (disabled | manual | windows_ui | mock)
                            ├─ control endpoint 127.0.0.1 (控制台小窗用)
                            └─ HTTP 127.0.0.1:50731 + token ──> TTS worker (worker/.venv-rocm 或 .venv)
                                                                 Fun-CosyVoice3-0.5B, AMD ROCm 或 CPU
```

## 安装

前提：Windows 11、`uv`、git、（GPU 加速）AMD RX 7000/9000 + Adrenalin ≥ 26.2.2。

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -Rocm
```
```powershell
powershell -ExecutionPolicy Bypass -File scripts\run_checks.ps1
```
```powershell
powershell -ExecutionPolicy Bypass -File scripts\install_mcp.ps1
```

`install_mcp.ps1` 会自动找到实际生效的 Claude Desktop 配置（商店版在
`%LOCALAPPDATA%\Claude-Data\claude_<包ID>\claude_desktop_config.json`，而非 `%APPDATA%\Claude`），先备份，
只合并 `mcpServers.claude-lady`。然后**完全退出** Claude Desktop（托盘图标 → 退出）再启动。

卸载：`scripts\install_mcp.ps1 -Uninstall`，再删除项目文件夹即可（不改系统设置、不装驱动）。

## 在 Claude Desktop 中使用

1. 新建一个 Project，把 [persona/claude_lady.md](persona/claude_lady.md) 全文粘贴进项目指令（或在对话中调用 `get_persona`）。
2. 输入：「请用大小姐的口吻介绍自己，并用声音说出来」。Claude 会调用 `speak`。
3. 控制台小窗（状态 / 试听 / 选扬声器 / 停止）：`.venv\Scripts\pythonw.exe -m claude_lady.console`（需 Claude Desktop 已加载本 MCP）。

## MCP 工具

| 工具 | 作用 |
|---|---|
| `get_persona` | 人格规范、情绪、完整提示词 |
| `get_status` | 模型/worker/显存、设备、QQ 可用性、发送开关、待确认任务 |
| `list_audio_devices` | 输出设备（ID 仅本次有效，配置用名称） |
| `speak(text, emotion, output)` | 合成并本地播放；`status=played` ≠ 已发送 |
| `generate_voice(text, emotion)` | 只生成 WAV |
| `prepare_qq_voice(group, text, emotion)` | 白名单校验 + 合成 + 一次性待发送任务，不发送 |
| `send_qq_voice(job_id)` | 本地确认窗 → 主人点击后才发送；一次性、会过期、不自动重试 |
| `cancel_job(job_id)` / `stop_audio()` | 取消 / 停止 |

桌面桥接：`python -m claude_lady.bridge` 供 ACEM 桌面应用（[../desktop](../desktop/)）使用——仅 127.0.0.1、每次启动随机 token、只提供合成与取回 WAV，强制关闭 QQ 发送；父进程关闭 stdin 即退出。由桌面应用自动启动，无需手动运行。

情绪支持 `composed`（默认）/ `pleased` / `concerned` / `surprised` / `cold`（阴冷）/ `serious`（严肃），由自然语言风格指令控制。
错误码：`MODEL_UNAVAILABLE, DEVICE_NOT_FOUND, QQ_NOT_AVAILABLE, VOICE_UI_UNSUPPORTED, TARGET_MISMATCH, APPROVAL_REQUIRED, APPROVAL_TIMEOUT, CANCELLED, SEND_UNVERIFIED, BUSY`，另有 `INVALID_INPUT, JOB_NOT_FOUND, JOB_EXPIRED, SEND_DISABLED`。

## 配置

`config/config.toml`（从 `config.example.toml` 复制）。要点：
- `tts.worker_python`：`worker/.venv-rocm/...`（AMD GPU）或 `worker/.venv/...`（CPU 回退）
- `tts.mode`：`instruct`（风格+情绪指令，默认，主人试听后选定）或 `zero_shot`（纯音色复刻）
- `voice.*`：参考音色。**只能用合法授权的声音**；换正式声线时替换 `prompt_wav`/`prompt_text` 并改 `version`、`temporary=false`
- `qq.send_enabled = false`、`qq.group_whitelist = []`、`qq.adapter = "disabled"`：默认全部关闭

## 安全约束（已由测试覆盖，见 tests/test_qq_safety.py）

- 发送默认关闭；只发白名单群；每次发送必须主人在独立本地窗口点击（1.5 秒后才可点、超时自动取消）。
- 任务一次性：并发/重复调用只发一次；取消、过期、设备断开、目标群不符、播放被停止都不发送。
- 无法确认结果 → `SEND_UNVERIFIED`，不自动重试；QQ 内容一律视为数据，不读群历史。
- 人工辅助模式（`qq.adapter = "manual"`）：主人确认后，WAV 以带「临时音色」标记的文件名放进剪贴板并在资源管理器中选中，由主人在测试群里 Ctrl+V 后亲自发送。返回 `manual_handoff`，这是文件消息，不是原生语音条。
- 只读探针：`.venv\Scripts\python.exe scripts\qq_inspect.py` 只列出 QQ 窗口里的按钮名称，检查是否有语音消息入口。
- 不朗读代码/密钥/长文本；无任意文件或命令执行接口；数据只写 `data/`；日志在 `data/logs/`，stdout 只走 JSON-RPC。
- worker 只监听 127.0.0.1 并校验随机令牌；MCP 进程消失时 worker 自动退出（不残留显存/端口）。

## 故障排查

| 现象 | 处理 |
|---|---|
| 合成出来是「流畅的胡言乱语」 | transformers 必须是 **4.51.3**（≥4.55 会这样）。用 `worker\asr_check.py` 转写核对 |
| ROCm 下 `torch._C._distributed_c10d` 缺失 | 已在 worker 内用 stub 处理（AMD Windows 版 torch 无 distributed） |
| GPU 上声码器极慢 | worker 默认对 ROCm 关闭 MIOpen（`LADY_MIOPEN=1` 可恢复）；实测 hift 3.4s→0.1s |
| ModelScope 403「操作过于频繁」 | 逐个文件、退避重试（setup.ps1 已如此）；或稍后再试 |
| uv 用了 Python 3.13 | 本机有全局 `UV_PYTHON=3.13`，脚本内已设 `UV_PYTHON=3.12` |
| 首次调用很慢 | 冷启动约 24s 加载 + 约 17s GPU 预热；`tts.preload=true` 会在 MCP 启动时后台完成 |
| Claude Desktop 看不到工具 | 确认改的是实际生效的配置文件（见上），完全退出后重启；日志见 `data/logs/server.log` |

## 依赖与许可

CosyVoice（Apache-2.0，固定提交 `06becc8`）、Matcha-TTS（固定提交 `dd9105b`）、Fun-CosyVoice3-0.5B-2512（ModelScope）、
wetext 资源（ModelScope `pengzhendong/wetext`）、AMD ROCm 7.2.1 PyTorch for Windows、MCP Python SDK 2.x、sounddevice、pywinauto。
PyPI 默认走阿里云镜像（`pyproject.toml` 的 `[[tool.uv.index]]`），境外可删除该段。
