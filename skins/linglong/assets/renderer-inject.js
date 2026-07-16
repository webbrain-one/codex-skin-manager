((cssText, artDataUrl) => {
  const STATE_KEY = "__CODEX_LINGLONG_SKIN_STATE__";
  const STYLE_ID = "codex-linglong-skin-style";
  const CHROME_ID = "codex-linglong-skin-chrome";
  const ROOT_CLASS = "codex-linglong-skin";
  window.__CODEX_LINGLONG_SKIN_DISABLED__ = false;

  const previous = window[STATE_KEY];
  if (previous?.observer) previous.observer.disconnect();
  if (previous?.timer) clearInterval(previous.timer);
  if (previous?.scheduler?.timeout) clearTimeout(previous.scheduler.timeout);
  const artUrl = previous?.artUrl || (() => {
    const comma = artDataUrl.indexOf(",");
    const mime = artDataUrl.slice(5, comma).replace(/;base64$/, "") || "image/png";
    const binary = atob(artDataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  })();
  const existingStyle = document.getElementById(STYLE_ID);
  if (existingStyle) {
    existingStyle.textContent = cssText;
    existingStyle.dataset.lVersion = "1";
  }

  const ensure = () => {
    if (window.__CODEX_LINGLONG_SKIN_DISABLED__) return;
    const root = document.documentElement;
    if (!root) return;
    root.classList.add(ROOT_CLASS);
    root.style.setProperty("--linglong-art", `url("${artUrl}")`);

    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      (document.head || root).appendChild(style);
    }
    if (style.dataset.lVersion !== "1") {
      style.textContent = cssText;
      style.dataset.lVersion = "1";
    }

    const shellMain = document.querySelector("main.main-surface") || document.querySelector("main");
    const home = document.querySelector('[role="main"]:has([data-testid="home-icon"])');
    for (const candidate of document.querySelectorAll('[role="main"].linglong-home')) {
      if (candidate !== home) candidate.classList.remove("linglong-home");
    }
    if (home) home.classList.add("linglong-home");

    if (!shellMain || !document.body) return;
    shellMain.classList.toggle("linglong-home-shell", Boolean(home));
    let chrome = document.getElementById(CHROME_ID);
    if (!chrome || chrome.parentElement !== document.body) {
      chrome?.remove();
      chrome = document.createElement("div");
      chrome.id = CHROME_ID;
      chrome.setAttribute("aria-hidden", "true");
      chrome.innerHTML = `
        <div class="linglong-brand"><span class="linglong-seal">炁</span><span><b>灵笼专属皮肤</b><small>Codex · 极光白月魁</small></span></div>
        <div class="linglong-signature">生命元炁 · 太极归一</div>
        <div class="linglong-clouds"><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="linglong-ornament"><span>✦</span>地面探索<span>✦</span>元炁引流<span>✦</span></div>
        <div class="linglong-scroll"></div>`;
      document.body.appendChild(chrome);
    }
    const shellBox = shellMain.getBoundingClientRect();
    chrome.style.left = `${Math.round(shellBox.left)}px`;
    chrome.style.top = `${Math.round(shellBox.top)}px`;
    chrome.style.width = `${Math.round(shellBox.width)}px`;
    chrome.style.height = `${Math.round(shellBox.height)}px`;
    chrome.classList.toggle("linglong-home-shell", Boolean(home));
  };

  const cleanup = () => {
    window.__CODEX_LINGLONG_SKIN_DISABLED__ = true;
    document.documentElement?.classList.remove(ROOT_CLASS);
    document.documentElement?.style.removeProperty("--linglong-art");
    document.querySelectorAll(".linglong-home").forEach((node) => node.classList.remove("linglong-home"));
    document.querySelectorAll(".linglong-home-shell").forEach((node) => node.classList.remove("linglong-home-shell"));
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
  window[STATE_KEY] = { ensure, cleanup, observer, timer, scheduler, artUrl, version: "1.0.0" };
  ensure();
  return { installed: true, version: "1.0.0" };
})(__DREAM_CSS_JSON__, __DREAM_ART_JSON__)
