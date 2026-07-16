# 🎨 ChatGPT / Codex 皮肤管理器 (chatgpt-skin-manager)

跨平台（macOS / Windows）的 ChatGPT 与 Codex 桌面客户端极速换肤管理器。通过非侵入式的调试技术，为您的 AI 编写面板注入无限张力与个性化美学。

本项目已链接认可 [LINUX DO](https://linux.do) 社区。

## 📸 界面预览

### 皮肤管理器主界面
![皮肤管理器主界面](docs/images/main_screenshot.png)

### 赛博朋克主题换肤效果
![赛博朋克主题换肤效果](docs/images/preview_screenshot.png)

---

## ✨ 功能亮点

- **⚡ 动态非侵入式注入**：完全**不修改、不解压、不替换**官方客户端的核心 `app.asar` 代码文件。通过 Chrome DevTools Protocol (CDP) 调试端口进行轻量级 CSS 样式与特效 JS 的沙箱注入，升级官方应用绝不冲突。
- **🌗 底色主题同步写入**：自动适配底层配置（如 macOS 上的 `~/.codex/config.toml`），应用皮肤时同步切换系统底色与编辑器主题，还原皮肤时一键完美复原。
- **🧹 零残留硬清理**：自研内置通用卸载机制（`purge-all.mjs`），在切换皮肤或点击“还原皮肤”时，自动清洗一切注入的 DOM 节点、CSS 样式、全局 state 状态及粒子定时器，杜绝交叉样式污染。
- **🎨 丰富的主题预设**：
  - **凡人修仙 · 仙风翠玉**：水墨山水，太极祥云气旋，弘扬国风元炁。
  - **灵笼 · 极光白月魁**：亮色废土科技，白月魁 16:9 靠顶无框宽屏立绘，科幻质感。
  - **赛博朋克 · 冰晶霓虹**：亮色高对比粉青电网，悬廊极客少女，聚焦呼吸灯发光。
  - **新世纪福音战士 · 初号机觉醒**：初号机装甲紫灰配色，NERV 警示界面，橙色绝对领域 (A.T. Field) 呼吸防御特效。
  - **初音未来 · 葱歌极光**：冰葱绿与全息音符，樱花瓣徐徐下落，高清晰歌姬舞台。
  - **Dream 粉紫 / 中国风 · 墨韵**：经典幻彩与传统笔触。

---

## 💻 环境准备

- [Node.js](https://nodejs.org/) 18.0 或更高版本
- 已在系统上安装并运行 Codex 桌面版 或 ChatGPT 桌面官方客户端

---

## 🚀 开发与运行

1. 克隆或解包本仓库至本地目录：
   ```bash
   cd codex-skin-manager
   ```
2. 安装项目依赖：
   ```bash
   npm install
   ```
3. 以开发模式启动 Electron 应用：
   ```bash
   npm start
   ```

---

## 📦 跨平台打包构建 (Distribution)

本应用使用 `electron-builder` 进行打包，产物将生成在 `dist/` 目录下。

### 1. 打包 macOS 平台 (Apple Silicon arm64)
```bash
npm run dist:mac
```
*构建产物：`dist/ChatGPT皮肤管理-1.0.0-arm64.dmg` (推荐安装包)*

### 2. 打包 Windows 平台 (Intel/AMD x64 通用)
```bash
npm run dist:win
```
*构建产物：`dist/ChatGPT皮肤管理 Setup 1.0.0.exe` (安装版) 及 `dist/ChatGPT皮肤管理 1.0.0.exe` (绿色便携版)*

> [!TIP]
> **国内网络打包失败解决办法**：
> 针对 Windows 打包时因 GitHub 频控导致拉取 `electron` 核心二进制及 `winCodeSign` 签名工具频繁报 403 错误，请在打包命令前追加淘宝/华为镜像源环境变量：
> ```bash
> ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/" ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/" npm run dist:win
> ```

---

## 🛠️ 制作与添加新皮肤

### 1. 皮肤目录结构
在 `skins/<your-skin-id>/` 目录下创建以下文件即可自动载入管理器：
```text
skins/<your-skin-id>/
├── skin.json                      # 皮肤配置文件（定义 ID、名称、桌面亮/暗色参数、markers等）
└── assets/
    ├── <your-skin-id>-skin.css    # 自定义样式表
    ├── renderer-inject.js         # 注入浏览器的逻辑脚本（含 ensure 与 cleanup 清理函数）
    └── <your-skin-id>-reference.png # 16:9 背景参考大图
```

### 2. 卸载配置 (防残留)
为确保换肤时新皮肤被彻底洗净，请在 [engine/purge-all.mjs](file:///Users/hua/Documents/vhost/codex-t/codex-skin-manager/engine/purge-all.mjs) 中的 `PURGE` 常量里追加您新皮肤的**禁用键**（如 `__CODEX_YOURSKIN_DISABLED__`）、**DOM ID**、**CSS 变量名**及**主页类名**，以维持卸载白名单的完整度。

---

## 🔒 安全说明 (Security Declaration)

本软件作为皮肤管理器，在设计上恪守最严苛的安全底线：

1. **非侵入式原理**：应用不采用任何反编译、解包或修改 ChatGPT / Codex 核心可执行代码（`app.asar`） the 方式。所有换肤机制均依托原生 Chromium 提供的开发者调试端口进行动态 CSS 变量写入。
2. **数据隐私零收集**：所有换肤逻辑、网络请求均在本地回环端口（Localhost）执行。换肤管理器本身**不含任何网络上传代码**，不收集、不拦截、不修改用户的任何聊天对话流、API Token、账号密码等敏感凭证。用户的 AI 会话数据仍以 100% 原生的安全数据流直连官方服务器，请放心使用。
3. **可逆还原保障**：提供一键“还原皮肤”机制，随时一键清除内存和持久化配置中的所有皮肤修改痕迹，将官方客户端无缝复原到原生出厂状态。

---

## 📄 版权与免责声明 (License & Copyright)

- **开源协议**：本项目基于 **MIT License** 开源协议发布，欢迎广大开发者用于学习研究和二次开发。
- **同人版权说明**：本软件内置提供的主题包和原画壁纸（包括但不限于初音未来、EVA初号机、灵笼白月魁等二次元角色形象）属于**同人二次创作及美化包**。所有涉及的相关角色形象、徽记及动漫资产版权均归属其各自的原作版权方、发行商及制作委员会所有。请勿将本软件中的动漫资产用于任何非法商业途径。
