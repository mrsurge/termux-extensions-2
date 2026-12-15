import { bindAppInstall } from "/static/js/te_app_install.mjs";
import { androidShellHost } from "./host.js";
import { launcherExtensions } from "./extensions/registry.js";

const root = document.querySelector("#launcher-root");
const refreshButton = document.querySelector("#refresh-apps");

async function packageRequest(path, sha256) {
  const headers = { 'Content-Type': 'application/vnd.te2.zip-path' };
  if (sha256) headers['X-TE2-Package-SHA256'] = sha256;
  const response = await fetch(sha256 ? '/api/apps/install' : '/api/apps/install/preview',
    { method: 'POST', headers, body: path, redirect: 'error' });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.error || 'App installer unavailable');
  return result.data;
}

bindAppInstall({
  async pick() {
    if (!(await fetch('/api/apps/catalog', {cache: 'no-store'})).ok) throw new Error('TE2 host unavailable');
    await import('/static/js/file_picker.js');
    const {path} = await window.teFilePicker.openFile({title: 'Choose app ZIP', startPath: '~'});
    return {path, origin: location.origin, info: await packageRequest(path)};
  },
  install: ({path, info}) => packageRequest(path, info.sha256),
  toast: androidShellHost.toast,
  refresh: () => Promise.all(extensionInstances.map(instance => instance?.refresh?.())),
});

const extensionInstances = launcherExtensions.map((extension) => {
  const surface = document.createElement("section");
  surface.dataset.launcherExtension = extension.id;
  root.appendChild(surface);
  return extension.mount(surface, androidShellHost);
});

refreshButton?.addEventListener("click", async () => {
  refreshButton.disabled = true;
  try {
    await androidShellHost.reloadApps();
    await Promise.all(extensionInstances.map((instance) => instance?.refresh?.()));
  } catch (error) {
    androidShellHost.toast(error?.message || "Refresh failed");
  } finally {
    refreshButton.disabled = false;
  }
});

window.addEventListener("pagehide", () => {
  extensionInstances.forEach((instance) => instance?.dispose?.());
}, { once: true });
