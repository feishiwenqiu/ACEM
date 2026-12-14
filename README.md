# ACEM
Enable your AI to provide you with the corresponding emotional value.

## 分支说明

| 分支 | 内容 | 状态 |
|---|---|---|
| `InitialAudio` | 初始语音功能模块：[claude-lady/](claude-lady/)（本地 Fun-CosyVoice3 TTS + MCP 服务 + QQ 语音桥）；快照标签 `initial-audio-v0.1` | 冻结快照，不再提交 |
| `DesktopApp` | 桌面应用开发：[desktop/](desktop/)（Electron + Live2D 角色）+ 语音模块的桌面桥接服务 | 开发中 |

## 目录

- [desktop/](desktop/) — 桌面角色应用，见 [desktop/README.md](desktop/README.md)。
- [claude-lady/](claude-lady/) — 语音模块，安装与使用见 [claude-lady/README.md](claude-lady/README.md)，实测记录见 [claude-lady/docs/REPORT.md](claude-lady/docs/REPORT.md)。

模型、虚拟环境、生成的音频、本地配置（`claude-lady/config/config.toml`）以及 Live2D 运行时/模型都不进仓库，按各自 README 在本机生成或下载。
