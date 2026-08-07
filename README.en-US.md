

# 🎨 ChatGPT / Codex Skin Manager (chatgpt-skin-manager)

A cross-platform (macOS / Windows) rapid skin manager for the ChatGPT and Codex desktop clients. Through non-invasive debugging techniques, it injects limitless dynamism and personalized aesthetics into your AI coding panel.

This project is linked and recognized by the [LINUX DO](https://linux.do) community.

## 📸 Interface Preview

### Main Skin Manager Interface
![Main Skin Manager Interface](docs/images/main_screenshot.png)

### Cyberpunk Theme Skin Effect
![Cyberpunk Theme Skin Effect](docs/images/preview_screenshot.png)

---

## ✨ Key Features

- **⚡ Dynamic Non-Invasive Injection**: Completely **does not modify, unpack, or replace** the official client's core `app.asar` code file. Performs lightweight sandbox injection of CSS styles and special effect JS via the Chrome DevTools Protocol (CDP) debug port. Official app upgrades will never conflict.
- **🌗 Synchronized Base Theme Writing**: Automatically adapts to underlying configurations (e.g., `~/.codex/config.toml` on macOS). Synchronously switches system base colors and editor themes when applying a skin, and perfectly restores them with one click upon reverting.
- **🧹 Zero-Residue Hard Cleanup**: Features a custom-built universal uninstallation mechanism (`purge-all.mjs`). When switching skins or clicking "Revert Skin", it automatically purges all injected DOM nodes, CSS styles, global state variables, and particle timers, completely preventing cross-style pollution.
- **🎨 Rich Theme Presets**:
  - **Mortal Cultivation · Jade Spirit**: Ink-wash landscapes, Tai Chi auspicious clouds, embodying traditional Chinese aesthetic energy.
  - **Ling Cage · Aurora White Moon Kui Bright wasteland tech style, White Moon Kui 16:9 top-aligned frameless wide-screen portrait, sci-fi texture.
  - **Cyberpunk · Ice Crystal Neon**: Bright, high-contrast cyan & pink grid, corridor geek girl, focused breathing light glow.
  - **Neon Genesis Evangelion · Unit-01 Awakening**: Unit-01 armor in purple-gray, NERV warning interface, orange Absolute Territory (A.T. Field) breathing defense effect.
  - **Hatsune Miku · Leek Song Aurora**: Ice-chive green with holographic notes, slowly falling cherry blossom petals, high-definition diva stage.
  - **Dream Pink/Purple / Chinese Style · Ink Charm**: Classic iridescent visuals paired with traditional brushstrokes.

---

## 💻 Prerequisites

- [Node.js](https://nodejs.org/) 18.0 or higher
- The Codex desktop version or official ChatGPT desktop client installed and running on your system

---

## 🚀 Development & Running

1. Clone or unpack this repository to a local directory:
   ```bash
   cd codex-skin-manager
   ```
2. Install project dependencies:
   ```bash
   npm install
   ```
3. Start the Electron app in development mode:
   ```bash
   npm start
   ```

---

## 📦 Cross-Platform Packaging (Distribution)

This application uses `electron-builder` for packaging. Outputs will be generated in the `dist/` directory.

### 1. Package for macOS (Apple Silicon arm64)
```bash
npm run dist:mac
```
*Build artifact: `dist/ChatGPT皮肤管理-1.0.0-arm64.dmg` (Recommended installer package)*

### 2. Package for Windows (Intel/AMD x64 universal)
```bash
npm run dist:win
```
*Build artifacts: `dist/ChatGPT皮肤管理 Setup 1.0.0.exe` (Installer) and `dist/ChatGPT皮肤管理 1.0.0.exe` (Portable version)*

> [!TIP]
> **Solution for build failures due to domestic network restrictions**:
> When packaging for Windows, frequent 403 errors may occur when pulling `electron` core binaries and `winCodeSign` signing tools due to GitHub rate limiting. Please append the Taobao/Huawei mirror environment variables before the packaging command:
> ```bash
> ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/" ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/" npm run dist:win
> ```

---

## 🛠️ Creating & Adding New Skins

### 1. Skin Directory Structure
Create the following files in the `skins/<your-skin-id>/` directory to auto-load them in the manager:
```text
skins/<your-skin-id>/
├── skin.json                      # Skin configuration file (defines ID, name, desktop light/dark parameters, markers, etc.)
└── assets/
    ├── <your-skin-id>-skin.css    # Custom stylesheet
    ├── renderer-inject.js         # Browser injection logic script (includes ensure and cleanup functions)
    └── <your-skin-id>-reference.png # 16:9 background reference image
```

### 2. Unconfiguration Settings (Anti-Residue)
To ensure the new skin is completely purged during skin switching, please append your new skin's **disable key** (e.g., `__CODEX_YOURSKIN_DISABLED__`), **DOM ID**, **CSS variable name**, and **main page class name** to the `PURGE` constant in [engine/purge-all.mjs](file:///Users/hua/Documents/vhost/codex-t/codex-skin-manager/engine/purge-all.mjs) to maintain the integrity of the uninstall whitelist.

---

## 🔒 Security Declaration

As a skin manager, this software adheres to the strictest security standards in its design:

1. **Non-Invasive Principle**: The application does not use any decompilation, unpacking, or modification of the ChatGPT / Codex core executable code (`app.asar`). All skinning mechanisms rely on the developer debug port provided by native Chromium for dynamic CSS variable injection.
2. **Zero Data Collection**: All skinning logic and network requests are executed on the local loopback port (Localhost). The skin manager itself **contains no network upload code**, and does not collect, intercept, or modify any sensitive credentials such as user chat dialogues, API Tokens, or account passwords. User AI session data remains directly connected to official servers via 100% native secure data streams. Please use with confidence.
3. **Reversible Restoration Guarantee**: Provides a one-click "Revert Skin" mechanism to instantly clear all skin modification traces from memory and persistent configurations at any time, seamlessly restoring the official client to its original factory state.

---

## 📄 License & Copyright Notice

- **Open Source License**: This project is released under the **MIT License**. We welcome developers to use it for learning, research, and secondary development.
- **Fan Work Copyright Notice**: The theme packs and original artwork wallpapers built into this software (including but not limited to anime character images such as Hatsune Miku, EVA Unit-01, Ling Cage's White Moon Kui, etc.) are **fan-made secondary creations and aesthetic packs**. All related character images, logos, and anime asset copyrights belong to their respective original copyright holders, publishers, and production committees. Please do not use the anime assets in this software for any illegal commercial purposes.
