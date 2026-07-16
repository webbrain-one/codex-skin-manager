const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("skinAPI", {
  status: () => ipcRenderer.invoke("status"),
  detect: () => ipcRenderer.invoke("detect"),
  apply: (skinId, opts) => ipcRenderer.invoke("apply", skinId, opts),
  restore: (opts) => ipcRenderer.invoke("restore", opts),
  openPath: (p) => ipcRenderer.invoke("open-path", p),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  exportSkin: (skinId) => ipcRenderer.invoke("export-skin", skinId),
  importSkin: () => ipcRenderer.invoke("import-skin"),
  chooseWallpaper: () => ipcRenderer.invoke("choose-wallpaper"),
  designWallpaper: (payload) => ipcRenderer.invoke("design-wallpaper", payload),
  deleteSkin: (skinId) => ipcRenderer.invoke("delete-skin", skinId),
  revealExport: (filePath) => ipcRenderer.invoke("reveal-export", filePath),
  chooseApp: () => ipcRenderer.invoke("choose-app"),
  clearAppPath: () => ipcRenderer.invoke("clear-app-path"),
});
