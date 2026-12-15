const API_ROOT = "/android-api";

async function request(path, options = {}) {
  const response = await fetch(`${API_ROOT}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.ok === false) {
    throw new Error(body.error || `HTTP ${response.status}`);
  }
  return body.data;
}

let toastTimer = 0;

export function toast(message) {
  const element = document.querySelector("#toast");
  if (!element) return;
  element.textContent = String(message || "");
  element.dataset.visible = "true";
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    element.dataset.visible = "false";
  }, 2800);
}

export const androidShellHost = {
  async openNewWindow(id) {
    const child = window.open('about:blank', '_blank');
    if (!child) throw new Error('Allow pop-ups to open another window.');
    child.opener = null;
    try {
      const result = await androidShellHost.openApp(id);
      if (!result?.url) throw new Error('App URL unavailable');
      child.location.replace(result.url);
    } catch (error) { child.close(); throw error; }
  },
  async uninstallApp(id, origin) {
    if (!origin || (await androidShellHost.getFrameworkStatus()).frameworkBaseUrl !== origin)
      throw new Error('Host changed. Refresh the launcher.');
    const response = await fetch('/api/apps/' + encodeURIComponent(id) + '/uninstall', {
      method: 'POST', redirect: 'error', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({confirm:id}),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || 'Uninstall failed');
    return result.data;
  },
  getApps: () => request("/apps"),
  reloadApps: () => request("/apps/reload", { method: "POST" }),
  openApp: (appId) => request(`/apps/${encodeURIComponent(appId)}/open`, { method: "POST" }),
  quitApp: (appId) => request(`/apps/${encodeURIComponent(appId)}/quit`, { method: "POST" }),
  getSettings: () => request("/settings"),
  saveSettings: (settings) => request("/settings", {
    method: "PUT",
    body: JSON.stringify(settings),
  }),
  getFrameworkBookmarks: () => request("/framework-bookmarks"),
  saveFrameworkBookmark: (bookmark) => request("/framework-bookmarks", {
    method: "POST",
    body: JSON.stringify(bookmark),
  }),
  deleteFrameworkBookmark: (name) => request("/framework-bookmarks", {
    method: "DELETE",
    body: JSON.stringify({ name }),
  }),
  getFrameworkStatus: () => request("/framework/status"),
  getFwsStatus: () => request("/fws/status"),
  getAssetStatus: () => request("/assets/status"),
  updateAssets: () => request("/assets/update", { method: "POST" }),
  openBatterySettings: () => request("/power/settings", { method: "POST" }),
  toast,
};
