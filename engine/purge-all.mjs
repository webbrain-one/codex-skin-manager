/**
 * Hard-remove any known Codex skin markers, then reload the renderer
 * so the official UI comes back without manually restarting ChatGPT.
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const { WebSocket } = require("./ws-polyfill.cjs");

function parseArgs(argv) {
  const options = { port: 9335, timeoutMs: 8000, reload: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") options.port = Number(argv[++i]);
    else if (arg === "--timeout-ms") options.timeoutMs = Number(argv[++i]);
    else if (arg === "--no-reload") options.reload = false;
  }
  return options;
}

class CdpSession {
  constructor(target) {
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
    this.ws.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id) {
        const waiter = this.pending.get(message.id);
        if (!waiter) return;
        this.pending.delete(message.id);
        if (message.error) waiter.reject(new Error(message.error.message));
        else waiter.resolve(message.result);
        return;
      }
      for (const listener of this.listeners.get(message.method) ?? []) listener(message.params ?? {});
    });
    this.ws.addEventListener("close", () => {
      this.closed = true;
      for (const waiter of this.pending.values()) waiter.reject(new Error("closed"));
      this.pending.clear();
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    return this;
  }

  on(method, listener) {
    const list = this.listeners.get(method) ?? [];
    list.push(listener);
    this.listeners.set(method, list);
  }

  send(method, params = {}) {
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
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || "evaluate failed");
    }
    return result.result?.value;
  }

  close() {
    if (!this.closed) this.ws.close();
    this.closed = true;
  }
}

async function waitTargets(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const pages = list.filter((t) => t.type === "page" && String(t.url || "").startsWith("app://"));
        if (pages.length) return pages;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("no targets");
}

const PURGE = `(() => {
  window.__CODEX_DREAM_SKIN_DISABLED__ = true;
  window.__CODEX_CN_SKIN_DISABLED__ = true;
  window.__CODEX_LINGLONG_SKIN_DISABLED__ = true;
  window.__CODEX_MORTAL_SKIN_DISABLED__ = true;
  window.__CODEX_CYBERPUNK_SKIN_DISABLED__ = true;
  window.__CODEX_EVA_SKIN_DISABLED__ = true;
  window.__CODEX_MIKU_SKIN_DISABLED__ = true;

  const keys = [
    "__CODEX_DREAM_SKIN_STATE__",
    "__CODEX_CN_SKIN_STATE__",
    "__CODEX_LINGLONG_SKIN_STATE__",
    "__CODEX_MORTAL_SKIN_STATE__",
    "__CODEX_CYBERPUNK_SKIN_STATE__",
    "__CODEX_EVA_SKIN_STATE__",
    "__CODEX_MIKU_SKIN_STATE__"
  ];
  for (const key of keys) {
    try {
      const state = window[key];
      if (state?.observer) state.observer.disconnect();
      if (state?.timer) clearInterval(state.timer);
      if (state?.scheduler?.timeout) clearTimeout(state.scheduler.timeout);
      if (state?.cleanup) state.cleanup();
      if (state?.artUrl) URL.revokeObjectURL(state.artUrl);
    } catch {}
    try { delete window[key]; } catch {}
  }

  document.documentElement?.classList.remove(
    "codex-dream-skin",
    "codex-cn-skin",
    "codex-linglong-skin",
    "codex-mortal-skin",
    "codex-cyberpunk-skin",
    "codex-eva-skin",
    "codex-miku-skin"
  );
  document.documentElement?.style.removeProperty("--dream-art");
  document.documentElement?.style.removeProperty("--cn-art");
  document.documentElement?.style.removeProperty("--linglong-art");
  document.documentElement?.style.removeProperty("--mortal-art");
  document.documentElement?.style.removeProperty("--cyberpunk-art");
  document.documentElement?.style.removeProperty("--eva-art");
  document.documentElement?.style.removeProperty("--miku-art");

  for (const id of [
    "codex-dream-skin-style",
    "codex-dream-skin-chrome",
    "codex-cn-skin-style",
    "codex-cn-skin-chrome",
    "codex-linglong-skin-style",
    "codex-linglong-skin-chrome",
    "codex-mortal-skin-style",
    "codex-mortal-skin-chrome",
    "codex-cyberpunk-skin-style",
    "codex-cyberpunk-skin-chrome",
    "codex-eva-skin-style",
    "codex-eva-skin-chrome",
    "codex-miku-skin-style",
    "codex-miku-skin-chrome"
  ]) {
    document.getElementById(id)?.remove();
  }

  document.querySelectorAll(".dream-home, .cn-home, .linglong-home, .mortal-home, .cyberpunk-home, .eva-home, .miku-home, .dream-home-shell, .cn-home-shell, .linglong-home-shell, .mortal-home-shell, .cyberpunk-home-shell, .eva-home-shell, .miku-home-shell")
    .forEach((node) => {
      node.classList.remove(
        "dream-home", "cn-home", "linglong-home", "mortal-home", "cyberpunk-home", "eva-home", "miku-home",
        "dream-home-shell", "cn-home-shell", "linglong-home-shell", "mortal-home-shell", "cyberpunk-home-shell", "eva-home-shell", "miku-home-shell"
      );
    });

  // 清掉可能残留的注入 style
  document.querySelectorAll("style[id*='dream-skin'], style[id*='cn-skin'], style[id*='linglong-skin'], style[id*='mortal-skin'], style[id*='cyberpunk-skin'], style[id*='eva-skin'], style[id*='miku-skin'], style[data-dream-version], style[data-cn-version], style[data-linglong-version], style[data-mortal-version], style[data-cyberpunk-version], style[data-eva-version], style[data-miku-version]")
    .forEach((node) => node.remove());

  return {
    dream: !document.documentElement.classList.contains("codex-dream-skin"),
    cn: !document.documentElement.classList.contains("codex-cn-skin"),
    linglong: !document.documentElement.classList.contains("codex-linglong-skin"),
    mortal: !document.documentElement.classList.contains("codex-mortal-skin"),
    cyberpunk: !document.documentElement.classList.contains("codex-cyberpunk-skin"),
    eva: !document.documentElement.classList.contains("codex-eva-skin"),
    miku: !document.documentElement.classList.contains("codex-miku-skin"),
    styleGone: !document.getElementById("codex-dream-skin-style") && !document.getElementById("codex-cn-skin-style") && !document.getElementById("codex-linglong-skin-style") && !document.getElementById("codex-mortal-skin-style") && !document.getElementById("codex-cyberpunk-skin-style") && !document.getElementById("codex-eva-skin-style") && !document.getElementById("codex-miku-skin-style"),
    chromeGone: !document.getElementById("codex-dream-skin-chrome") && !document.getElementById("codex-cn-skin-chrome") && !document.getElementById("codex-linglong-skin-chrome") && !document.getElementById("codex-mortal-skin-chrome") && !document.getElementById("codex-cyberpunk-skin-chrome") && !document.getElementById("codex-eva-skin-chrome") && !document.getElementById("codex-miku-skin-chrome"),
  };
})()`;

async function purgeSession(session) {
  return session.evaluate(PURGE);
}

async function reloadAndPurge(session) {
  const first = await purgeSession(session);
  await session.send("Page.reload", { ignoreCache: true });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve("timeout"), 4500);
    session.on("Page.loadEventFired", () => {
      clearTimeout(timer);
      resolve("loaded");
    });
  });
  await new Promise((r) => setTimeout(r, 350));
  // 刷新后再次清理，防止残留脚本抢跑
  const second = await purgeSession(session);
  return { first, second };
}

const options = parseArgs(process.argv.slice(2));
const targets = await waitTargets(options.port, options.timeoutMs);
const results = [];
for (const target of targets) {
  const session = await new CdpSession(target).open();
  try {
    if (options.reload) results.push(await reloadAndPurge(session));
    else results.push(await purgeSession(session));
  } finally {
    session.close();
  }
}
console.log(JSON.stringify({ ok: true, port: options.port, reloaded: options.reload, results }, null, 2));
