import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
// Electron-as-Node (Node 20) 无全局 WebSocket；安装版必须走 polyfill
const { WebSocket } = require("./ws-polyfill.cjs");

function parseArgs(argv) {
  const options = {
    port: 9335,
    mode: "watch",
    timeoutMs: 30000,
    screenshot: null,
    reload: false,
    skinDir: null,
    soft: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") options.port = Number(argv[++i]);
    else if (arg === "--once") options.mode = "once";
    else if (arg === "--watch") options.mode = "watch";
    else if (arg === "--verify") options.mode = "verify";
    else if (arg === "--remove") options.mode = "remove";
    else if (arg === "--timeout-ms") options.timeoutMs = Number(argv[++i]);
    else if (arg === "--screenshot") options.screenshot = path.resolve(argv[++i]);
    else if (arg === "--reload") options.reload = true;
    else if (arg === "--skin-dir") options.skinDir = path.resolve(argv[++i]);
    else if (arg === "--soft") options.soft = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) {
    throw new Error(`Invalid port: ${options.port}`);
  }
  if (!options.skinDir) throw new Error("--skin-dir is required");
  return options;
}

async function loadSkin(skinDir) {
  const manifest = JSON.parse(await fs.readFile(path.join(skinDir, "skin.json"), "utf8"));
  const markers = manifest.markers;
  const assets = manifest.assets;
  return { manifest, markers, assets, skinDir };
}

class CdpSession {
  constructor(target) {
    this.target = target;
    this.ws = new WebSocket(target.webSocketDebuggerUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => this.onMessage(event));
    this.ws.addEventListener("close", () => {
      this.closed = true;
      for (const waiter of this.pending.values()) waiter.reject(new Error("CDP socket closed"));
      this.pending.clear();
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    return this;
  }

  onMessage(event) {
    const message = JSON.parse(String(event.data));
    if (message.id) {
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(`${message.error.message} (${message.error.code})`));
      else waiter.resolve(message.result);
      return;
    }
    for (const listener of this.listeners.get(message.method) ?? []) listener(message.params ?? {});
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) ?? [];
    listeners.push(listener);
    this.listeners.set(method, listeners);
  }

  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error("CDP session is closed"));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: false,
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
      throw new Error(`Renderer evaluation failed: ${detail}`);
    }
    return result.result?.value;
  }

  close() {
    if (!this.closed) this.ws.close();
    this.closed = true;
  }
}

async function waitForTargets(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const targets = await response.json();
      const pages = targets.filter((item) => item.type === "page" && item.url.startsWith("app://"));
      if (pages.length) return pages;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`No Codex renderer target on 127.0.0.1:${port}: ${lastError?.message ?? "timed out"}`);
}

async function loadPayload(skin) {
  const { skinDir, assets } = skin;
  const [css, template, art] = await Promise.all([
    fs.readFile(path.join(skinDir, assets.css), "utf8"),
    fs.readFile(path.join(skinDir, assets.inject), "utf8"),
    fs.readFile(path.join(skinDir, assets.art)),
  ]);
  const mime = assets.artMime || "image/png";
  const artDataUrl = `data:${mime};base64,${art.toString("base64")}`;
  // 旧版同源主题会复用上一次的 Blob URL，导致用户换了图片仍显示旧壁纸。
  // 加载时同时兼容修正已经生成在用户目录中的旧主题脚本。
  const normalizedTemplate = template.replace(
    "const artUrl = previous?.artUrl || (() => {",
    "if (previous?.artUrl) URL.revokeObjectURL(previous.artUrl);\n  const artUrl = (() => {"
  );
  return normalizedTemplate
    .replace("__DREAM_CSS_JSON__", JSON.stringify(css))
    .replace("__DREAM_ART_JSON__", JSON.stringify(artDataUrl));
}

async function connectTarget(target) {
  return new CdpSession(target).open();
}

async function applyToSession(session, payload) {
  return session.evaluate(payload);
}

async function removeFromSession(session, markers) {
  return session.evaluate(`(() => {
    window[${JSON.stringify(markers.disabledKey)}] = true;
    const state = window[${JSON.stringify(markers.stateKey)}];
    if (state?.cleanup) return state.cleanup();
    document.documentElement?.classList.remove(${JSON.stringify(markers.rootClass)});
    document.documentElement?.style.removeProperty(${JSON.stringify(markers.artVar)});
    document.getElementById(${JSON.stringify(markers.styleId)})?.remove();
    document.getElementById(${JSON.stringify(markers.chromeId)})?.remove();
    return true;
  })()`);
}

async function verifySession(session, markers, soft = false) {
  return session.evaluate(`((soft) => {
    const box = (node) => {
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
    };
    const home = document.querySelector(${JSON.stringify("." + markers.homeClass)});
    const suggestions = home?.querySelector('.group\\\\/home-suggestions') ?? null;
    const cards = suggestions ? [...suggestions.querySelectorAll('button')].map(box) : [];
    const result = {
      installed: document.documentElement.classList.contains(${JSON.stringify(markers.rootClass)}),
      version: window[${JSON.stringify(markers.stateKey)}]?.version ?? null,
      stylePresent: Boolean(document.getElementById(${JSON.stringify(markers.styleId)})),
      chromePresent: Boolean(document.getElementById(${JSON.stringify(markers.chromeId)})),
      chromePointerEvents: getComputedStyle(document.getElementById(${JSON.stringify(markers.chromeId)}) || document.body).pointerEvents,
      homePresent: Boolean(home),
      suggestionsPresent: Boolean(suggestions),
      hero: box(home?.firstElementChild?.firstElementChild?.firstElementChild),
      cards,
      composer: box(document.querySelector('.composer-surface-chrome')),
      sidebar: box(document.querySelector('aside.app-shell-left-panel')),
      viewport: { width: innerWidth, height: innerHeight },
    };
    // soft：只要皮肤根标记和样式在，就视为成功（换肤体感更快）
    result.pass = soft
      ? (result.installed && result.stylePresent)
      : (result.installed && result.stylePresent && result.chromePresent &&
        result.chromePointerEvents === 'none' && Boolean(result.composer) && Boolean(result.sidebar) &&
        (!result.homePresent || (Boolean(result.hero) &&
          (!result.suggestionsPresent || (result.cards.length >= 2 && result.cards.length <= 4)))));
    return result;
  })(${soft ? "true" : "false"})`);
}

async function waitForVerifiedSession(session, markers, timeoutMs, soft = false) {
  const deadline = Date.now() + timeoutMs;
  let lastResult;
  while (Date.now() < deadline) {
    lastResult = await verifySession(session, markers, soft);
    if (lastResult.pass) return lastResult;
    await new Promise((resolve) => setTimeout(resolve, soft ? 120 : 350));
  }
  return lastResult;
}

async function capture(session, outputPath) {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await session.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await session.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  const viewport = await session.evaluate("({ width: innerWidth, height: innerHeight })");
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: Math.round(viewport.width * 0.64),
    y: Math.round(viewport.height * 0.62),
    button: "none",
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const result = await session.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false,
  });
  await fs.writeFile(outputPath, Buffer.from(result.data, "base64"));
}

async function runOneShot(options, skin) {
  const soft = options.soft || options.mode === "once";
  const targets = await waitForTargets(options.port, Math.min(options.timeoutMs, soft ? 4000 : options.timeoutMs));
  const payload = (options.mode === "once" || options.reload) ? await loadPayload(skin) : null;
  const results = [];
  for (const target of targets) {
    const session = await connectTarget(target);
    try {
      if (options.mode === "remove") await removeFromSession(session, skin.markers);
      else if (options.mode === "once") await applyToSession(session, payload);
      if (options.mode === "once") await new Promise((resolve) => setTimeout(resolve, soft ? 80 : 400));
      if (options.reload) {
        await session.send("Page.reload", { ignoreCache: true });
        await new Promise((resolve) => setTimeout(resolve, 900));
        if (options.mode !== "remove") await applyToSession(session, payload);
      }
      let verified;
      if (options.mode === "remove") {
        verified = await session.evaluate(`!document.documentElement.classList.contains(${JSON.stringify(skin.markers.rootClass)})`);
      } else if (options.reload || options.mode === "once") {
        verified = await waitForVerifiedSession(
          session,
          skin.markers,
          soft ? Math.min(options.timeoutMs, 2500) : options.timeoutMs,
          soft
        );
      } else {
        // verify 模式
        verified = await verifySession(session, skin.markers, soft);
      }
      results.push({ targetId: target.id, title: target.title, url: target.url, result: verified });
      if (options.screenshot) await capture(session, options.screenshot);
      // once 模式：任一页面注入成功就够了
      if (options.mode === "once" && verified?.pass) break;
    } finally {
      session.close();
    }
  }
  console.log(JSON.stringify({ mode: options.mode, port: options.port, skin: skin.manifest.id, targets: results }, null, 2));
  const failed = results.some((item) => {
    const r = item.result;
    if (typeof r === "boolean") return !r;
    return !r?.pass;
  });
  if ((options.mode === "verify" || options.mode === "once") && (failed || !results.length)) {
    process.exitCode = 2;
  }
}

async function runWatch(options, skin) {
  const payload = await loadPayload(skin);
  const sessions = new Map();
  let stopping = false;
  const stop = () => { stopping = true; };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (!stopping) {
    let targets = [];
    try {
      targets = await waitForTargets(options.port, 2000);
    } catch (error) {
      console.error(`[skin] ${new Date().toISOString()} ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      continue;
    }

    const activeIds = new Set(targets.map((target) => target.id));
    for (const [id, session] of sessions) {
      if (!activeIds.has(id) || session.closed) {
        session.close();
        sessions.delete(id);
      }
    }

    for (const target of targets) {
      if (sessions.has(target.id)) continue;
      try {
        const session = await connectTarget(target);
        session.on("Page.loadEventFired", () => {
          setTimeout(() => applyToSession(session, payload).catch((error) => {
            console.error(`[skin] reinject failed: ${error.message}`);
          }), 250);
        });
        await applyToSession(session, payload);
        sessions.set(target.id, session);
        console.log(`[skin] injected ${skin.manifest.id} -> ${target.id}`);
      } catch (error) {
        console.error(`[skin] inject failed for ${target.id}: ${error.message}`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 900));
  }

  for (const session of sessions.values()) session.close();
}

const options = parseArgs(process.argv.slice(2));
const skin = await loadSkin(options.skinDir);
if (options.mode === "watch") await runWatch(options, skin);
else await runOneShot(options, skin);
