# 轻语 TTS

一款基于 Electron 的桌面语音播报工具：把 **豆包 / 火山引擎等 TTS API** 合成的语音通过**虚拟麦克风**送入语翼等语音软件，并附带**半透明置顶快速输入浮窗**与**局域网手机 / 电脑遥控页**。

> 个人自研项目，与语翼、字节跳动 / 火山引擎、微软等公司无任何关联。与 QN-TTS 无关，未使用其任何代码或安装包。

当前版本 **v0.2.0**（见 [Releases](https://github.com/Nattreidadottir/qingyu-tts/releases)）。

## 功能

- **多引擎语音合成**
  - 豆包 / 火山引擎 TTS：新版接口 V3（`X-Api-Key` + 资源版本）与旧版接口 V1（AppID + Access Token）
  - Edge 语音（21 个常用中/英/日/韩音色，无需凭证）
  - 系统语音（macOS `say` / Windows SAPI，离线可用）
- **虚拟麦克风输出**：自动识别 BlackHole（macOS）、VB-CABLE 等虚拟声卡，合成后直接路由过去；在语翼里把麦克风设为对应虚拟设备即可。
- **半透明快速输入浮窗**：全局快捷键呼出无边框置顶浮窗，回车播报、`Esc` 收起，透明度可调，点击常用语直接播报。
- **全局快捷键**：快速输入 / 朗读剪贴板 / 停止播报，可在设置页重新录制。
- **常用语**：增删改，一键播报，并同步到遥控页。
- **局域网遥控**：内置 HTTP 服务，手机或另一台电脑用浏览器打开即可输入文字、点选快捷常用语并播报；桌面端展示局域网地址与二维码。
- **托盘常驻**：隐藏主窗口后播报与遥控继续工作。

## 快速开始（源码运行）

环境要求：

- Node.js **22.12 或更高版本**（推荐 22 LTS）与 npm
- macOS（Apple Silicon，已实测）或 Windows 10 19041+ / 11 x64
- 首次安装依赖约 150 MB；国内网络建议使用 npmmirror 镜像

```bash
git clone https://github.com/Nattreidadottir/qingyu-tts.git
cd qingyu-tts
npm install
npm run dev        # 开发模式：自动打开 DevTools
# 或 npm start     # 普通模式
```

Windows 也可以直接双击 `dev.bat`（自动定位 Node、安装依赖并启动）。详细调试方法、VS Code 断点、虚拟声卡联调与打包步骤见 [README-Windows.md](README-Windows.md)。

首次使用：

1. 安装虚拟声卡：macOS 用 [BlackHole](https://existential.audio/blackhole/)，Windows 用 [VB-CABLE](https://vb-audio.com/Cable/)。
2. 在语翼等语音软件中，把**麦克风**选为虚拟声卡的输出端（如 `BlackHole 2ch`、`CABLE Output`）。
3. 打开轻语 TTS，确认侧边栏左下角显示“输出 · 虚拟麦克风”；未自动选中时在「设置 → 输出与网络」手动选择。
4. 在「设置 → 豆包 / 火山引擎 TTS」填写凭证并点击「保存并测试」。没有凭证时可直接使用 Edge 语音或系统语音。

## 打包

```bash
npm run build      # macOS：生成 dist/轻语 TTS-darwin-arm64/轻语 TTS.app
build-win.bat      # Windows：生成 dist/轻语 TTS-win32-x64/ 并压缩 zip（npm run build:win）
```

`dist/` 与 `node_modules/` 不纳入版本管理。

## 项目结构

```
├─ src/
│  ├─ main/                  主进程
│  │  ├─ main.js             窗口、托盘、快捷键、IPC、配置与播报调度
│  │  ├─ remote-server.js    局域网 HTTP 服务与局域网 IP 选择
│  │  ├─ voices.js           Edge 与豆包音色表
│  │  ├─ store.js            本地 JSON 存储工具
│  │  └─ engines/            volc.js（豆包 V3/V1）、edge.js、system.js
│  ├─ preload.js             contextBridge 暴露 window.qy
│  ├─ renderer/              主界面、半透明浮窗、隐藏播放内核
│  └─ remote/remote.html     手机遥控页（单文件）
├─ assets/                   图标与托盘资源
├─ scripts/                  图标生成、构建与测试脚本
├─ dev.bat / dev-debug.bat   Windows 开发启动脚本
├─ build-win.bat             Windows 便携版打包脚本
├─ README-Windows.md         Windows 调试与联调说明
└─ .vscode/launch.json       VS Code 主进程调试配置
```

## 配置与数据

保存在本机用户数据目录：

- macOS：`~/Library/Application Support/QingYuTTS/`
- Windows：`%APPDATA%\QingYuTTS\`

包含 `config.json`（引擎、豆包凭证、快捷键、输出设备、浮窗透明度、遥控端口等）、`phrases.json`（常用语）和 `audio/`（最近合成的音频缓存）。

## 安全提示

- `config.json` 中的 API Key / Access Token 为明文保存，请勿上传或分享该文件。
- 局域网遥控服务**没有密码**，默认端口 `8765`（被占用自动顺延）。仅建议在可信的家庭 / 内部网络使用，用完可在设置中关闭；首次启动请在 Windows 防火墙中仅允许“专用网络”。
- Edge 语音使用的是微软“大声朗读”的非官方接口，可能遇到 403 / 429 限流或接口变动，建议优先使用豆包语音或系统语音。

## 版本

- 当前：`v0.2.0`（对应 git 标签 `v0.2.0`，发布说明见 [Releases](https://github.com/Nattreidadottir/qingyu-tts/releases)）
- 更早版本的源码快照未单独归档，以 git 标签为准

## 关于 AI 编程

本项目由作者借助 AI 编程工具完成开发与发布：代码、文档与 Release 说明由 AI 生成或经 AI 修订，作者负责提出需求、实机验证与最终审核。AI 生成内容可能存在疏漏，使用前请自行评估；发现问题欢迎提交 Issue。

## 许可

[MIT](LICENSE)
