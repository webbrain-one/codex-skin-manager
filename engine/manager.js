const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { spawn, execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

// 打包后 engine/skins 在 app.asar.unpacked，外部 node 进程必须用真实磁盘路径
function toRealResourcePath(p) {
  if (!p || typeof p !== "string") return p;
  if (!/[\\/]app\.asar([\\/]|$)/.test(p)) return p;
  const unpacked = p
    .replace(/[\\/]app\.asar([\\/])/g, `${path.sep}app.asar.unpacked$1`)
    .replace(/[\\/]app\.asar$/g, `${path.sep}app.asar.unpacked`);
  try {
    if (fs.existsSync(unpacked)) return unpacked;
  } catch {}
  return p;
}

function resolveRoot() {
  // 安装版 Electron：优先 resources/app.asar.unpacked
  if (process.resourcesPath && process.versions?.electron) {
    const unpacked = path.join(process.resourcesPath, "app.asar.unpacked");
    try {
      if (
        fs.existsSync(path.join(unpacked, "engine")) ||
        fs.existsSync(path.join(unpacked, "skins"))
      ) {
        return unpacked;
      }
    } catch {}
  }
  return toRealResourcePath(path.resolve(__dirname, ".."));
}

const ROOT = resolveRoot();
const BUNDLED_SKINS_DIR = toRealResourcePath(path.join(ROOT, "skins"));
const ENGINE_DIR = toRealResourcePath(path.join(ROOT, "engine"));
const STATE_ROOT = path.join(
  process.env.CODEX_SKIN_MANAGER_STATE ||
    (process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "CodexSkinManager")
      : path.join(os.homedir(), "Library", "Application Support", "CodexSkinManager"))
);
// 用户导入的皮肤放可写目录（打包后 app 目录可能只读）
const USER_SKINS_DIR = path.join(STATE_ROOT, "skins");
const STATE_PATH = path.join(STATE_ROOT, "state.json");
const SETTINGS_PATH = path.join(STATE_ROOT, "settings.json");
const CONFIG_PATH = process.env.CODEX_CONFIG_PATH || path.join(os.homedir(), ".codex", "config.toml");
const BACKUP_PATH = path.join(STATE_ROOT, "config.before-skin-manager.toml");
// 所有皮肤共用一个调试端口，切换皮肤时不必反复重启 ChatGPT
const SHARED_PORT = Number(process.env.CODEX_SKIN_PORT || 9335);
const SKIN_PACKAGE_VERSION = 1;

function readSettings() {
  ensureStateDir();
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf8"));
  } catch {
    return {};
  }
}

function writeSettings(next) {
  ensureStateDir();
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next || {}, null, 2) + "\n");
  return next || {};
}

function getConfiguredAppPath() {
  const fromEnv = process.env.CODEX_APP_PATH;
  if (fromEnv && String(fromEnv).trim()) return String(fromEnv).trim();
  const fromFile = readSettings().appPath;
  return fromFile && String(fromFile).trim() ? String(fromFile).trim() : null;
}

function setConfiguredAppPath(appPath) {
  const settings = readSettings();
  if (appPath && String(appPath).trim()) settings.appPath = String(appPath).trim();
  else delete settings.appPath;
  writeSettings(settings);
  return { ok: true, appPath: settings.appPath || null };
}

function pathLooksLikeExe(p) {
  if (!p || typeof p !== "string") return false;
  try {
    if (fs.existsSync(p)) return true;
  } catch {}
  // WindowsApps 在部分机器上 existsSync 会失败，但 Store 激活仍可用
  return /[\\/]WindowsApps[\\/].+\.exe$/i.test(p);
}

function ensureStateDir() {
  fs.mkdirSync(STATE_ROOT, { recursive: true });
  fs.mkdirSync(USER_SKINS_DIR, { recursive: true });
}

function skinDirs() {
  return [BUNDLED_SKINS_DIR, USER_SKINS_DIR];
}

function safeSkinId(id) {
  return String(id || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function readState() {
  ensureStateDir();
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
  } catch {
    return null;
  }
}

function writeState(state) {
  ensureStateDir();
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + "\n");
}

function readSkinFromDir(dir, source) {
  const manifestPath = path.join(dir, "skin.json");
  if (!fs.existsSync(manifestPath)) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (!manifest.id) manifest.id = path.basename(dir);
    return {
      ...manifest,
      dir,
      source, // bundled | user
      builtin: source === "bundled",
    };
  } catch {
    return null;
  }
}

function listSkins() {
  ensureStateDir();
  const map = new Map();
  // 内置先加载，用户皮肤同 id 可覆盖
  for (const [dirRoot, source] of [
    [BUNDLED_SKINS_DIR, "bundled"],
    [USER_SKINS_DIR, "user"],
  ]) {
    if (!fs.existsSync(dirRoot)) continue;
    for (const d of fs.readdirSync(dirRoot, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const skin = readSkinFromDir(path.join(dirRoot, d.name), source);
      if (skin?.id) map.set(skin.id, skin);
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "zh"));
}

function getSkin(id) {
  const skin = listSkins().find((s) => s.id === id);
  if (!skin) throw new Error(`Skin not found: ${id}`);
  return skin;
}

function validateSkinManifest(manifest, skinDir) {
  if (!manifest || typeof manifest !== "object") throw new Error("skin.json 无效");
  if (!manifest.id) throw new Error("skin.json 缺少 id");
  if (!manifest.name) throw new Error("skin.json 缺少 name");
  if (!manifest.assets?.css || !manifest.assets?.inject || !manifest.assets?.art) {
    throw new Error("skin.json 缺少 assets.css / inject / art");
  }
  if (!manifest.markers?.rootClass || !manifest.markers?.styleId || !manifest.markers?.stateKey) {
    throw new Error("skin.json 缺少 markers 字段");
  }
  for (const rel of [manifest.assets.css, manifest.assets.inject, manifest.assets.art]) {
    const abs = path.join(skinDir, rel);
    if (!fs.existsSync(abs)) throw new Error(`缺少资源文件：${rel}`);
  }
  return true;
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(from, to);
    else fs.copyFileSync(from, to);
  }
}

function rmDirRecursive(dir) {
  if (!fs.existsSync(dir)) return;
  fs.rmSync(dir, { recursive: true, force: true });
}

function exportSkin(skinId, outputPath) {
  const AdmZip = require("adm-zip");
  const skin = getSkin(skinId);
  validateSkinManifest(skin, skin.dir);

  const zip = new AdmZip();
  // 包内统一以 skin/ 为根，方便导入
  const addDir = (dir, zipPrefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const zpath = `${zipPrefix}/${entry.name}`.replace(/\\/g, "/");
      if (entry.isDirectory()) addDir(full, zpath);
      else zip.addLocalFile(full, path.posix.dirname(zpath), entry.name);
    }
  };
  addDir(skin.dir, "skin");

  // 额外写入包装信息
  const meta = {
    format: "chatgpt-skin",
    version: SKIN_PACKAGE_VERSION,
    exportedAt: new Date().toISOString(),
    skinId: skin.id,
    skinName: skin.name,
  };
  zip.addFile("package.json", Buffer.from(JSON.stringify(meta, null, 2), "utf8"));

  const out = outputPath.endsWith(".cgskin") || outputPath.endsWith(".zip")
    ? outputPath
    : `${outputPath}.cgskin`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  zip.writeZip(out);
  return { ok: true, path: out, skinId: skin.id, name: skin.name };
}

function resolveSkinDirFromExtracted(tmpRoot) {
  let skinDir = path.join(tmpRoot, "skin");
  if (fs.existsSync(path.join(skinDir, "skin.json"))) return skinDir;
  if (fs.existsSync(path.join(tmpRoot, "skin.json"))) return tmpRoot;
  const found = fs
    .readdirSync(tmpRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(tmpRoot, d.name))
    .find((d) => fs.existsSync(path.join(d, "skin.json")));
  if (!found) throw new Error("皮肤包中未找到 skin.json");
  return found;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function inspectSkinPackage(packagePath) {
  const AdmZip = require("adm-zip");
  if (!packagePath || !fs.existsSync(packagePath)) {
    throw new Error("找不到皮肤包文件");
  }
  ensureStateDir();
  const zip = new AdmZip(packagePath);
  const entries = zip.getEntries().filter((e) => !e.isDirectory);
  if (!entries.length) throw new Error("皮肤包是空的");

  const tmpRoot = path.join(STATE_ROOT, `.inspect-${Date.now()}`);
  rmDirRecursive(tmpRoot);
  fs.mkdirSync(tmpRoot, { recursive: true });
  try {
    zip.extractAllTo(tmpRoot, true);
    const skinDir = resolveSkinDirFromExtracted(tmpRoot);
    const manifest = JSON.parse(fs.readFileSync(path.join(skinDir, "skin.json"), "utf8"));
    validateSkinManifest(manifest, skinDir);

    const injectPath = path.join(skinDir, manifest.assets.inject);
    const cssPath = path.join(skinDir, manifest.assets.css);
    const artPath = path.join(skinDir, manifest.assets.art);
    const injectCode = fs.readFileSync(injectPath, "utf8");
    const risks = [];
    const lower = injectCode.toLowerCase();
    if (/fetch\s*\(|xmlhttprequest|websocket|navigator\.sendbeacon/.test(lower)) {
      risks.push("脚本可能发起网络请求");
    }
    if (/localstorage|indexeddb|document\.cookie|sessionstorage/.test(lower)) {
      risks.push("脚本可能读写本地存储");
    }
    if (/eval\s*\(|new\s+function|function\s*\(\s*["']return/.test(lower)) {
      risks.push("脚本包含动态执行代码（eval 等）");
    }
    if (/child_process|require\s*\(|process\.|fs\.|nw\.|electron/.test(injectCode)) {
      risks.push("脚本疑似尝试访问系统能力");
    }
    if (!risks.length) risks.push("未发现明显高危模式（不能保证绝对安全）");

    return {
      ok: true,
      path: packagePath,
      fileName: path.basename(packagePath),
      skinId: safeSkinId(manifest.id),
      name: manifest.name || manifest.id,
      description: manifest.description || "",
      files: entries.map((e) => e.entryName).slice(0, 40),
      fileCount: entries.length,
      hasInject: true,
      injectPath: manifest.assets.inject,
      injectSha256: sha256File(injectPath),
      injectBytes: fs.statSync(injectPath).size,
      cssBytes: fs.existsSync(cssPath) ? fs.statSync(cssPath).size : 0,
      artBytes: fs.existsSync(artPath) ? fs.statSync(artPath).size : 0,
      risks,
      warning:
        "皮肤包内的脚本会在 ChatGPT 界面中执行，权限接近页面脚本。请只导入你信任的来源。",
    };
  } finally {
    rmDirRecursive(tmpRoot);
  }
}

function importSkin(packagePath, { overwrite = true } = {}) {
  const AdmZip = require("adm-zip");
  if (!packagePath || !fs.existsSync(packagePath)) {
    throw new Error("找不到皮肤包文件");
  }
  ensureStateDir();

  const zip = new AdmZip(packagePath);
  const entries = zip.getEntries();
  if (!entries.length) throw new Error("皮肤包是空的");

  const tmpRoot = path.join(STATE_ROOT, `.import-${Date.now()}`);
  rmDirRecursive(tmpRoot);
  fs.mkdirSync(tmpRoot, { recursive: true });

  try {
    zip.extractAllTo(tmpRoot, true);
    const skinDir = resolveSkinDirFromExtracted(tmpRoot);

    const manifest = JSON.parse(fs.readFileSync(path.join(skinDir, "skin.json"), "utf8"));
    validateSkinManifest(manifest, skinDir);
    const id = safeSkinId(manifest.id);
    if (!id) throw new Error("皮肤 id 不合法");
    manifest.id = id;

    const injectPath = path.join(skinDir, manifest.assets.inject);
    const injectSha256 = sha256File(injectPath);

    const targetDir = path.join(USER_SKINS_DIR, id);
    if (fs.existsSync(targetDir)) {
      if (!overwrite) throw new Error(`皮肤「${id}」已存在`);
      rmDirRecursive(targetDir);
    }

    // 写回规范化 id
    fs.writeFileSync(path.join(skinDir, "skin.json"), JSON.stringify(manifest, null, 2) + "\n");
    copyDirRecursive(skinDir, targetDir);
    validateSkinManifest(
      JSON.parse(fs.readFileSync(path.join(targetDir, "skin.json"), "utf8")),
      targetDir
    );

    // 记录导入摘要，便于用户核对
    const metaPath = path.join(targetDir, ".import-meta.json");
    fs.writeFileSync(
      metaPath,
      JSON.stringify(
        {
          importedAt: new Date().toISOString(),
          from: path.basename(packagePath),
          injectSha256,
          warning: "imported package may execute script in ChatGPT renderer",
        },
        null,
        2
      ) + "\n"
    );

    return {
      ok: true,
      skinId: id,
      name: manifest.name,
      dir: targetDir,
      overwritten: overwrite,
      injectSha256,
    };
  } finally {
    rmDirRecursive(tmpRoot);
  }
}



function createWallpaperSkin({ baseSkinId = "dream", imagePath, name, position = "right center", fit = "cover", accent = "#8b7cff", background = "#f7f8fc", text = "#202536", panel = "#ffffff", font = "system", radius = 16, overlay = 12, opacity = 92 } = {}) {
  ensureStateDir();
  const base = getSkin(baseSkinId);
  if (!imagePath || !fs.existsSync(imagePath)) throw new Error("请选择一张壁纸");
  const stat = fs.statSync(imagePath);
  if (!stat.isFile() || stat.size < 1 || stat.size > 50 * 1024 * 1024) throw new Error("壁纸必须小于 50 MB");
  const ext = path.extname(imagePath).toLowerCase();
  const mime = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" }[ext];
  if (!mime) throw new Error("仅支持 PNG、JPEG 或 WebP 壁纸");
  const safeName = String(name || `${base.name} · 壁纸版`).trim().slice(0, 80) || `${base.name} · 壁纸版`;
  let id = safeSkinId(`${base.id}-${safeName}`) || `wallpaper-${Date.now()}`;
  if (id === base.id) id = `${base.id}-wallpaper-${Date.now()}`;
  const targetDir = path.join(USER_SKINS_DIR, id);
  if (fs.existsSync(targetDir)) throw new Error(`主题「${safeName}」已存在，请换一个名称`);
  const validPosition = /^(left|center|right)(?:\s+(top|center|bottom))?$/.test(position) ? position : "right center";
  const validFit = fit === "contain" ? "contain" : "cover";
  const tmp = path.join(USER_SKINS_DIR, `.wallpaper-${process.pid}-${Date.now()}`);
  try {
    copyDirRecursive(base.dir, tmp);
    const oldArt = path.join(tmp, base.assets.art);
    const artName = `wallpaper${ext === ".jpeg" ? ".jpg" : ext}`;
    const artRel = `assets/${artName}`;
    const newArt = path.join(tmp, artRel);
    fs.copyFileSync(imagePath, newArt);
    if (path.resolve(oldArt) !== path.resolve(newArt)) fs.rmSync(oldArt, { force: true });
    const manifestPath = path.join(tmp, "skin.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.id = id;
    manifest.name = safeName;
    manifest.nameEn = safeName;
    manifest.description = "自定义壁纸主题，可自由调整颜色、字体与界面细节。";
    manifest.version = String(manifest.version || "1.0.0");
    manifest.tags = [...new Set([...(manifest.tags || []), "自定义壁纸"])];
    manifest.assets.art = artRel;
    manifest.assets.artMime = mime;
    const root = manifest.markers.rootClass;
    const cssPath = path.join(tmp, manifest.assets.css);
    const css = fs.readFileSync(cssPath, "utf8");
    const hex = (value, fallback) => /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : fallback;
    const safeRadius = Math.max(0, Math.min(32, Number(radius) || 16));
    const safeOverlay = Math.max(0, Math.min(70, Number(overlay) || 0));
    const safeOpacity = Math.max(55, Math.min(100, Number(opacity) || 92));
    const fonts = { system: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', sans: '"Inter", "PingFang SC", "Microsoft YaHei", sans-serif', serif: '"Songti SC", "STSong", serif', mono: '"SF Mono", "Cascadia Code", monospace' };
    const fontStack = fonts[font] || fonts.system;
    const customCss = `\n\n/* Wallpaper Designer: user-authored visual settings. */\nhtml.${root} { --designer-accent: ${hex(accent, '#8b7cff')}; --designer-bg: ${hex(background, '#f7f8fc')}; --designer-text: ${hex(text, '#202536')}; --designer-panel: ${hex(panel, '#ffffff')}; --designer-panel-alpha: ${safeOpacity / 100}; --designer-radius: ${safeRadius}px; }\nhtml.${root} body { color: var(--designer-text) !important; font-family: ${fontStack} !important; background-color: var(--designer-bg) !important; }\nhtml.${root} body::after { content: ""; position: fixed; inset: 0; z-index: -1; pointer-events: none; background: rgba(0,0,0,${safeOverlay / 100}) !important; }\nhtml.${root} main.main-surface { background-color: color-mix(in srgb, var(--designer-panel) calc(var(--designer-panel-alpha) * 100%), transparent) !important; border-radius: var(--designer-radius) !important; }\nhtml.${root} button, html.${root} [role="button"] { border-radius: var(--designer-radius) !important; }\nhtml.${root} a, html.${root} [data-state="active"], html.${root} [aria-current="page"] { color: var(--designer-accent) !important; }\nhtml.${root} main.main-surface { background-image: linear-gradient(rgba(0,0,0,${safeOverlay / 100}), rgba(0,0,0,${safeOverlay / 100})), var(${manifest.markers.artVar}) !important; background-position: ${validPosition} !important; background-size: ${validFit} !important; background-repeat: no-repeat !important; }\nhtml.${root} .${manifest.markers.homeClass} > div:first-child > div:first-child > div:first-child { background-image: linear-gradient(rgba(0,0,0,${safeOverlay / 100}), rgba(0,0,0,${safeOverlay / 100})), var(${manifest.markers.artVar}) !important; background-position: ${validPosition} !important; background-size: ${validFit} !important; background-repeat: no-repeat !important; }\n`;
    fs.writeFileSync(cssPath, `${css}${customCss}`);
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    validateSkinManifest(manifest, tmp);
    rmDirRecursive(targetDir);
    fs.renameSync(tmp, targetDir);
    return { ok: true, skinId: id, name: safeName, baseSkinId: base.id, dir: targetDir };
  } finally { rmDirRecursive(tmp); }
}

function deleteUserSkin(skinId) {
  const skin = getSkin(skinId);
  if (skin.builtin || skin.source === "bundled") {
    // 若用户覆盖了内置，只删用户目录
    const userDir = path.join(USER_SKINS_DIR, skinId);
    if (fs.existsSync(userDir)) {
      rmDirRecursive(userDir);
      return { ok: true, skinId, removed: "user-override" };
    }
    throw new Error("内置皮肤不能删除，只能导出");
  }
  const userDir = path.join(USER_SKINS_DIR, skinId);
  if (!fs.existsSync(userDir)) throw new Error("未找到可删除的用户皮肤");
  rmDirRecursive(userDir);
  return { ok: true, skinId, removed: "user" };
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function testDebugPort(port) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1000);
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const targets = await res.json();
    return Array.isArray(targets) && targets.some((t) => t?.type === "page" && String(t.url || "").startsWith("app://"));
  } catch {
    return false;
  }
}

function expandConfiguredPath(p) {
  if (!p) return null;
  if (process.platform === "darwin") {
    for (const exe of [
      path.join(p, "Contents/MacOS/ChatGPT"),
      path.join(p, "Contents/MacOS/Codex"),
      p,
    ]) {
      if (fs.existsSync(exe)) return exe;
    }
    return null;
  }
  if (process.platform === "win32") {
    for (const exe of [
      p,
      path.join(p, "ChatGPT.exe"),
      path.join(p, "Codex.exe"),
      path.join(p, "app", "ChatGPT.exe"),
      path.join(p, "app", "Codex.exe"),
    ]) {
      if (pathLooksLikeExe(exe)) return exe;
    }
    return null;
  }
  return fs.existsSync(p) ? p : null;
}

function resolveCodexExe() {
  const configured = getConfiguredAppPath();
  if (configured) {
    const hit = expandConfiguredPath(configured);
    if (hit) return hit;
  }

  if (process.platform === "darwin") {
    const candidates = [
      "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT",
      "/Applications/Codex.app/Contents/MacOS/Codex",
      "/Applications/Codex.app/Contents/MacOS/ChatGPT",
      path.join(os.homedir(), "Applications/ChatGPT.app/Contents/MacOS/ChatGPT"),
    ];
    for (const c of candidates) if (fs.existsSync(c)) return c;
    return null;
  }

  if (process.platform === "win32") {
    // 同步快速探测；完整探测走 resolveWindowsCodexExe
    return { type: "windows-resolve" };
  }

  return null;
}

function windowsExeCandidates() {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const userProfile = process.env.USERPROFILE || os.homedir();
  return [
    path.join(local, "Programs", "ChatGPT", "ChatGPT.exe"),
    path.join(local, "Programs", "Codex", "Codex.exe"),
    path.join(local, "Programs", "chatgpt", "ChatGPT.exe"),
    path.join(local, "Programs", "OpenAI", "ChatGPT", "ChatGPT.exe"),
    path.join(local, "Programs", "OpenAI", "Codex", "Codex.exe"),
    path.join(local, "Microsoft", "WindowsApps", "ChatGPT.exe"),
    path.join(local, "Microsoft", "WindowsApps", "Codex.exe"),
    path.join(pf, "ChatGPT", "ChatGPT.exe"),
    path.join(pf, "Codex", "Codex.exe"),
    path.join(pf, "OpenAI", "ChatGPT", "ChatGPT.exe"),
    path.join(pf, "OpenAI", "Codex", "Codex.exe"),
    path.join(pf86, "ChatGPT", "ChatGPT.exe"),
    path.join(pf86, "Codex", "Codex.exe"),
    path.join(userProfile, "AppData", "Local", "Programs", "ChatGPT", "ChatGPT.exe"),
  ];
}

function powershellExe() {
  const root = process.env.SystemRoot || "C:\\Windows";
  const candidates = [
    path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    path.join(root, "SysWOW64", "WindowsPowerShell", "v1.0", "powershell.exe"),
    "powershell.exe",
  ];
  for (const c of candidates) {
    try {
      if (c === "powershell.exe" || fs.existsSync(c)) return c;
    } catch {}
  }
  return "powershell.exe";
}

function runPowerShell(script, timeout = 20000) {
  // EncodedCommand 避免 join/引号把脚本拆坏（Win 上常见）
  const encoded = Buffer.from(String(script).replace(/^\uFEFF/, ""), "utf16le").toString("base64");
  return execFileAsync(
    powershellExe(),
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    { windowsHide: true, timeout, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }
  );
}

function firstNonEmptyLine(stdout) {
  return String(stdout || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !/^WARNING:/i.test(s))
    .find(Boolean);
}

async function resolveWindowsCodexExe() {
  const configured = getConfiguredAppPath();
  if (configured) {
    const hit = expandConfiguredPath(configured);
    if (hit) return hit;
  }

  for (const g of windowsExeCandidates()) {
    if (g && pathLooksLikeExe(g)) return g;
  }

  // 一次 PowerShell 聚合探测：运行中进程 → Store → 开始菜单 → 注册表
  try {
    const { stdout } = await runPowerShell(`
$ErrorActionPreference = 'SilentlyContinue'
function Out-First([string]$p) {
  if ($p -and (Test-Path -LiteralPath $p)) { Write-Output $p; exit 0 }
}

# 1) 已运行进程（最可靠）
Get-CimInstance Win32_Process -Filter "Name = 'ChatGPT.exe' OR Name = 'Codex.exe'" |
  ForEach-Object {
    if ($_.ExecutablePath) { Out-First $_.ExecutablePath }
  }

# 2) Microsoft Store / AppX
$pkgs = @()
foreach ($n in @('OpenAI.Codex','OpenAI.ChatGPT','OpenAI.ChatGPT-Desktop')) {
  $pkgs += Get-AppxPackage -Name $n
}
$pkgs += Get-AppxPackage | Where-Object {
  $_.Name -match 'ChatGPT|Codex' -or $_.PackageFamilyName -match 'OpenAI'
}
$p = $pkgs | Sort-Object Version -Descending | Select-Object -First 1
if ($p) {
  foreach ($rel in @('app\\ChatGPT.exe','app\\Codex.exe','ChatGPT.exe','Codex.exe')) {
    Out-First (Join-Path $p.InstallLocation $rel)
  }
  # 即使 Test-Path 失败，也输出常见路径（部分机子 ACL 导致探测假阴性）
  $guess = Join-Path $p.InstallLocation 'app\\ChatGPT.exe'
  if ($guess) { Write-Output $guess; exit 0 }
}

# 3) 开始菜单快捷方式
$shell = New-Object -ComObject WScript.Shell
$lnkRoots = @(
  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'),
  (Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs')
)
Get-ChildItem -Path $lnkRoots -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match 'ChatGPT|Codex|OpenAI' } |
  ForEach-Object {
    try {
      $s = $shell.CreateShortcut($_.FullName)
      if ($s.TargetPath) { Out-First $s.TargetPath }
    } catch {}
  }

# 4) 卸载注册表
$keys = @(
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
Get-ItemProperty $keys | Where-Object { $_.DisplayName -match 'ChatGPT|Codex|OpenAI' } | ForEach-Object {
  if ($_.DisplayIcon) {
    $icon = ($_.DisplayIcon -replace ',\\d+$','')
    Out-First $icon
  }
  if ($_.InstallLocation) {
    foreach ($name in @('ChatGPT.exe','Codex.exe','app\\ChatGPT.exe','app\\Codex.exe')) {
      Out-First (Join-Path $_.InstallLocation $name)
    }
  }
}
`);
    const exe = firstNonEmptyLine(stdout);
    if (exe && pathLooksLikeExe(exe)) return exe;
    // Store 路径：即使 existsSync 失败也返回，后续走 AUMID 启动
    if (exe && /[\\/]WindowsApps[\\/]/i.test(exe)) return exe;
  } catch {
    // fall through
  }

  return null;
}

async function findCodexMainPids() {
  if (process.platform === "darwin") {
    try {
      const { stdout } = await execFileAsync("pgrep", [
        "-f",
        "/Applications/ChatGPT\\.app/Contents/MacOS/ChatGPT|/Applications/Codex\\.app/Contents/MacOS/(ChatGPT|Codex)|/ChatGPT\\.app/Contents/MacOS/ChatGPT",
      ]);
      return String(stdout)
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(Number);
    } catch {
      return [];
    }
  }
  if (process.platform === "win32") {
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          // 不强制 MainWindowHandle：托盘/启动中进程也要识别
          "Get-Process -Name ChatGPT, Codex -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id",
        ],
        { windowsHide: true }
      );
      return String(stdout)
        .trim()
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map(Number);
    } catch {
      return [];
    }
  }
  return [];
}

async function stopCodex() {
  if (process.platform === "darwin") {
    try {
      await execFileAsync("osascript", ["-e", 'tell application "ChatGPT" to quit']);
    } catch {}
    try {
      await execFileAsync("osascript", ["-e", 'tell application "Codex" to quit']);
    } catch {}
    await sleep(600);
    let pids = await findCodexMainPids();
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {}
    }
    await sleep(350);
    pids = await findCodexMainPids();
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
    return;
  }
  if (process.platform === "win32") {
    // Store/Electron 若未彻底退出，再次激活不会带上 --remote-debugging-port
    for (const image of ["ChatGPT.exe", "Codex.exe"]) {
      try {
        await execFileAsync("taskkill", ["/F", "/IM", image, "/T"], {
          windowsHide: true,
          timeout: 15000,
        });
      } catch {}
    }
    try {
      await runPowerShell(`
$ErrorActionPreference = 'SilentlyContinue'
Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '^(ChatGPT|Codex)\\.exe$' -or
  ($_.ExecutablePath -and $_.ExecutablePath -match 'OpenAI\\.(Codex|ChatGPT)|\\\\ChatGPT\\.exe$|\\\\Codex\\.exe$')
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}
`);
    } catch {}
    for (let i = 0; i < 40; i++) {
      const left = await findCodexMainPids();
      if (!left.length) break;
      await sleep(150);
    }
    await sleep(500);
  }
}

/** 把皮肤拷到可写真实目录，避免安装版 asar/权限导致读不到立绘 */
function materializeSkin(skin) {
  if (!skin?.dir || !skin?.id) return skin;
  ensureStateDir();
  const destRoot = path.join(STATE_ROOT, "runtime-skins", safeSkinId(skin.id));
  const stampPath = path.join(destRoot, ".src");
  let needCopy = true;
  try {
    if (fs.existsSync(path.join(destRoot, "skin.json")) && fs.existsSync(stampPath)) {
      const prev = fs.readFileSync(stampPath, "utf8").trim();
      if (prev === path.resolve(skin.dir)) needCopy = false;
    }
  } catch {}
  if (needCopy) {
    try {
      fs.rmSync(destRoot, { recursive: true, force: true });
    } catch {}
    copyDirRecursive(skin.dir, destRoot);
    try {
      fs.writeFileSync(stampPath, path.resolve(skin.dir));
    } catch {}
  }
  // 校验关键资源
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(destRoot, "skin.json"), "utf8"));
    for (const rel of [manifest.assets?.css, manifest.assets?.inject, manifest.assets?.art]) {
      if (!rel || !fs.existsSync(path.join(destRoot, rel))) {
        throw new Error(`皮肤资源缺失: ${rel || "?"}`);
      }
    }
  } catch (e) {
    // 强制再拷一次
    try {
      fs.rmSync(destRoot, { recursive: true, force: true });
    } catch {}
    copyDirRecursive(skin.dir, destRoot);
    fs.writeFileSync(stampPath, path.resolve(skin.dir));
  }
  return { ...skin, dir: destRoot };
}

function appendDiag(line) {
  try {
    ensureStateDir();
    fs.appendFileSync(
      path.join(STATE_ROOT, "diag.log"),
      `[${new Date().toISOString()}] ${line}\n`
    );
  } catch {}
}

async function waitForDebugPort(port, timeoutMs = 28000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await testDebugPort(port)) return true;
    await sleep(250);
  }
  return false;
}

async function ensureDebugPort(port, { restart = true } = {}) {
  if (await testDebugPort(port)) return true;

  const running = (await findCodexMainPids()).length > 0;
  if (running && !restart) {
    throw new Error("ChatGPT 正在运行，需要重启后才能换肤。请勾选自动重启后再试。");
  }

  // 无调试端口时必须先彻底退出再带端口启动（Store 复用旧进程会丢参数）
  if (running || restart) {
    appendDiag(`ensureDebugPort: stop then launch port=${port} running=${running}`);
    await stopCodex();
    await sleep(700);
  }

  await launchCodex(port);
  if (await waitForDebugPort(port, 20000)) return true;

  // 再强杀重试一次
  appendDiag("ensureDebugPort: retry hard relaunch");
  await stopCodex();
  await sleep(1000);
  await launchCodex(port);
  if (await waitForDebugPort(port, 25000)) return true;

  appendDiag("ensureDebugPort: failed");
  throw new Error(
    process.platform === "win32"
      ? `未能打开调试端口 ${port}。ChatGPT 虽可能在运行，但未带调试参数。请勾选自动重启，并完全退出后再试；或点「指定客户端」。日志: ${path.join(STATE_ROOT, "diag.log")}`
      : "ChatGPT 启动超时，请手动打开后再试。"
  );
}

function killPid(pid, force = false) {
  if (!pid) return;
  if (process.platform === "win32") {
    try {
      require("child_process").spawnSync(
        "taskkill",
        force ? ["/PID", String(pid), "/T", "/F"] : ["/PID", String(pid), "/T"],
        { windowsHide: true, stdio: "ignore" }
      );
    } catch {}
    return;
  }
  try {
    process.kill(pid, force ? "SIGKILL" : "SIGTERM");
  } catch {}
}

function stopInjector(state) {
  if (!state?.injectorPid) return;
  killPid(state.injectorPid, false);
  killPid(state.injectorPid, true);
}

function buildDesktopThemeSettings(theme = {}) {
  return [
    `appearanceTheme = "${theme.appearanceTheme || "light"}"`,
    `appearanceLightCodeThemeId = "${theme.appearanceLightCodeThemeId || "codex"}"`,
    `appearanceLightChromeTheme = ${
      theme.appearanceLightChromeTheme != null ? theme.appearanceLightChromeTheme : "{}"
    }`,
  ];
}

function applyDesktopTheme(theme) {
  // 桌面 chrome 主题是可选增强；纯 CSS 注入不依赖 config.toml
  // Windows 上很多用户只有 ChatGPT 桌面、没有 ~/.codex/config.toml
  if (!fs.existsSync(CONFIG_PATH)) {
    try {
      fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
      fs.writeFileSync(CONFIG_PATH, `[desktop]\n${buildDesktopThemeSettings(theme).join("\n")}\n`);
      return { created: true };
    } catch {
      return { skipped: true, reason: "config missing and create failed" };
    }
  }
  ensureStateDir();
  if (!fs.existsSync(BACKUP_PATH)) {
    fs.copyFileSync(CONFIG_PATH, BACKUP_PATH);
  }
  let content = fs.readFileSync(CONFIG_PATH, "utf8");
  const settings = buildDesktopThemeSettings(theme);
  const keys = ["appearanceTheme", "appearanceLightCodeThemeId", "appearanceLightChromeTheme"];
  const headerRe = /^\[desktop\][ \t]*\r?\n/m;
  let header = content.match(headerRe);
  if (!header) {
    content = content.replace(/\s*$/, "") + "\n\n[desktop]\n" + settings.join("\n") + "\n";
  } else {
    const insertAt = header.index + header[0].length;
    const rest = content.slice(insertAt);
    const next = rest.search(/^\[[^\]]+\]/m);
    const section = next === -1 ? rest : rest.slice(0, next);
    const after = next === -1 ? "" : rest.slice(next);
    let lines = section.split(/\r?\n/);
    while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
    lines = lines.filter((line) => !keys.some((k) => new RegExp("^" + k + "\\s*=").test(line)));
    lines.push(...settings);
    content = content.slice(0, insertAt) + lines.join("\n") + "\n" + after;
  }
  fs.writeFileSync(CONFIG_PATH, content);
  return { ok: true };
}

function isOurThemeLine(line) {
  // 识别由皮肤写入的主题行；完全还原时直接删除，避免“脏备份”还原不干净
  return /^(appearanceTheme|appearanceLightCodeThemeId|appearanceLightChromeTheme)\s*=/.test(line);
}

function restoreDesktopTheme() {
  if (!fs.existsSync(CONFIG_PATH)) return { restored: false, reason: "config missing" };
  let currentContent = fs.readFileSync(CONFIG_PATH, "utf8");
  const headerRe = /^\[desktop\][ \t]*\r?\n/m;
  const header = currentContent.match(headerRe);
  if (!header) return { restored: false, reason: "no desktop section" };

  const insertAt = header.index + header[0].length;
  const rest = currentContent.slice(insertAt);
  const next = rest.search(/^\[[^\]]+\]/m);
  const section = next === -1 ? rest : rest.slice(0, next);
  const after = next === -1 ? "" : rest.slice(next);

  let lines = section.split(/\r?\n/);
  while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();

  // 1) 先去掉当前皮肤主题
  lines = lines.filter((line) => !isOurThemeLine(line));

  // 2) 若有更干净的历史备份（不含皮肤 accent），可恢复用户原主题
  const candidateBackups = [
    BACKUP_PATH,
    path.join(os.homedir(), "Library", "Application Support", "CodexDreamSkin", "config.before-dream-skin.toml"),
    path.join(os.homedir(), "Library", "Application Support", "CodexCnSkin", "config.before-cn-skin.toml"),
  ];
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    candidateBackups.push(
      path.join(local, "CodexDreamSkin", "config.before-dream-skin.toml"),
      path.join(local, "CodexCnSkin", "config.before-cn-skin.toml")
    );
  }

  let restoredFrom = null;
  for (const backup of candidateBackups) {
    try {
      if (!fs.existsSync(backup)) continue;
      const text = fs.readFileSync(backup, "utf8");
      const m = text.match(headerRe);
      if (!m) continue;
      const bRest = text.slice(m.index + m[0].length);
      const bNext = bRest.search(/^\[[^\]]+\]/m);
      const bSection = bNext === -1 ? bRest : bRest.slice(0, bNext);
      const bLines = bSection.split(/\r?\n/).filter((line) => isOurThemeLine(line));
      if (!bLines.length) {
        // 这份备份没有皮肤主题，说明是更接近“原厂/用户原样”
        restoredFrom = backup;
        break;
      }
      // 备份本身已含皮肤主题：跳过，避免还原成国风/粉紫底色
    } catch {}
  }

  // 不把脏备份里的 appearance* 写回去；删除后即使用 Codex 默认配色
  currentContent = currentContent.slice(0, insertAt) + lines.join("\n") + "\n" + after;
  fs.writeFileSync(CONFIG_PATH, currentContent);
  return { restored: true, restoredFrom, strippedThemeKeys: true };
}

async function resolveWindowsStoreAumid() {
  try {
    const { stdout } = await runPowerShell(`
$ErrorActionPreference = 'SilentlyContinue'
$pkgs = @()
foreach ($n in @('OpenAI.Codex','OpenAI.ChatGPT','OpenAI.ChatGPT-Desktop')) {
  $pkgs += Get-AppxPackage -Name $n
}
$pkgs += Get-AppxPackage | Where-Object {
  $_.Name -match 'ChatGPT|Codex' -or $_.PackageFamilyName -match 'OpenAI'
}
$p = $pkgs | Sort-Object Version -Descending | Select-Object -First 1
if (-not $p) { return }
$manifest = Join-Path $p.InstallLocation 'AppxManifest.xml'
if (-not (Test-Path -LiteralPath $manifest)) {
  # 常见 AppId 兜底
  Write-Output ($p.PackageFamilyName + '!App')
  return
}
try {
  [xml]$x = Get-Content -LiteralPath $manifest
  $app = @($x.Package.Applications.Application) | Select-Object -First 1
  if ($app -and $app.Id) {
    Write-Output ($p.PackageFamilyName + '!' + $app.Id)
    return
  }
} catch {}
Write-Output ($p.PackageFamilyName + '!App')
`);
    return firstNonEmptyLine(stdout) || null;
  } catch {
    return null;
  }
}

function isWindowsStorePath(exe) {
  return typeof exe === "string" && /[\\/]WindowsApps[\\/]/i.test(exe);
}

async function launchWindowsStoreApp(port, aumidPref = null) {
  const aumid = aumidPref || (await resolveWindowsStoreAumid());
  if (!aumid) return null;
  const arg = `--remote-debugging-port=${port}`;
  // Store 包不能直接 spawn WindowsApps 下的 exe（Access Denied），
  // 必须用 IApplicationActivationManager 并带上调试参数。
  const script = `
$ErrorActionPreference = 'Stop'
if (-not ('CodexSkinAppLauncher' -as [type])) {
  $code = @'
using System;
using System.Runtime.InteropServices;
public class CodexSkinAppLauncher {
  [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IApplicationActivationManager {
    IntPtr ActivateApplication([In] String appUserModelId, [In] String arguments, [In] UInt32 options, [Out] out UInt32 processId);
  }
  [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
  class ApplicationActivationManager {}
  public static uint Launch(string aumid, string args) {
    var mgr = new ApplicationActivationManager();
    var iam = (IApplicationActivationManager)mgr;
    uint pid;
    iam.ActivateApplication(aumid, args, 0, out pid);
    return pid;
  }
}
'@
  Add-Type -TypeDefinition $code
}
$launchPid = [CodexSkinAppLauncher]::Launch('${aumid.replace(/'/g, "''")}', '${arg.replace(/'/g, "''")}')
Write-Output $launchPid
`;
  const { stdout } = await runPowerShell(script, 30000);
  const pid = Number(firstNonEmptyLine(stdout));
  return Number.isFinite(pid) && pid > 0 ? pid : 1;
}

function spawnWithDebugPort(exe, port) {
  const arg = `--remote-debugging-port=${port}`;
  try {
    const child = spawn(exe, [arg], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
      windowsVerbatimArguments: process.platform === "win32",
    });
    child.unref();
    return child.pid;
  } catch {
    if (process.platform === "win32") {
      const child = spawn(`"${exe}" ${arg}`, {
        detached: true,
        stdio: "ignore",
        windowsHide: false,
        shell: true,
      });
      child.unref();
      return child.pid;
    }
    throw new Error(`无法启动: ${exe}`);
  }
}

async function launchCodex(port) {
  // 用户手动指定的非 Store 路径优先
  const configured = getConfiguredAppPath();
  if (configured) {
    const fixed = expandConfiguredPath(configured);
    if (fixed && !isWindowsStorePath(fixed)) {
      return spawnWithDebugPort(fixed, port);
    }
  }

  // Windows Store：优先 AUMID 激活（不依赖 exe 可读/可 spawn）
  if (process.platform === "win32") {
    const aumid = await resolveWindowsStoreAumid();
    if (aumid) {
      try {
        const pid = await launchWindowsStoreApp(port, aumid);
        if (pid) return pid;
      } catch {
        // 继续尝试 exe
      }
    }
  }

  let exe = resolveCodexExe();
  if (exe && typeof exe === "object" && (exe.type === "windows-store" || exe.type === "windows-resolve")) {
    exe = await resolveWindowsCodexExe();
  }
  if (!exe || typeof exe !== "string") {
    if (process.platform === "win32") {
      const pid = await launchWindowsStoreApp(port);
      if (pid) return pid;
    }
    throw new Error(
      "未找到 Codex / ChatGPT 桌面版。可在界面点「指定客户端」选择 ChatGPT.exe，或设置 CODEX_APP_PATH。"
    );
  }

  // Microsoft Store 版路径在 WindowsApps 下，直接 spawn 会被拒绝
  if (process.platform === "win32" && isWindowsStorePath(exe)) {
    const pid = await launchWindowsStoreApp(port);
    if (pid) return pid;
    throw new Error(
      "检测到 Microsoft Store 版 Codex/ChatGPT，但无法带调试端口启动。请完全退出后重试，或点「指定客户端」。"
    );
  }

  return spawnWithDebugPort(exe, port);
}

function resolveNodeRuntime() {
  // 安装版优先用自身 Electron 当 Node，避免系统 node 缺失/版本过旧
  const electronAsNode = {
    bin: process.execPath,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  };
  if (process.versions?.electron && process.resourcesPath) {
    try {
      if (fs.existsSync(path.join(process.resourcesPath, "app.asar"))) {
        return electronAsNode;
      }
    } catch {}
  }
  const which = process.platform === "win32" ? "where" : "which";
  try {
    const { stdout } = require("child_process").spawnSync(which, ["node"], { encoding: "utf8" });
    const candidate = String(stdout || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    if (candidate && fs.existsSync(candidate)) {
      return { bin: candidate, env: { ...process.env } };
    }
  } catch {}
  return electronAsNode;
}

function startInjector(skin, port) {
  ensureStateDir();
  // 必须用 ENGINE_DIR（asar.unpacked），外部 node 读不了 app.asar 内脚本
  const injector = path.join(ENGINE_DIR, "injector.mjs");
  const outLog = path.join(STATE_ROOT, "injector.log");
  const errLog = path.join(STATE_ROOT, "injector-error.log");
  const out = fs.openSync(outLog, "a");
  const err = fs.openSync(errLog, "a");
  const runtime = resolveNodeRuntime();
  const child = spawn(
    runtime.bin,
    [injector, "--watch", "--port", String(port), "--skin-dir", skin.dir],
    {
      detached: true,
      stdio: ["ignore", out, err],
      windowsHide: true,
      env: runtime.env,
    }
  );
  child.unref();
  return { pid: child.pid, outLog, errLog };
}

async function getStatus() {
  const state = readState();
  const skins = listSkins();
  let debugReady = await testDebugPort(SHARED_PORT);
  if (!debugReady && state?.port) {
    debugReady = await testDebugPort(state.port);
  }
  let activeSkinId = state?.skinId || null;
  let codexRunning = (await findCodexMainPids()).length > 0;
  // 有状态且注入进程还在时，即使暂时探测失败也显示为当前皮肤
  const injectorAlive = Boolean(state?.injectorPid && (() => {
    try {
      process.kill(state.injectorPid, 0);
      return true;
    } catch {
      return false;
    }
  })());
  return {
    platform: process.platform,
    configPath: CONFIG_PATH,
    stateRoot: STATE_ROOT,
    state,
    debugReady,
    codexRunning,
    skins: skins.map((s) => {
      const artRel = s.assets?.art || "";
      const artAbs = artRel ? path.join(s.dir, artRel) : "";
      const hasArt = artAbs && fs.existsSync(artAbs);
      return {
        id: s.id,
        name: s.name,
        nameEn: s.nameEn,
        description: s.description,
        tags: s.tags,
        previewGradient: s.previewGradient,
        accent: s.accent,
        active: activeSkinId === s.id && (debugReady || injectorAlive),
        previewUrl: hasArt ? `skin-asset://local/${s.id}/art` : "",
        builtin: Boolean(s.builtin),
        source: s.source || "bundled",
      };
    }),
  };
}

function resolveSkinAsset(skinId, kind) {
  const skin = getSkin(skinId);
  if (kind === "art") {
    const rel = skin.assets?.art;
    if (!rel) throw new Error("No art asset");
    const abs = path.join(skin.dir, rel);
    if (!fs.existsSync(abs)) throw new Error(`Art not found: ${abs}`);
    return abs;
  }
  throw new Error(`Unknown asset kind: ${kind}`);
}

async function runInjectorOnce(skin, port, mode, extraArgs = []) {
  const injector = path.join(ENGINE_DIR, "injector.mjs");
  const runtime = resolveNodeRuntime();
  const args = [
    injector,
    `--${mode}`,
    "--port",
    String(port),
    "--skin-dir",
    skin.dir,
    "--timeout-ms",
    mode === "once" ? "2500" : "5000",
    ...extraArgs,
  ];
  const { stdout, stderr } = await execFileAsync(runtime.bin, args, {
    timeout: mode === "once" ? 8000 : 12000,
    windowsHide: true,
    env: runtime.env,
  });
  return { stdout, stderr };
}

async function quickPurgePort(port) {
  // 不刷新页面，只清掉所有旧皮肤 DOM/监听，避免切换皮肤时残留
  if (!(await testDebugPort(port))) return false;
  try {
    const runtime = resolveNodeRuntime();
    await execFileAsync(
      runtime.bin,
      [
        path.join(ENGINE_DIR, "purge-all.mjs"),
        "--port",
        String(port),
        "--timeout-ms",
        "2500",
        "--no-reload",
      ],
      { timeout: 6000, windowsHide: true, env: runtime.env }
    );
    return true;
  } catch {
    // 再兜底：按已安装皮肤逐个 remove
    for (const s of listSkins()) {
      try {
        await runInjectorOnce(s, port, "remove");
      } catch {}
    }
    return false;
  }
}

async function applySkin(skinId, { restart = true } = {}) {
  const baseSkin = getSkin(skinId);
  // 安装版：把皮肤落到可写目录再注入，确保立绘/CSS 可被外部进程读取
  const skin = materializeSkin(baseSkin);
  const port = SHARED_PORT;
  ensureStateDir();
  appendDiag(
    "applySkin id=" + skin.id + " dir=" + skin.dir + " engine=" + ENGINE_DIR + " root=" + ROOT + " restart=" + restart
  );

  const prev = readState();
  // 先停掉当前及外部注入守护，防止旧皮肤被重新写入
  if (prev) stopInjector(prev);
  stopExternalSkinInjectors();
  await sleep(80);

  // 桌面 chrome 主题只是增强；立绘/CSS 必须靠 CDP 注入
  try {
    applyDesktopTheme(skin.desktopTheme || {});
  } catch (e) {
    appendDiag("applyDesktopTheme skip: " + e.message);
  }

  await ensureDebugPort(port, { restart });

  // 切换皮肤前先清掉上一套（含粉紫/国风），避免 DOM/样式残留
  await quickPurgePort(port);

  // 先后台挂守护（刷新后也能保持），再做一次快速注入
  const { pid, outLog, errLog } = startInjector(skin, port);
  writeState({
    skinId: skin.id,
    port,
    injectorPid: pid,
    startedAt: new Date().toISOString(),
    platform: process.platform,
    skinDir: skin.dir,
  });

  // soft once：皮肤标记出现即成功，不再做完整 UI 巡检
  let lastError = null;
  let verified = false;
  for (let i = 0; i < 6; i++) {
    try {
      await runInjectorOnce(skin, port, "once", ["--soft"]);
      verified = true;
      break;
    } catch (e) {
      lastError = e;
      appendDiag("inject once fail#" + i + ": " + e.message);
      await sleep(200);
    }
  }

  // 若 once 因资源加载稍慢失败，但 watch 已注入，再 soft verify 一下
  if (!verified) {
    for (let i = 0; i < 8; i++) {
      await sleep(200);
      try {
        await runInjectorOnce(skin, port, "verify", ["--soft"]);
        verified = true;
        break;
      } catch (e) {
        lastError = e;
      }
    }
  }

  if (!verified) {
    let tail = "";
    try {
      if (fs.existsSync(errLog)) tail = fs.readFileSync(errLog, "utf8").slice(-400);
    } catch {}
    throw new Error(
      ("换肤未完成（样式/立绘可能未注入）。" + (lastError ? lastError.message : "") + " " + tail).trim()
    );
  }

  appendDiag("applySkin ok id=" + skin.id);
  return { ok: true, skinId: skin.id, port, verified: true, skinDir: skin.dir };
}

function stopProcessTree(pid) {
  killPid(pid, false);
  killPid(pid, true);
}

function stopExternalSkinInjectors() {
  // 顺带停掉早期独立皮肤脚本留下的注入进程，避免“还原后又被重新注入”
  const home = os.homedir();
  const externalStates = [
    path.join(home, "Library", "Application Support", "CodexDreamSkin", "state.json"),
    path.join(home, "Library", "Application Support", "CodexCnSkin", "state.json"),
  ];
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    externalStates.push(
      path.join(local, "CodexDreamSkin", "state.json"),
      path.join(local, "CodexCnSkin", "state.json")
    );
  }
  for (const statePath of externalStates) {
    try {
      if (!fs.existsSync(statePath)) continue;
      const s = JSON.parse(fs.readFileSync(statePath, "utf8"));
      stopProcessTree(s.injectorPid);
      try {
        fs.unlinkSync(statePath);
      } catch {}
    } catch {}
  }

  // 兜底：杀掉本仓库相关 injector.mjs
  try {
    if (process.platform === "darwin" || process.platform === "linux") {
      const { stdout } = require("child_process").spawnSync(
        "pgrep",
        ["-f", "injector\\.mjs.*(codex-skin-manager|codex-dream-skin|codex-cn-skin)"],
        { encoding: "utf8" }
      );
      String(stdout || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .forEach((pid) => stopProcessTree(Number(pid)));
    } else if (process.platform === "win32") {
      require("child_process").spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'injector\\.mjs' -and $_.CommandLine -match 'codex-(skin-manager|dream-skin|cn-skin)' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
        ],
        { windowsHide: true }
      );
    }
  } catch {}
}

async function purgeAllSkinsFromPorts(ports) {
  const skins = listSkins();
  const uniqPorts = [...new Set(ports.filter(Boolean))];
  for (const port of uniqPorts) {
    if (!(await testDebugPort(port))) continue;
    for (const skin of skins) {
      try {
        await runInjectorOnce(skin, port, "remove");
      } catch {}
    }
    // 通用硬清理：不管当前是哪套皮肤，DOM 痕迹一并清掉
    try {
      const runtime = resolveNodeRuntime();
      // 用任意 skin-dir 跑 remove 不够时，直接 evaluate 通用清理
      await execFileAsync(
        runtime.bin,
        [
          path.join(ENGINE_DIR, "purge-all.mjs"),
          "--port",
          String(port),
          "--timeout-ms",
          "5000",
        ],
        { timeout: 12000, windowsHide: true, env: runtime.env }
      );
    } catch {}
  }
}

async function resolveCodexExecutablePath() {
  let exe = resolveCodexExe();
  if (exe && typeof exe === "object" && (exe.type === "windows-store" || exe.type === "windows-resolve")) {
    exe = await resolveWindowsCodexExe();
  }
  return typeof exe === "string" ? exe : null;
}

async function softRelaunchCodexNormal() {
  // 官方配色只在启动时读取 config.toml，所以还原主题后需要自动重开一次
  const exe = await resolveCodexExecutablePath();
  await stopCodex();
  await sleep(400);

  if (process.platform === "win32" && (!exe || isWindowsStorePath(exe))) {
    // 还原时不带调试端口，用 Store 正常激活
    const aumid = await resolveWindowsStoreAumid();
    if (aumid) {
      await runPowerShell(`Start-Process "shell:AppsFolder\\${aumid.replace(/'/g, "''")}"`);
    } else if (exe) {
      spawn(exe, [], { detached: true, stdio: "ignore", windowsHide: false }).unref();
    } else {
      return false;
    }
  } else {
    if (!exe) return false;
    const child = spawn(exe, [], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.unref();
  }

  // 等到进程起来，避免用户感觉“闪一下没了”
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    const pids = await findCodexMainPids();
    if (pids.length) {
      await sleep(800);
      return true;
    }
    await sleep(250);
  }
  return true;
}

async function restoreSkin({ restoreTheme = true } = {}) {
  const state = readState();
  const wasRunning =
    (await findCodexMainPids()).length > 0 ||
    (await testDebugPort(SHARED_PORT)) ||
    (state?.port ? await testDebugPort(state.port) : false);

  // 1) 先停掉所有注入守护，防止清理后又写回
  if (state) stopInjector(state);
  stopExternalSkinInjectors();
  await sleep(150);

  const ports = [...new Set([SHARED_PORT, state?.port, 9335, 9336].filter(Boolean))];

  // 2) 在线清理 DOM（尽量先去掉皮肤层）
  await purgeAllSkinsFromPorts(ports);

  // 3) 还原主题配置（删除皮肤写入的 appearance*）
  let theme = null;
  if (restoreTheme !== false) {
    theme = restoreDesktopTheme();
  }

  try {
    if (fs.existsSync(STATE_PATH)) fs.unlinkSync(STATE_PATH);
  } catch {}

  // 4) 配色必须重开应用才会生效：自动软重启（用户不用自己关开）
  let relaunched = false;
  let refreshed = false;
  if (wasRunning) {
    relaunched = await softRelaunchCodexNormal();
  } else {
    // 没在跑就只做页面清理即可
    for (const port of ports) {
      if (!(await testDebugPort(port))) continue;
      try {
        const runtime = resolveNodeRuntime();
        await execFileAsync(
          runtime.bin,
          [path.join(ENGINE_DIR, "purge-all.mjs"), "--port", String(port), "--timeout-ms", "6000"],
          { timeout: 15000, windowsHide: true, env: runtime.env }
        );
        refreshed = true;
      } catch {}
    }
  }

  return { ok: true, theme, full: true, refreshed, relaunched };
}

async function detectCodex() {
  let exe = resolveCodexExe();
  if (exe && typeof exe === "object" && (exe.type === "windows-store" || exe.type === "windows-resolve")) {
    exe = await resolveWindowsCodexExe();
  }
  let aumid = null;
  if (process.platform === "win32") {
    try {
      aumid = await resolveWindowsStoreAumid();
    } catch {}
  }
  return {
    platform: process.platform,
    exe: typeof exe === "string" ? exe : null,
    aumid,
    configuredAppPath: getConfiguredAppPath(),
    configExists: fs.existsSync(CONFIG_PATH),
    configPath: CONFIG_PATH,
    engineDir: ENGINE_DIR,
    debugPort: SHARED_PORT,
    found: Boolean((typeof exe === "string" && exe) || aumid),
  };
}

module.exports = {
  listSkins,
  getSkin,
  getStatus,
  applySkin,
  restoreSkin,
  detectCodex,
  resolveSkinAsset,
  exportSkin,
  importSkin,
  inspectSkinPackage,
  createWallpaperSkin,
  deleteUserSkin,
  setConfiguredAppPath,
  getConfiguredAppPath,
  USER_SKINS_DIR,
  BUNDLED_SKINS_DIR,
  STATE_ROOT,
  ROOT,
};
