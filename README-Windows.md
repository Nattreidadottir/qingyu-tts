# 轻语 TTS v0.2.0 · Windows 源码调试说明

这是「轻语 TTS」的完整源码（Electron 37 + 原生 JS/CSS，无前端框架），已补充 Windows 下可一键运行的开发脚本与调试配置。

功能定位：**豆包 / 火山引擎等 TTS API → 输出到虚拟麦克风 → 语翼等语音软件**；另含半透明置顶快速输入浮窗、局域网手机 / 电脑浏览器遥控页（输入框 + 快捷播报）。

---

## 1. 环境要求

- Windows 10（19041 及以上）或 Windows 11，x64
- **Node.js 22 LTS（>= 22.12）**，自带 npm。打包依赖 `@electron/packager@20` 要求 Node >= 22.12。
  - 安装地址：https://nodejs.org/zh-cn
  - 在 cmd 里执行 `node -v`、`npm -v` 能显示版本即可。
  - 脚本也会自动查找 WorkBuddy 托管的 Node（`%USERPROFILE%\.workbuddy\binaries\node\versions\*\bin\node.exe` 或 `...\versions\*\node.exe`）；如果该运行时里没有 npm，请另外安装完整版 Node.js。
- 首次安装依赖约 150 MB（其中 Electron 37 约 110 MB），脚本默认使用 npmmirror 国内镜像，通常 1～3 分钟。

## 2. 一键启动

**双击 `dev.bat`** 即可：自动定位 Node → 缺依赖时 `npm install` → 以 `electron . --dev` 启动。

开发模式（`--dev`）做了这些事：

- 启动后自动弹出主窗口的开发者工具（独立窗口）；
- `F12` 或 `Ctrl+Shift+I`：开关当前窗口的开发者工具；`Ctrl+R` 刷新、`Ctrl+Shift+R` 强制刷新；
- 启动终端打印版本、数据目录、局域网遥控地址，并把渲染进程的 warning / error 实时打到终端（形如 `[主界面:error] ...`）。

其他脚本：

| 文件 | 作用 |
|---|---|
| `dev.bat` | 开发模式启动（`electron . --dev`） |
| `dev-debug.bat` | 开发模式 + CDP 调试端口 `9333`（`http://127.0.0.1:9333/json/list`） |
| `open-data-dir.bat` | 打开用户数据目录 `%APPDATA%\QingYuTTS` |
| `build-win.bat` | 打包 Windows x64 便携版并压缩 zip |

> **注意**：应用带单实例锁。调试前请先从托盘退出正在运行的轻语 TTS（便携版 / 已安装版），否则新启动的开发实例会立刻退出。

## 3. 手动命令（PowerShell / cmd）

```powershell
# 如终端找不到 node，可先安装 Node 22 LTS，或临时把 Node 目录加入 PATH
npm install
npm run dev            # electron . --dev
npm run dev:debug      # electron . --dev --remote-debugging-port=9333
npm run dev:inspect    # electron --inspect=9229 . --dev（主进程断点，9229 端口）
npm start              # 普通模式（不带开发工具）
```

国内镜像（脚本已自动设置，手动运行时如遇下载慢可先执行）：

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:npm_config_registry = "https://registry.npmmirror.com"
```

想用官方源，把 `npm_config_registry` 设为 `https://registry.npmjs.org` 即可（改 bat 或临时环境变量）。

## 4. 调试方法

### 4.1 界面 / 渲染进程（最常用）

- 开发模式启动后自动打开主窗口 DevTools；或按 `F12` / `Ctrl+Shift+I`。
- 改 `src/renderer/*` 下的 HTML / CSS / JS 后，在主界面按 `Ctrl+R` 即可看到效果，不必重启应用。
- **改主进程或 `src/preload.js` 必须重启**（终端 `Ctrl+C` 后重新双击 `dev.bat`）。
- 渲染进程里 `console.warn / console.error` 会同步输出到启动终端；普通 `console.log` 只在 DevTools 里看。

### 4.2 调试半透明浮窗

- 先在「设置 → 快速输入浮窗」取消勾选「失焦自动收起」（或启动前 `set QY_NO_AUTOHIDE=1`），否则焦点切到 DevTools 时浮窗会自动隐藏。
- 按 `Ctrl+Shift+Space`（或点击主界面右上角「快速输入」）呼出浮窗，再按 `F12` 打开浮窗的开发者工具。
- 浮窗的透明度由配置 `overlayOpacity`（0.35～0.95，默认 0.7）驱动，在设置页拖动滑杆实时生效。

### 4.3 主进程断点

- **VS Code（推荐）**：用 VS Code 打开本目录（`QingYuTTS-src-v0.2.0`），按 `F5`，选择「启动轻语 TTS（主进程调试）」（`.vscode/launch.json` 已配好，自动带 `--dev`）。
- 或者先运行 `npm run dev:inspect`，再用 VS Code 选「附加到运行中的主进程（先 npm run dev:inspect）」，或 Chrome/Edge 打开 `chrome://inspect` → Configure… 添加 `127.0.0.1:9229`。

### 4.4 CDP 脚本调试（可选）

双击 `dev-debug.bat` 后，浏览器打开 `http://127.0.0.1:9333/json/list`，可以看到主界面 `index.html`、浮窗 `overlay.html`、播放内核 `player.html` 的 WebSocket 调试地址。

`scripts/cdp_test_v2.mjs` 是 macOS 上的自动化回归脚本（写死了 `/tmp` 路径、依赖本机测试音频和 `screencapture`），Windows 上仅供参考写法，不能直接跑。如果想在 Windows 上写脚本，可用 Node 22 自带的 `fetch` 与全局 `WebSocket` 连 CDP，或直接操作界面。

### 4.5 数据与日志

| 项目 | 位置 / 查看方式 |
|---|---|
| 用户数据目录 | `%APPDATA%\QingYuTTS\`（双击 `open-data-dir.bat` 打开） |
| 配置 | `config.json`：引擎、豆包凭证、快捷键、输出设备、浮窗透明度、遥控端口等；删除后重启恢复默认 |
| 常用语 | `phrases.json` |
| 合成音频缓存 | `audio\`（只保留最近 6 条） |
| 主进程日志 | 启动应用的终端窗口（开发模式下含启动信息与渲染进程警告/错误） |
| 渲染进程日志 | DevTools Console |
| 局域网遥控页 | `http://127.0.0.1:8765/`（默认端口，设置页可改；被占用会自动 +1） |

`config.json` 里的 `volc.apiKey` / `v1Token` 是明文凭证，不要外发或提交到仓库。

## 5. 源码导航（想改什么看哪里）

| 模块 | 文件 |
|---|---|
| 主进程：播报调度、窗口、托盘、快捷键、IPC、配置 | `src/main/main.js` |
| 豆包 / 火山引擎 TTS（V3 NDJSON 流式 + V1 AppID/Token） | `src/main/engines/volc.js` |
| Edge 语音 / 系统语音（Windows 走 PowerShell SAPI） | `src/main/engines/edge.js`、`src/main/engines/system.js` |
| 音色表（Edge 21 个 + 豆包 2.0 / 1.0 常用音色） | `src/main/voices.js` |
| 局域网 HTTP 服务与局域网 IP 选择 | `src/main/remote-server.js` |
| 手机遥控页（单文件内嵌 CSS/JS） | `src/remote/remote.html` |
| 主界面（播报 / 常用语 / 设置） | `src/renderer/index.html`、`styles.css`、`app.js` |
| 半透明浮窗 | `src/renderer/overlay.html`、`overlay.css`、`overlay.js` |
| 隐藏播放内核（负责 `setSinkId` 输出到虚拟麦克风） | `src/renderer/player.html`、`player.js` |
| 预加载桥接（`window.qy`） | `src/preload.js` |
| 本地 JSON 读写工具 | `src/main/store.js` |

关键配置字段（`config.json`）：

- `engine`：`volc`（豆包）/ `edge` / `system`
- `volc`：`mode`（`v3` 或 `v1`）、`apiKey`、`resourceId`（`seed-tts-2.0` 等）、`speaker`（2.0 音色 ID）、`v1AppId`、`v1Token`、`v1Cluster`、`v1Voice`、`baseUrl`（留空为官方地址，调试代理/抓包时可改）
- `outputDevice` / `outputPicked`：未手选输出设备时，自动挑选名字含 `CABLE Input` / `VB-Audio` / `BlackHole` 等的虚拟声卡
- `overlayOpacity`、`overlayAutoHide`、`shortcuts`、`remote { enabled, port }`

豆包接口默认地址：`https://openspeech.bytedance.com`（V3：`/api/v3/tts/unidirectional`，请求头 `X-Api-Key`、`X-Api-Resource-Id`；V1：`/api/v1/tts`，请求头 `Authorization: Bearer;<token>`）。设置页有「保存并测试」，成功会返回音频大小并自动切到豆包语音。

## 6. 虚拟麦克风联调（Windows）

1. 安装 **VB-CABLE**（https://vb-audio.com/Cable/），安装后重启一次系统更稳妥。
2. 应用会自动识别并选中 `CABLE Input (VB-Audio Virtual Cable)`；也可在「设置 → 输出与网络」手动选择。侧边栏左下角显示“输出 · 虚拟麦克风”即表示已选中虚拟声卡。
3. 在语翼软件的麦克风设置里选择 `CABLE Output (VB-Audio Virtual Cable)`。
4. 验证链路：先在主界面点「朗读」播报一句话，再用 Windows 录音机录 `CABLE Output`，或开启声音设置里的“侦听此设备”听回放。也可以点「设置 → 豆包 / 火山引擎 → 保存并测试」确认 API 连通。
5. 本机没有安装虚拟声卡时，应用会退回系统默认输出，仍可正常预览声音。

## 7. 打包 Windows 便携版

**双击 `build-win.bat`**（或 `npm run build:win`），产物：

- 目录：`dist\轻语 TTS-win32-x64\`，可执行文件 `轻语 TTS.exe`
- 压缩包：`dist\QingYuTTS-win32-x64-v0.2.0.zip`

打包时会自动排除 `scripts`、`dist`、`packaging`、`.vscode` 以及本说明和几个 `.bat` 文件。应用未做代码签名，首次运行若 SmartScreen 提示，点「更多信息 → 仍要运行」。

> `package.json` 里的 `npm run build`（`zsh scripts/build.sh`）是 macOS 打包脚本，Windows 上请用 `build-win.bat`。

## 8. 常见问题

| 现象 | 处理 |
|---|---|
| 双击 `dev.bat` 提示找不到 Node | 安装 Node.js 22 LTS；或在 cmd 执行 `where node` 确认 PATH；WorkBuddy 托管运行时需带 npm |
| `npm install` 很慢 / 卡住 | 确认使用 npmmirror 镜像（脚本默认已设）；失败可删除 `node_modules` 重试；检查系统代理环境变量是否指向可用代理 |
| 双击后窗口一闪而过 / 没出现 | 多半是已有实例在跑（检查托盘与任务管理器中的 `轻语 TTS.exe` / `electron.exe`）；或看终端里的报错输出 |
| 界面 F12 没反应 | 只有开发模式（`dev.bat` / `npm run dev`）才启用调试快捷键；普通 `npm start` 不启用 |
| 手机打不开遥控页 | 手机与电脑同一局域网；Windows 防火墙首次弹窗选择「允许（专用网络）」；用设置页显示的局域网地址和二维码（多网卡时按 `ipconfig` 核对）；路由器需关闭 AP 隔离 |
| 8765 端口被占用 | 自动顺延到下一个端口，以设置页 / 终端日志显示为准；可用 `netstat -ano` 加 `findstr :8765` 查占用进程 |
| 快捷键不生效 | 可能被其他软件占用，在「设置 → 全局快捷键」重新录制；Windows 默认为 `Ctrl+Shift+Space`、`Ctrl+Shift+B`、`Ctrl+Shift+X` |
| Edge 语音 429 / 403 | 微软接口限流或拒绝，换一个 Edge 音色或改用豆包语音、系统语音 |
| 修改代码不生效 | 渲染层按 `Ctrl+R`；主进程 / preload 需重启；关闭主窗口只是隐藏到托盘，退出请右键托盘图标「退出轻语 TTS」 |
| 系统语音列表为空 | 取决于 Windows 已安装的 SAPI 语音包；不含中文语音时用 Edge 或豆包即可 |

## 9. 目录结构

```
QingYuTTS-src-v0.2.0\
├─ dev.bat                  Windows 开发模式启动
├─ dev-debug.bat            开发模式 + CDP 9333
├─ open-data-dir.bat        打开 %APPDATA%\QingYuTTS
├─ build-win.bat            打包 Windows 便携版 + zip
├─ README-Windows.md        本文件
├─ package.json / package-lock.json
├─ .vscode\launch.json      VS Code 调试配置
├─ assets\                  图标（icon.ico / icon.png / 托盘图标）
├─ packaging\               仅 macOS 打包用的 Info.plist 附加项
├─ scripts\                 图标生成、macOS 回归脚本等
└─ src\
   ├─ main\                 主进程（TTS 引擎、遥控服务、存储、调度）
   ├─ preload.js            contextBridge 暴露 window.qy
   ├─ renderer\             主界面 / 浮窗 / 播放内核
   └─ remote\remote.html    手机遥控页
```

首次运行 `dev.bat` 后会生成 `node_modules\` 与 `package-lock.json` 的本地缓存；`dist\` 在打包后生成。
