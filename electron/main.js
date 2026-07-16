const { app, BrowserWindow, ipcMain, shell, protocol, net, dialog } = require("electron");
const path = require("path");
const { pathToFileURL } = require("url");
const manager = require("../engine/manager");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "skin-asset",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
      stream: true,
    },
  },
]);

let mainWindow = null;

function createWindow() {
  const iconPath = path.join(__dirname, "..", "logo.png");
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 720,
    minWidth: 880,
    minHeight: 600,
    title: "ChatGPT皮肤管理",
    backgroundColor: "#f5f6fa",
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (process.platform === "darwin" && app.dock) {
    try {
      app.dock.setIcon(iconPath);
    } catch {}
  }
  mainWindow.loadFile(path.join(__dirname, "..", "src", "index.html"));
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function registerSkinProtocol() {
  protocol.handle("skin-asset", (request) => {
    try {
      const url = new URL(request.url);
      // skin-asset://local/<skinId>/art
      const parts = url.pathname.replace(/^\/+/, "").split("/").filter(Boolean);
      // hostname may be "local", pathname "/dream/art"
      // or some platforms put all in pathname
      let skinId = parts[0];
      let kind = parts[1] || "art";
      if (url.hostname && url.hostname !== "local" && !skinId) {
        skinId = url.hostname;
        kind = parts[0] || "art";
      }
      if (url.hostname === "local" && parts.length >= 2) {
        skinId = parts[0];
        kind = parts[1];
      }
      const filePath = manager.resolveSkinAsset(skinId, kind);
      return net.fetch(pathToFileURL(filePath).toString());
    } catch (error) {
      return new Response(`Asset not found: ${error.message}`, {
        status: 404,
        headers: { "content-type": "text/plain" },
      });
    }
  });
}

app.whenReady().then(() => {
  registerSkinProtocol();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("status", async () => manager.getStatus());
ipcMain.handle("detect", async () => manager.detectCodex());
ipcMain.handle("apply", async (_e, skinId, opts) => manager.applySkin(skinId, opts || {}));
ipcMain.handle("restore", async (_e, opts) => manager.restoreSkin(opts || {}));
ipcMain.handle("choose-app", async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: "选择 ChatGPT / Codex 客户端",
    properties: ["openFile"],
    filters:
      process.platform === "win32"
        ? [{ name: "可执行文件", extensions: ["exe"] }]
        : process.platform === "darwin"
          ? [{ name: "应用", extensions: ["app"] }]
          : [{ name: "全部", extensions: ["*"] }],
  });
  if (canceled || !filePaths?.length) return { canceled: true };
  return manager.setConfiguredAppPath(filePaths[0]);
});
ipcMain.handle("clear-app-path", async () => manager.setConfiguredAppPath(null));
ipcMain.handle("open-path", async (_e, target) => {
  if (!target) return;
  await shell.openPath(target);
});
ipcMain.handle("open-external", async (_e, url) => {
  if (!url) return;
  await shell.openExternal(url);
});

ipcMain.handle("export-skin", async (_e, skinId) => {
  const skin = manager.getSkin(skinId);
  const defaultName = `${skin.id || "skin"}.cgskin`;
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: "导出皮肤",
    defaultPath: defaultName,
    filters: [
      { name: "ChatGPT 皮肤包", extensions: ["cgskin"] },
      { name: "ZIP", extensions: ["zip"] },
    ],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  return manager.exportSkin(skinId, filePath);
});

ipcMain.handle("import-skin", async () => {
  // 1) 先警告
  const pre = await dialog.showMessageBox(mainWindow, {
    type: "warning",
    buttons: ["继续选择文件", "取消"],
    defaultId: 0,
    cancelId: 1,
    title: "导入皮肤安全提示",
    message: "确定要导入外部皮肤包吗？",
    detail:
      "皮肤包可包含脚本（renderer-inject.js），换肤时会在 ChatGPT 界面中执行。\n\n" +
      "可能带来的风险：\n" +
      "• 读取或改动页面内容\n" +
      "• 伪装界面 / 诱导操作\n" +
      "• 在允许时发起网络请求\n\n" +
      "请只导入你自己导出的，或完全信任的来源。",
  });
  if (pre.response !== 0) return { ok: false, canceled: true };

  // 2) 选文件
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: "导入皮肤",
    properties: ["openFile"],
    filters: [
      { name: "ChatGPT 皮肤包", extensions: ["cgskin", "zip"] },
      { name: "所有文件", extensions: ["*"] },
    ],
  });
  if (canceled || !filePaths?.length) return { ok: false, canceled: true };

  // 3) 解析并二次确认（含脚本哈希摘要）
  const info = manager.inspectSkinPackage(filePaths[0]);
  const riskText = (info.risks || []).map((r) => `• ${r}`).join("\n");
  const hashShort = `${info.injectSha256.slice(0, 16)}…${info.injectSha256.slice(-8)}`;
  const confirm = await dialog.showMessageBox(mainWindow, {
    type: "warning",
    buttons: ["确认导入", "取消"],
    defaultId: 1,
    cancelId: 1,
    title: "确认导入此皮肤？",
    message: `即将导入「${info.name}」`,
    detail:
      `文件：${info.fileName}\n` +
      `ID：${info.skinId}\n` +
      `脚本：${info.injectPath}（${info.injectBytes} 字节）\n` +
      `脚本 SHA-256：${hashShort}\n\n` +
      `安全检查：\n${riskText}\n\n` +
      `${info.warning}\n\n` +
      "哈希用于核对脚本是否被改动；当前版本不会自动联网验签。",
  });
  if (confirm.response !== 0) return { ok: false, canceled: true };

  const result = manager.importSkin(filePaths[0], { overwrite: true });
  return { ...result, inspect: info };
});

ipcMain.handle("choose-wallpaper", async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: "选择主题壁纸",
    properties: ["openFile"],
    filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
  });
  return canceled || !filePaths?.length ? { canceled: true } : { path: filePaths[0], name: path.basename(filePaths[0]) };
});

ipcMain.handle("design-wallpaper", async (_e, payload = {}) => manager.createWallpaperSkin(payload));

ipcMain.handle("delete-skin", async (_e, skinId) => manager.deleteUserSkin(skinId));
ipcMain.handle("reveal-export", async (_e, filePath) => {
  if (filePath) shell.showItemInFolder(filePath);
});
