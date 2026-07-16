((cssText, artDataUrl, themeConfig) => {
  const STATE_KEY = "__CODEX_MIKU_SKIN_STATE__";
  const DISABLED_KEY = "__CODEX_MIKU_SKIN_DISABLED__";
  const STYLE_ID = "codex-miku-skin-style";
  const CHROME_ID = "codex-miku-skin-chrome";
  const ROOT_CLASS = "codex-miku-skin";
  const HOME_CLASS = "miku-home";
  const HOME_SHELL_CLASS = "miku-home-shell";
  const ART_VAR = "--miku-art";
  const VERSION = "1.0.0";
  const THEME = themeConfig && typeof themeConfig === "object" ? themeConfig : {};
  window[DISABLED_KEY] = false;

  const previous = window[STATE_KEY];
  if (previous?.observer) previous.observer.disconnect();
  if (previous?.timer) clearInterval(previous.timer);
  if (previous?.scheduler?.timeout) clearTimeout(previous.scheduler.timeout);
  if (previous?.resizeHandler) window.removeEventListener("resize", previous.resizeHandler);
  if (previous?.artUrl) URL.revokeObjectURL(previous.artUrl);

  const artUrl = (() => {
    const comma = artDataUrl.indexOf(",");
    const mime = /^data:([^;,]+)/.exec(artDataUrl)?.[1] || "image/png";
    const binary = atob(artDataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  })();

  const ensure = () => {
    if (window[DISABLED_KEY]) return;
    const root = document.documentElement;
    if (!root) return;
    root.classList.add(ROOT_CLASS);
    root.style.setProperty(ART_VAR, `url("${artUrl}")`);

    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      (document.head || root).appendChild(style);
    }
    if (style.dataset.mikuSkinVersion !== VERSION) {
      style.textContent = cssText;
      style.dataset.mikuSkinVersion = VERSION;
    }

    const shellMain = document.querySelector("main.main-surface") || document.querySelector("main");
    const homeIndicator = document.querySelector('[data-testid="home-icon"]');
    const home = homeIndicator?.closest('[role="main"]') ||
      [...document.querySelectorAll('[role="main"]')].find((c) =>
        c.querySelector('[data-feature="game-source"]') &&
        c.querySelector('.group\\\\/home-suggestions')) || null;
    for (const c of document.querySelectorAll('[role="main"].miku-home')) {
      if (c !== home) c.classList.remove(HOME_CLASS);
    }
    if (home) home.classList.add(HOME_CLASS);

    if (!shellMain || !document.body) return;
    shellMain.classList.toggle(HOME_SHELL_CLASS, Boolean(home));
    let chrome = document.getElementById(CHROME_ID);
    if (!chrome || chrome.parentElement !== document.body) {
      chrome?.remove();
      chrome = document.createElement("div");
      chrome.id = CHROME_ID;
      chrome.setAttribute("aria-hidden", "true");
      chrome.innerHTML = `
        <div class="miku-brand">
          <span class="miku-seal">歌</span>
          <span><b>HATSUNE MIKU</b><small>TEAL CONCERT</small></span>
        </div>
        <div class="miku-signature">MIKU-STAGE: LIVE</div>
        <div class="miku-clouds"><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="miku-scroll"></div>
        <div class="miku-ornament">✦  ✦  ✦  <span>VOCAL_LINK_OK</span></div>`;
      document.body.appendChild(chrome);
    }
    const shellBox = shellMain.getBoundingClientRect();
    chrome.style.left = `${Math.round(shellBox.left)}px`;
    chrome.style.top = `${Math.round(shellBox.top)}px`;
    chrome.style.width = `${Math.round(shellBox.width)}px`;
    chrome.style.height = `${Math.round(shellBox.height)}px`;
    chrome.classList.toggle(HOME_SHELL_CLASS, Boolean(home));
  };

  const cleanup = () => {
    window[DISABLED_KEY] = true;
    document.documentElement?.classList.remove(ROOT_CLASS);
    document.documentElement?.style.removeProperty(ART_VAR);
    document.querySelectorAll(`.${HOME_CLASS}`).forEach((node) => node.classList.remove(HOME_CLASS));
    document.querySelectorAll(`.${HOME_SHELL_CLASS}`).forEach((node) => node.classList.remove(HOME_SHELL_CLASS));
    document.getElementById(STYLE_ID)?.remove();
    document.getElementById(CHROME_ID)?.remove();
    const state = window[STATE_KEY];
    state?.observer?.disconnect();
    if (state?.timer) clearInterval(state.timer);
    if (state?.scheduler?.timeout) clearTimeout(state.scheduler.timeout);
    if (state?.resizeHandler) window.removeEventListener("resize", state.resizeHandler);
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
  const resizeHandler = scheduleEnsure;
  window.addEventListener("resize", resizeHandler, { passive: true });
  window[STATE_KEY] = { ensure, cleanup, observer, timer, scheduler, resizeHandler, artUrl, version: VERSION };
  ensure();
  return { installed: true, version: VERSION };
})(__DREAM_CSS_JSON__, __DREAM_ART_JSON__, {})
