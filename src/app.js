const grid = document.getElementById("skinGrid");
const toast = document.getElementById("toast");
const overlay = document.getElementById("overlay");
const overlayText = document.getElementById("overlayText");
const pillCodex = document.getElementById("pillCodex");
const pillActive = document.getElementById("pillActive");
const chkRestart = document.getElementById("chkRestart");

function showToast(message, type = "") {
  toast.hidden = false;
  toast.className = `toast ${type}`.trim();
  toast.textContent = message;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    toast.hidden = true;
  }, 4200);
}

function setBusy(busy, text = "处理中…") {
  overlay.hidden = !busy;
  overlay.classList.toggle("show", busy);
  overlayText.textContent = text;
  document.querySelectorAll("button").forEach((b) => {
    b.disabled = busy;
  });
}

function friendlyError(err) {
  const msg = err?.message || String(err || "");
  if (/未找到|not found|指定客户端|CODEX_APP_PATH/i.test(msg)) {
    return "未自动找到 ChatGPT/Codex。请点「指定客户端」选择 ChatGPT.exe，或先打开官方客户端后再试。";
  }
  if (/调试端口|CDP|remote-debugging|未打开调试/i.test(msg)) {
    return "未能打开调试端口。请勾选「自动重启」，先完全退出 ChatGPT/Codex 再点换肤（仅窗口开着但无调试口时无法注入立绘）。";
  }
  if (/校验|verify|verification|换肤未完成/i.test(msg)) {
    return "皮肤已尝试应用，但界面校验未通过，请稍后重试。";
  }
  return msg.replace(/\s{2,}/g, " ").trim() || "操作失败，请重试。";
}

function render(status) {
  if (status.codexRunning) {
    if (status.debugReady) {
      pillCodex.textContent = "ChatGPT 已就绪";
      pillCodex.className = "pill ok";
    } else {
      pillCodex.textContent = "ChatGPT 运行中，换肤可能需要重启";
      pillCodex.className = "pill warn";
    }
  } else {
    pillCodex.textContent = "ChatGPT 未打开";
    pillCodex.className = "pill";
  }

  const active = status.skins.find((s) => s.active);
  pillActive.textContent = active ? `当前皮肤：${active.name}` : "当前皮肤：无";
  pillActive.className = active ? "pill ok" : "pill";

  grid.innerHTML = "";
  for (const skin of status.skins) {
    const card = document.createElement("article");
    card.className = `card${skin.active ? " active" : ""}`;
    const previewImg = skin.previewUrl
      ? `<img class="preview-img" src="${skin.previewUrl}" alt="${skin.name}" draggable="false" />`
      : "";
    const sourceTag = skin.builtin
      ? `<span class="tag">内置</span>`
      : `<span class="tag">已导入</span>`;
    const deleteBtn =
      skin.source === "user" || !skin.builtin
        ? `<button class="soft" data-delete="${skin.id}" data-name="${skin.name}">删除</button>`
        : "";
    card.innerHTML = `
      <div class="preview" style="background:${skin.previewGradient}">
        ${previewImg}
        <span class="badge${skin.active ? " on" : ""}">${skin.active ? "使用中" : "可选"}</span>
      </div>
      <div class="meta">
        <h2>${skin.name}</h2>
        <p>${skin.description || ""}</p>
        <div class="tags">${sourceTag}${(skin.tags || []).map((t) => `<span class="tag">${t}</span>`).join("")}</div>
        <div class="actions">
          <button class="primary" data-apply="${skin.id}" data-name="${skin.name}">
            ${skin.active ? "重新应用" : "使用此皮肤"}
          </button>
          <button class="ghost" data-export="${skin.id}" data-name="${skin.name}">导出</button>
          ${deleteBtn}
        </div>
      </div>
    `;
    grid.appendChild(card);
  }

  grid.querySelectorAll("[data-apply]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-apply");
      const name = btn.getAttribute("data-name") || "皮肤";
      setBusy(true, `正在换上「${name}」…`);
      try {
        await window.skinAPI.apply(id, { restart: chkRestart.checked });
        showToast(`已换上「${name}」`, "ok");
        await refresh();
      } catch (err) {
        showToast(friendlyError(err), "error");
      } finally {
        setBusy(false);
      }
    });
  });

  grid.querySelectorAll("[data-export]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-export");
      const name = btn.getAttribute("data-name") || "皮肤";
      setBusy(true, `正在导出「${name}」…`);
      try {
        const result = await window.skinAPI.exportSkin(id);
        if (result?.canceled) return;
        showToast(`已导出「${name}」`, "ok");
        if (result?.path) await window.skinAPI.revealExport(result.path);
      } catch (err) {
        showToast(friendlyError(err), "error");
      } finally {
        setBusy(false);
      }
    });
  });

  grid.querySelectorAll("[data-delete]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-delete");
      const name = btn.getAttribute("data-name") || "皮肤";
      if (!confirm(`确定删除皮肤「${name}」吗？`)) return;
      setBusy(true, `正在删除「${name}」…`);
      try {
        await window.skinAPI.deleteSkin(id);
        showToast(`已删除「${name}」`, "ok");
        await refresh();
      } catch (err) {
        showToast(friendlyError(err), "error");
      } finally {
        setBusy(false);
      }
    });
  });
}

async function refresh() {
  const status = await window.skinAPI.status();
  render(status);
  return status;
}

const helpModal = document.getElementById("helpModal");
function openHelp() {
  helpModal.hidden = false;
  helpModal.classList.add("show");
}
function closeHelp() {
  helpModal.hidden = true;
  helpModal.classList.remove("show");
}
document.getElementById("btnHelp").addEventListener("click", openHelp);
document.getElementById("btnHelpClose").addEventListener("click", closeHelp);
helpModal.addEventListener("click", (e) => {
  if (e.target === helpModal) closeHelp();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && helpModal.classList.contains("show")) closeHelp();
});

document.getElementById("btnImport").addEventListener("click", async () => {
  setBusy(true, "请确认安全提示并选择皮肤包…");
  try {
    const result = await window.skinAPI.importSkin();
    if (result?.canceled) {
      showToast("已取消导入");
      return;
    }
    const hash = result.injectSha256
      ? `（脚本 ${result.injectSha256.slice(0, 10)}…）`
      : "";
    showToast(`已导入「${result.name || result.skinId}」${hash}`, "ok");
    await refresh();
  } catch (err) {
    showToast(friendlyError(err), "error");
  } finally {
    setBusy(false);
  }
});

document.getElementById("btnRefresh").addEventListener("click", async () => {
  setBusy(true, "刷新中…");
  try {
    await refresh();
    showToast("已刷新", "ok");
  } catch (err) {
    showToast(friendlyError(err), "error");
  } finally {
    setBusy(false);
  }
});

document.getElementById("btnChooseApp").addEventListener("click", async () => {
  try {
    const result = await window.skinAPI.chooseApp();
    if (result?.canceled) return;
    showToast(result?.appPath ? `已指定：${result.appPath}` : "已保存客户端路径", "ok");
  } catch (err) {
    showToast(friendlyError(err), "error");
  }
});

document.getElementById("btnRestore").addEventListener("click", async () => {
  setBusy(true, "正在还原配色并自动重开 ChatGPT…");
  try {
    const result = await window.skinAPI.restore({ restoreTheme: true });
    if (result?.relaunched) {
      showToast("已完全还原，ChatGPT 已自动重开并恢复官方配色", "ok");
    } else if (result?.refreshed) {
      showToast("已完全还原，界面已刷新", "ok");
    } else {
      showToast("已完全还原", "ok");
    }
    await refresh();
  } catch (err) {
    showToast(friendlyError(err), "error");
  } finally {
    setBusy(false);
  }
});

(async () => {
  try {
    // 运行状态由 status 统一判断；不要用固定安装路径检测结果阻断界面。
    // ChatGPT 可能安装在自定义位置，但已经运行且调试端口可用。
    await refresh();
  } catch (err) {
    showToast(friendlyError(err), "error");
  }
})();

const wallpaperModal = document.getElementById("wallpaperModal");
const wallpaperForm = document.getElementById("wallpaperForm");
const wallpaperBase = document.getElementById("wallpaperBase");
const wallpaperPath = document.getElementById("wallpaperPath");
const wallpaperFileName = document.getElementById("wallpaperFileName");
const latestStatus = null;
async function openWallpaper() {
  wallpaperModal.hidden = false; wallpaperModal.classList.add("show");
  const status = latestStatus || await window.skinAPI.status();
  wallpaperBase.innerHTML = status.skins.map((skin) => `<option value="${skin.id}">${skin.name}${skin.builtin ? "（内置）" : ""}</option>`).join("");
}

function closeWallpaper() { wallpaperModal.hidden = true; wallpaperModal.classList.remove("show"); }
document.getElementById("btnWallpaper").addEventListener("click", openWallpaper);
document.getElementById("btnWallpaperClose").addEventListener("click", closeWallpaper);
document.getElementById("btnWallpaperCancel").addEventListener("click", closeWallpaper);
wallpaperModal.addEventListener("click", (e) => { if (e.target === wallpaperModal) closeWallpaper(); });
document.getElementById("btnChooseWallpaper").addEventListener("click", async () => {
  const picked = await window.skinAPI.chooseWallpaper();
  if (!picked?.path) return;
  wallpaperPath.value = picked.path;
  wallpaperFileName.textContent = picked.name || picked.path.split(/[\\/]/).pop();
});

["themeOverlay", "themeOpacity"].forEach((id) => {
  const input = document.getElementById(id);
  const output = document.getElementById(`${id}Value`);
  input.addEventListener("input", () => { output.value = `${input.value}%`; output.textContent = `${input.value}%`; });
});
wallpaperForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!wallpaperPath.value) { showToast("请先选择壁纸", "error"); return; }
  setBusy(true, "正在生成自定义主题…");
  try {
    const result = await window.skinAPI.designWallpaper({
      baseSkinId: wallpaperBase.value,
      imagePath: wallpaperPath.value,
      name: document.getElementById("wallpaperName").value,
      fit: document.getElementById("wallpaperFit").value,
      position: document.getElementById("wallpaperPosition").value,
      accent: document.getElementById("themeAccent").value,
      background: document.getElementById("themeBackground").value,
      text: document.getElementById("themeText").value,
      panel: document.getElementById("themePanel").value,
      font: document.getElementById("themeFont").value,
      radius: document.getElementById("themeRadius").value,
      overlay: document.getElementById("themeOverlay").value,
      opacity: document.getElementById("themeOpacity").value,
    });
    closeWallpaper(); wallpaperForm.reset(); wallpaperPath.value = ""; wallpaperFileName.textContent = "支持 PNG、JPG、WebP，最大 50 MB";
    await refresh(); showToast(`已生成「${result.name}」`, "ok");
  } catch (err) { showToast(friendlyError(err), "error"); }
  finally { setBusy(false); }
});
