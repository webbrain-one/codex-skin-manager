((cssText, artDataUrl) => {
  const STATE_KEY = "__CODEX_CN_SKIN_STATE__";
  const STYLE_ID = "codex-cn-skin-style";
  const CHROME_ID = "codex-cn-skin-chrome";
  const ROOT_CLASS = "codex-cn-skin";

  const purgeForeign = () => {
    // 切到国风前，清掉粉紫及其它已知皮肤残留
    try {
      window.__CODEX_DREAM_SKIN_DISABLED__ = true;
      const dream = window.__CODEX_DREAM_SKIN_STATE__;
      if (dream?.observer) dream.observer.disconnect();
      if (dream?.timer) clearInterval(dream.timer);
      if (dream?.scheduler?.timeout) clearTimeout(dream.scheduler.timeout);
      if (dream?.cleanup) dream.cleanup();
      if (dream?.artUrl) URL.revokeObjectURL(dream.artUrl);
      delete window.__CODEX_DREAM_SKIN_STATE__;
    } catch {}
    document.documentElement?.classList.remove("codex-dream-skin");
    document.documentElement?.style.removeProperty("--dream-art");
    document.getElementById("codex-dream-skin-style")?.remove();
    document.getElementById("codex-dream-skin-chrome")?.remove();
    document.querySelectorAll(".dream-home, .dream-home-shell").forEach((n) => {
      n.classList.remove("dream-home", "dream-home-shell");
    });
  };

  purgeForeign();
  window.__CODEX_CN_SKIN_DISABLED__ = false;

  const previous = window[STATE_KEY];
  if (previous?.observer) previous.observer.disconnect();
  if (previous?.timer) clearInterval(previous.timer);
  if (previous?.scheduler?.timeout) clearTimeout(previous.scheduler.timeout);
  if (previous?.artUrl) URL.revokeObjectURL(previous.artUrl);
  const artUrl = (() => {
    const comma = artDataUrl.indexOf(",");
    const mime = artDataUrl.slice(5, comma).replace(/;base64$/, "") || "image/svg+xml";
    const binary = atob(artDataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  })();
  const existingStyle = document.getElementById(STYLE_ID);
  if (existingStyle) {
    existingStyle.textContent = cssText;
    existingStyle.dataset.cnVersion = "1";
  }

  const ensure = () => {
    if (window.__CODEX_CN_SKIN_DISABLED__) return;
    purgeForeign();
    const root = document.documentElement;
    if (!root) return;
    root.classList.add(ROOT_CLASS);
    root.style.setProperty("--cn-art", `url("${artUrl}")`);

    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      (document.head || root).appendChild(style);
    }
    if (style.dataset.cnVersion !== "1") {
      style.textContent = cssText;
      style.dataset.cnVersion = "1";
    }

    const shellMain = document.querySelector("main.main-surface") || document.querySelector("main");
    const home = document.querySelector('[role="main"]:has([data-testid="home-icon"])');
    for (const candidate of document.querySelectorAll('[role="main"].cn-home')) {
      if (candidate !== home) candidate.classList.remove("cn-home");
    }
    if (home) home.classList.add("cn-home");

    if (!shellMain || !document.body) return;
    shellMain.classList.toggle("cn-home-shell", Boolean(home));
    let chrome = document.getElementById(CHROME_ID);
    if (!chrome || chrome.parentElement !== document.body) {
      chrome?.remove();
      chrome = document.createElement("div");
      chrome.id = CHROME_ID;
      chrome.setAttribute("aria-hidden", "true");
      chrome.innerHTML = `
        <div class="cn-brand"><span class="cn-seal">印</span><span><b>中国风专属皮肤</b><small>Codex · 墨韵山河</small></span></div>
        <div class="cn-signature">墨韵 · 山河</div>
        <div class="cn-clouds"><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="cn-ornament"><span>梅</span>兰<span>竹</span>菊</div>
        <div class="cn-scroll"></div>`;
      document.body.appendChild(chrome);
    }
    const shellBox = shellMain.getBoundingClientRect();
    chrome.style.left = `${Math.round(shellBox.left)}px`;
    chrome.style.top = `${Math.round(shellBox.top)}px`;
    chrome.style.width = `${Math.round(shellBox.width)}px`;
    chrome.style.height = `${Math.round(shellBox.height)}px`;
    chrome.classList.toggle("cn-home-shell", Boolean(home));
  };

  const cleanup = () => {
    window.__CODEX_CN_SKIN_DISABLED__ = true;
    document.documentElement?.classList.remove(ROOT_CLASS);
    document.documentElement?.style.removeProperty("--cn-art");
    document.querySelectorAll(".cn-home").forEach((node) => node.classList.remove("cn-home"));
    document.querySelectorAll(".cn-home-shell").forEach((node) => node.classList.remove("cn-home-shell"));
    document.getElementById(STYLE_ID)?.remove();
    document.getElementById(CHROME_ID)?.remove();
    const state = window[STATE_KEY];
    state?.observer?.disconnect();
    if (state?.timer) clearInterval(state.timer);
    if (state?.scheduler?.timeout) clearTimeout(state.scheduler.timeout);
    if (state?.artUrl) URL.revokeObjectURL(state.artUrl);
    delete window[STATE_KEY];
    return true;
  };

  const scheduler = { timeout: null };
  const scheduleEnsure = () => {
    if (scheduler.timeout) clearTimeout(scheduler.timeout);
    scheduler.timeout = setTimeout(() => {
      scheduler.timeout = null;
      ensure();
    }, 180);
  };
  const observer = new MutationObserver(scheduleEnsure);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  const timer = setInterval(ensure, 5000);
  window[STATE_KEY] = { ensure, cleanup, observer, timer, scheduler, artUrl, version: "1.0.1" };
  ensure();
  return { installed: true, version: "1.0.1" };
})(__DREAM_CSS_JSON__, __DREAM_ART_JSON__)
