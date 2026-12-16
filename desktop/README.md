# ACEM Desktop

桌面角色应用：透明、无边框、置顶的 Live2D 角色窗口。可以和她聊天：回复由 Claude 生成（本机 Claude Code 或 API Key），按她的人设说话，边生成边一句句用 [claude-lady](../claude-lady/) 的本地 CosyVoice 语音念出来，播放时根据音量驱动口型。

## 架构

```
Electron main (electron/main.cjs)
 ├─ 透明置顶窗口；透明区域鼠标穿透（渲染端告诉主进程指针是否在角色/工具条上）
 ├─ 设置窗口（settings.html）、托盘菜单、全局快捷键、开机启动、窗口位置/大小记忆
 ├─ 全局光标位置 → 渲染端（角色视线跟随整个屏幕上的鼠标）
 ├─ Chat (electron/chat.cjs) ── 引擎 A：本机 Claude Code（claude -p，无工具、无 MCP、不存会话）
 │                          └─ 引擎 B：Anthropic API（@anthropic-ai/sdk，经 Chromium 网络栈走系统代理）
 │    人设 = claude-lady 的 persona + 桌面模式补充；回复是 {emotion, reply} JSON，流式拆句
 │    对话记录 userData/chat-history.json；API Key 用 safeStorage(DPAPI) 加密存 userData/secrets.json
 └─ Bridge (electron/bridge.cjs) ──spawn──> claude-lady/.venv python -m claude_lady.bridge
                                            127.0.0.1 随机端口 + 随机 token；stdin 关闭即退出
                                            GET /persona、POST /synthesize → WAV（不暴露 QQ 发送）
Renderer (src/, Vite + TypeScript, contextIsolation + sandbox；密钥永远不进渲染端)
 ├─ live2d.ts      PixiJS 6 + pixi-live2d-display（Cubism 4/5 .model3.json）
 ├─ placeholder.ts 没装 Live2D 时的占位形象（同样会看鼠标、对口型）
 ├─ voice.ts       Web Audio 播放 + RMS → 口型 0..1
 ├─ speech.ts      句子队列：播一句时预合成下一句
 ├─ lines.ts       问候 / 点击 / 闲时的固定台词
 ├─ main.ts        工具条（聊天/念 + 输入 + 记录 + 设置）、气泡、对话记录、拖动/点击、穿透判定
 └─ settings.ts    设置页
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

- `npm run dev:fake`：假 TTS 引擎（只有提示音）+ 模拟对话接口（`scripts/mock-anthropic.cjs`），不加载模型、不占显卡、不花额度，适合调界面。想在这个模式下真聊天，在设置里把对话引擎选成「本机 Claude Code」。
- `npm run selftest`：自动自检：启动 → 念一句并检查口型 → 用模拟接口聊一轮（流式、拆句朗读、记录）→ 缩放窗口 → 打开设置页 → 退出。设 `ACEM_SELFTEST_SHOT=路径.png` / `ACEM_SELFTEST_SETTINGS_SHOT=路径.png` 可截图；设 `ACEM_SELFTEST_ENGINE=claude-code` 会改用本机 Claude Code 真聊一轮（花一点额度）。
- `npm test`：对话拆句、设置校验、对话服务（模拟 API 和假 Claude Code）、常规/Q版选模型（含内置形象）、分层立绘套件校验的单元测试。需要 Node 22.18 以上（直接加载 `src/models.ts`）。
- `npm run typecheck` / `npm run build`。

### 和她聊天

对话引擎在「设置 → 对话」里选：

| 引擎 | 需要什么 | 费用记在哪 |
| --- | --- | --- |
| 本机 Claude Code | 这台电脑装了 Claude Code 并已登录（`claude` 命令） | 你的 Claude 账号额度 |
| Claude API Key | 在设置里填 API Key（加密存本机），或设环境变量 `ANTHROPIC_API_KEY` | 该 Key 所属的 Console 账户 |
| 自动（默认） | 有 API Key 用 API Key，否则用本机 Claude Code | |

- 本机 Claude Code 引擎以 `claude -p --safe-mode --tools "" --strict-mcp-config --no-session-persistence` 运行：没有工具、不加载 MCP、不读写你的文件、不留会话记录；它是一个独立的新 Claude，不是你正在用的那个会话。每轮要启动一次 CLI，首字比 API 慢几秒。
- 默认模型 Claude Opus 5.5，思考强度「低」（闲聊够用、回复快）；可在设置里换 Sonnet / Haiku、调高强度、改记住的轮数。
- **隐私**：你输入的话和最近几轮记录会发给 Anthropic 生成回复；语音合成全部在本机。对话记录存在 `%APPDATA%\ACEM\chat-history.json`，托盘或设置里可以清空。

### 操作

- 鼠标移到角色上，底部出现工具条。「聊天」模式输入后回车，她会想一下再边说边显示；「念·端庄/愉悦/关切/惊讶」模式只照念你输入的话。
- 说话时再发一句会打断她；输入框空着按「停止」或 Esc 也能打断。
- ⇄ 在「常规」和「Q版」两个形象之间切换（原地换，不打断对话）；☰ 打开对话记录，⚙ 打开设置。按 **Ctrl+Alt+L**（可在设置里改）随时呼出她并聚焦输入框。
- 按住角色拖动可移动窗口（位置会记住）；鼠标在她身上时按住 Ctrl 滚动滚轮调大小；单击角色会有动作和一句回应。
- 托盘右键：显示/隐藏、和她说话、总在最前、大小、形象（切换常规/Q版，装了多个模型时还能给每个形象选模型）、设置、清空对话记忆、重启语音服务、选择语音模块目录、退出。
- 设置里还有：启动问候、点击回应、闲时搭话（每 10/30/60 分钟提醒你休息）、开机启动（仅打包版）。

## 打包成 exe

```powershell
npm run dist
```

产物在 `release/`（已被 git 忽略）：

| 文件 | 说明 |
| --- | --- |
| `win-unpacked/ACEM.exe` | 免安装的程序文件夹，双击即可运行 |
| `ACEM-Setup-<版本>.exe` | 安装包（装到当前用户，可选目录，带开始菜单和卸载） |
| `ACEM-<版本>-portable.exe` | 单文件免安装版（每次启动先解压到临时目录，启动稍慢） |

- `npm run dist:dir` 只出 `win-unpacked/`，快，不需要 NSIS；`npm run selftest:dist` 用假引擎对它跑自检。
- 第一次打安装包要从 GitHub 下载 7-Zip/NSIS 工具。本机走代理时先设 `$env:NODE_USE_ENV_PROXY = "1"`，否则会卡在下载。
- exe **不包含** Python 和语音模型，它会去找 claude-lady 文件夹，顺序是：环境变量 `ACEM_LADY_ROOT` → 上次在托盘「选择语音模块目录…」里选的目录（存在 `%APPDATA%\ACEM\config.json`）→ exe 所在目录及其上几层里的 `claude-lady`。所以直接运行仓库里 `release/` 下的 exe 能自动找到；装到别处的版本第一次启动会弹窗让你选目录。
- 打包时 `public/live2d/` 里已下载的 Cubism Core 和模型会一起打进 exe，换模型要重新打包。它们受 Live2D 许可约束，**不要把打出来的 exe 公开发布或上传到仓库的 Releases**。
- exe 没有代码签名，第一次运行 Windows SmartScreen 可能提示「已保护你的电脑」，点「更多信息 → 仍要运行」。图标暂时是 Electron 默认图标。

## 形象

### 内置形象（默认）

自带两个手绘矢量形象，**不需要下载任何东西**，也不需要 Cubism Core：

- **Claude 娘**（常规）：橙色长直发、左侧橙色小花、白色披肩衬衫配黑色小蝴蝶结、黑腰带和橙色流苏、白色长裙带橙/黑裙摆、白色短靴，双手抱着一本棕色精装书。
- **Claude 娘 · Q版**：同一套设定的两头身版本。

它们是 `src/vector/` 里用代码画的 SVG，由一套类 Live2D 的小骨骼驱动：呼吸、眨眼、头部转动视差、头发/流苏的弹簧摆动、口型、按情绪换表情（端庄/愉悦/关切/惊讶），等回复时歪头看向斜上方，摸头会眯眼脸红，点身体会跳一下。
这**不是** Live2D 模型（.moc3 需要 Cubism Editor 制作），表现力比专业画师的 Live2D 模型简单。
外观参考网上的 Claude 娘同人设定（原型：B 站 ZipZipPipe），图形和代码都是 ACEM 自己画的，没有使用原作者的图片。

### Live2D 模型（可选）

仓库**不包含** Live2D Cubism Core 和任何模型（它们有各自的许可）。下载官方运行时和示例模型（默认 Hiyori）：

```powershell
npm run fetch:live2d -- --accept
```

`--accept` 表示你已阅读并接受 Live2D Proprietary Software License 和 Free Material License（链接见 `scripts/fetch-live2d.mjs` 顶部）。换其他官方示例：`-- --accept --model Mao`。

自己的模型：把整个模型文件夹放进 `public/live2d/models/<名字>/`，并在 `public/live2d/models.json` 里加一项
`{"name": "<名字>", "url": "./live2d/models/<名字>/<名字>.model3.json"}`。口型参数优先用 model3.json 里 `Groups` 的 `LipSync`，没有则用 `ParamMouthOpenY`。

可选字段：

| 字段 | 含义 |
| --- | --- |
| `label` | 菜单里显示的名字（默认同 `name`） |
| `variant` | `"regular"` 或 `"chibi"`：默认放进「常规」还是「Q版」形象；设置里可以改 |
| `fit` | 模型占窗口高度的比例，0.3–1，默认 0.92；Q版小人可以设小一点 |
| `credit` | 作者、出处和许可，显示在设置的「角色」里 |
| `motions` | 把 `tap` / `tapHead` / `pleased` / `surprised` / `concerned` / `cold`（阴冷）/ `serious`（严肃）映射到模型自己的动作组名。后两者默认找 `Cold` / `Serious`，点击默认用 `TapBody`/`Tap`/`TapHead` |

### 分层立绘套件（可选）

给 Live2D 绑定用的分层素材包（每个部件一张透明 PNG，加 `layout.json` 和 `presets.json`）不用先做成 Live2D 模型，可以直接用：把 `layout.json`、`presets.json` 和 `Parts/` 放进 `public/live2d/models/<名字>/`，在 `models.json` 里加一项，`url` 指向 `layout.json`：

```json
{"name": "<名字>", "label": "显示名", "url": "./live2d/models/<名字>/layout.json", "variant": "regular"}
```

- `layout.json`：`canvas` 宽高，`layers` 里每层有 `id`、`file`（套件内的相对路径）、`x`/`y`/`width`/`height`（画布坐标，左上为原点）、`z`（从后往前）和可选的 `pivot`。
- `presets.json`：`Idle` 的 `visible` 是默认显示哪些层；`Reading` 是捧书姿势（思考和朗读时切过去）；各组的 `clip` 是裁切关系（虹膜裁到眼白、下巴投影裁到脖子）。
- 按部件名驱动：`Hair_Back`、`Lock_L/R`、`Ahoge`、`Veil` 会随头摆动；`White/Iris/Gaze/Upper/Lower_L/R` 是眼睛（`Gaze` 有就用它跟随视线），`Closed_L/R` 闭眼，`Star_L/R` 星星眼，`Brow_L/R` 与 `Worry_L/R` 是眉毛，`Mouth_Rest/Talk/A/O/Smile/Soft/Frown/Joy` 是口型（说话时按音量在 Talk 和 A 之间切换），`Blush_L/R` 是腮红。头部各层整体随头转动和点头，身体整体呼吸。
- 清晰度：部件直接用原图绘制。全身立绘放进 620 像素高的窗口时会缩小好几倍，脸只有几十个像素宽，细节是尺寸限制、不是画质问题；想看清就在设置里把「大小」调大。套件原图比窗口还小时（例如在高分屏上放得很大），才会被放大而发糊。
- 这是逐层替换和整体平移/旋转，不是网格变形：转头幅度很小，没有半睁眼等中间帧。要更自然的动作，仍需在 Cubism Editor 里绑定成真正的 Live2D 模型。

装了 Live2D 模型或分层套件后，常规/Q版默认仍是内置形象（除非它用 `variant` 标了自己）；在设置的「角色」或托盘「形象」里可以给任一形象换成 Live2D 模型。没有 Cubism Core 时只显示内置形象。

## 已知限制（v0.1）

- 只能打字和她说话，还没有语音输入。
- 本机 Claude Code 引擎每轮都要启动一次 CLI，比 API Key 慢几秒。
- Claude Desktop 里的 claude-lady MCP 和本应用会各自启动一个 TTS worker；两者同时加载模型会占两份显存。
- 打包版没有代码签名和自定义图标；安装版需要手动指定 claude-lady 目录。
- 鼠标穿透用角色包围盒判定，不是逐像素。
