# ACEM

[English](README.md) | **简体中文** | [Deutsch](README.de.md) | [Français](README.fr.md) | [Русский](README.ru.md)

**让 AI 给你相应的情绪价值。**

ACEM 不止于情绪陪伴。目标是做一个**有形象、有声音的智能终端助手**：把 AI 做成娘化形象的角色，配上 Live2D 动画和语音，你可以和她聊天、让她干活，最终还能像打电话一样语音通话。

目前的角色是「Claude 大小姐」，一个常驻桌面的原创虚构角色。

> 早期开发阶段。`main` 分支只放这份介绍，代码在下面的各分支里。路线图里的内容是目标，不是已完成的功能。

## 愿景

- **情绪价值**：有稳定人设的陪伴，会回应你，用自己的声音说话。
- **智能终端助手**：同一个角色作为 AI 智能体的前端，协助你操作电脑和终端。
- **是角色，不是聊天框**：AI 主题的娘化角色，有 Live2D 动画、对口型的本地语音和表情。
- **电话通话模式**：像打电话一样用语音和她交流，不必打字。

## 目前能做什么

- **桌面角色**：透明、无边框、置顶的窗口，透明区域鼠标穿透；视线跟随鼠标；点击和闲时有固定台词。
- **聊天**：回复由 Claude 生成（本机 Claude Code，或你自己的 Anthropic API Key），按人设说话，一句句流式输出。这个模式下她没有任何工具，碰不到你的文件。
- **语音**：回复在本机用 Fun-CosyVoice3 合成并朗读，嘴型随音量变化，不需要额外的语音 API Key。
- **形象**：支持 Live2D（Cubism 4/5）模型；没装模型时显示内置占位形象。正在探索用骨骼动画（Spine）做分层立绘。
- **QQ 语音（实验）**：语音模块可以向白名单 QQ 群发送语音，必须由你在本地确认窗口亲自确认后才发送。群消息只当作数据，不当作指令。

## 路线图（计划中，尚未实现）

- [ ] 终端 / 电脑助手模式：凡是涉及文件或执行命令，都需要明确的权限确认。
- [ ] 电话式语音通话（语音输入、语音输出、可打断）。
- [ ] 更高质量的分层骨骼动画角色，表情更丰富。
- [ ] 界面和人设支持更多语言。

## 仓库结构

| 目录 | 内容 |
|---|---|
| `desktop/` | Electron + TypeScript 桌面应用：角色窗口、聊天、设置页、托盘与快捷键 |
| `claude-lady/` | Python 语音模块：本地 CosyVoice3 TTS、MCP 服务（可接入 Claude Desktop）、QQ 语音桥，以及桌面应用使用的本地桥接服务 |

桌面应用只通过 `claude_lady.bridge` 访问语音模块：仅监听本机回环地址，每次启动使用随机端口和 token，不暴露 QQ 发送接口。

```
桌面应用 (Electron)
 ├─ 聊天：本机 Claude Code 或 Anthropic API  ->  {emotion, reply}，按句流式
 └─ 桥接 ──> claude_lady.bridge (127.0.0.1 + token) ──> 本地 CosyVoice3 ──> WAV
渲染端：Live2D / 占位形象 + 音量口型 + 气泡与对话记录
```

## 分支

| 分支 | 内容 | 状态 |
|---|---|---|
| [`main`](https://github.com/feishiwenqiu/ACEM/tree/main) | 项目介绍与许可证 | — |
| [`InitialAudio`](https://github.com/feishiwenqiu/ACEM/tree/InitialAudio) | 初始语音模块 `claude-lady/`（标签 `initial-audio-v0.1`） | 冻结快照，不再提交 |
| [`DesktopApp`](https://github.com/feishiwenqiu/ACEM/tree/DesktopApp) | 桌面应用 `desktop/` + 语音桥接 | 开发中 |

想运行或参与开发，请切到 [`DesktopApp`](https://github.com/feishiwenqiu/ACEM/tree/DesktopApp)，按 `desktop/README.md` 和 `claude-lady/README.md` 安装。

## 运行环境

- Windows 11；Node 24 及以上（桌面应用）；Python 3.12 和 `uv`（语音模块）。
- 本地语音合成可用 AMD GPU（ROCm）加速，也可以只用 CPU。
- 聊天需要二选一：本机已登录的 Claude Code，或你自己的 Anthropic API Key。

## 隐私与安全

- 语音合成全部在本机完成。
- 聊天时，你输入的话和最近几轮记录会发给 Anthropic 以生成回复；记录保存在本机，可随时清空。
- API Key 用系统凭据加密保存，不进入渲染进程，也不进入仓库。
- 模型文件、虚拟环境、生成的音频、本地配置和 Live2D 运行时都不进仓库，需要在本机生成或下载。

## 第三方组件与许可证

- 本仓库代码使用 [Apache License 2.0](LICENSE)。
- 语音使用 [Fun-CosyVoice3](https://github.com/FunAudioLLM/CosyVoice)。Live2D Cubism Core 和模型、Spine 等商业组件受各自许可约束，需要自行获取并遵守其条款。
- 当前声线是临时音色，不是 Anthropic 官方声线。「Claude 大小姐」是本项目的原创虚构角色，与 Anthropic 无隶属关系。
