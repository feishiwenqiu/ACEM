# ACEM Desktop

桌面角色应用：透明、无边框、置顶的 Live2D 角色窗口，声音来自 [claude-lady](../claude-lady/) 的本地 CosyVoice 语音模块，播放时根据音量驱动口型。

## 架构

```
Electron main (electron/main.cjs)
 ├─ 透明置顶窗口；透明区域鼠标穿透（渲染端告诉主进程指针是否在角色/工具条上）
 ├─ 托盘菜单：显示/隐藏、总在最前、回到右下角、重启语音服务、开发者工具、退出
 ├─ 全局光标位置 → 渲染端（角色视线跟随整个屏幕上的鼠标）
 └─ Bridge (electron/bridge.cjs) ──spawn──> claude-lady/.venv python -m claude_lady.bridge
                                            127.0.0.1 随机端口 + 随机 token；stdin 关闭即退出
                                            POST /synthesize → WAV（不暴露 QQ 发送）
Renderer (src/, Vite + TypeScript, contextIsolation + sandbox)
 ├─ live2d.ts      PixiJS 6 + pixi-live2d-display（Cubism 4/5 .model3.json）
 ├─ placeholder.ts 没装 Live2D 时的占位形象（同样会看鼠标、对口型）
 ├─ voice.ts       Web Audio 播放 + RMS → 口型 0..1
 └─ main.ts        工具条（情绪 + 文本 + 说）、气泡、拖动/点击、穿透判定
```

## 运行

前提：Windows、Node ≥ 24、已按 [claude-lady/README.md](../claude-lady/README.md) 装好语音模块（`claude-lady/.venv` 和 worker 环境）。

```powershell
cd desktop
npm install
```

```powershell
npm run dev
```

- `npm run dev:fake`：假 TTS 引擎（只有提示音），不加载模型、不占显卡，适合调界面。
- `npm run selftest`：假引擎自动自检：启动 → 合成一句 → 播放并检查口型 → 退出；设 `ACEM_SELFTEST_SHOT=路径.png` 可顺便截图。
- `npm run typecheck` / `npm run build`。

操作：鼠标移到角色上，底部出现工具条；输入文字选情绪点「说」。按住角色拖动可移动窗口，单击角色触发动作。托盘图标右键有更多选项。

## Live2D 模型

仓库**不包含** Live2D Cubism Core 和任何模型（它们有各自的许可）。下载官方运行时和示例模型（默认 Hiyori）：

```powershell
npm run fetch:live2d -- --accept
```

`--accept` 表示你已阅读并接受 Live2D Proprietary Software License 和 Free Material License（链接见 `scripts/fetch-live2d.mjs` 顶部）。换其他官方示例：`-- --accept --model Mao`。

自己的模型：把整个模型文件夹放进 `public/live2d/models/<名字>/`，并在 `public/live2d/models.json` 里加一项
`{"name": "<名字>", "url": "./live2d/models/<名字>/<名字>.model3.json"}`。口型参数优先用 model3.json 里 `Groups` 的 `LipSync`，没有则用 `ParamMouthOpenY`。

## 已知限制（v0.1）

- 现在只有「输入文字 → 她说出来」，还没有接对话模型。
- Claude Desktop 里的 claude-lady MCP 和本应用会各自启动一个 TTS worker；两者同时加载模型会占两份显存。
- 还没有打包成安装程序（后续用 electron-builder），目前从源码运行。
- 鼠标穿透用角色包围盒判定，不是逐像素。
