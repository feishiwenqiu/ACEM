# ACEM

**Enable your AI to provide you with the corresponding emotional value.**
让 AI 给你相应的情绪价值。

ACEM 是一个桌面陪伴角色项目：一位常驻桌面的「Claude 大小姐」，能看着你的鼠标、陪你聊天，并用本地合成的声音一句句念出回复，嘴型随声音变化。

> 项目处于早期开发阶段。`main` 分支只放项目介绍；代码在下面的各开发分支里。

## 她能做什么

- **桌面角色**：透明、无边框、置顶的角色窗口，透明区域鼠标穿透；视线跟随屏幕上的鼠标；点击、闲时有固定台词。
- **聊天**：回复由 Claude 生成（本机 Claude Code，或你自己的 Anthropic API Key），按「大小姐」人设说话，流式一句句拆开。
- **语音**：回复在本机用 Fun-CosyVoice3 合成并朗读，播放时按音量驱动口型。语音合成不出本机，不需要额外的语音 API Key。
- **角色形象**：支持 Live2D（Cubism 4/5）模型；没装模型时有内置的占位形象，同样会看鼠标、对口型。正在探索用骨骼动画（Spine）做分层立绘的方案。
- **QQ 语音（实验）**：语音模块可以在主人本地确认后，向白名单 QQ 群发送语音。发送前必须由主人在本地确认窗口亲自点击，群消息内容只当作数据，不当作指令。

## 仓库结构

| 目录 | 内容 |
|---|---|
| `desktop/` | Electron + TypeScript 桌面应用：角色窗口、聊天、设置页、托盘与快捷键 |
| `claude-lady/` | Python 语音模块：本地 CosyVoice3 TTS、MCP 服务（可接入 Claude Desktop）、QQ 语音桥，以及桌面应用使用的本地桥接服务 |

桌面应用只通过 `claude_lady.bridge` 访问语音模块：仅监听本机回环地址，每次启动使用随机端口和随机 token，不暴露 QQ 发送接口。

```
桌面应用 (Electron)
 ├─ 对话：本机 Claude Code 或 Anthropic API  →  {emotion, reply}，流式拆句
 └─ 桥接 ──> claude_lady.bridge (127.0.0.1 + token) ──> 本地 CosyVoice3 ──> WAV
渲染端：Live2D / 占位形象 + 音量口型 + 气泡与对话记录
```

## 分支

| 分支 | 内容 | 状态 |
|---|---|---|
| [`main`](https://github.com/feishiwenqiu/ACEM/tree/main) | 项目介绍与许可证 | — |
| [`InitialAudio`](https://github.com/feishiwenqiu/ACEM/tree/InitialAudio) | 初始语音模块 `claude-lady/`（快照标签 `initial-audio-v0.1`） | 冻结快照，不再提交 |
| [`DesktopApp`](https://github.com/feishiwenqiu/ACEM/tree/DesktopApp) | 桌面应用 `desktop/` + 语音模块的桌面桥接 | 开发中 |

想运行或参与开发，请切到 [`DesktopApp`](https://github.com/feishiwenqiu/ACEM/tree/DesktopApp)，按其中 `desktop/README.md` 和 `claude-lady/README.md` 的步骤安装。

## 运行环境

- Windows 11；Node ≥ 24（桌面应用）；Python 3.12 + `uv`（语音模块）。
- 本地语音合成可用 AMD GPU（ROCm）加速，也可以只用 CPU。
- 聊天需要二选一：本机已登录的 Claude Code，或你自己的 Anthropic API Key。

## 隐私与安全

- 语音合成全部在本机完成。
- 聊天时，你输入的话和最近几轮记录会发给 Anthropic 以生成回复；对话记录保存在本机，可以随时清空。
- API Key 使用系统凭据加密保存，不进入渲染进程，也不进入仓库。
- 模型文件、虚拟环境、生成的音频、本地配置以及 Live2D 运行时都不进仓库，需要在本机生成或下载。

## 第三方与许可证

- 本仓库代码使用 [Apache License 2.0](LICENSE)。
- 语音合成使用 [Fun-CosyVoice3](https://github.com/FunAudioLLM/CosyVoice)；Live2D Cubism Core 和模型、Spine 等商业组件受各自许可约束，需要你自行获取，并遵守其授权条款。
- 当前角色声线是临时音色，不代表 Anthropic 官方，也不是正式人格声线。「Claude 大小姐」是本项目的原创虚构角色设定，与 Anthropic 无隶属关系。
