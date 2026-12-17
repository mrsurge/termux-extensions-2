// in `android_shell/extensions/`
import { addAppActions } from "../../te_app_install.mjs";

function setFrameworkStatus(online, frameworkBaseUrl, error = "") {
  const status = document.querySelector("#framework-status");
  if (!status) return;
  status.dataset.state = online ? "online" : "offline";
  status.textContent = online
    ? `Connected to ${frameworkBaseUrl}`
    : `Framework offline${error ? ` — ${error}` : ""}`;
  status.title = online ? "" : error;
}

function resolveIcon(app) {
  const source = typeof app.icon_src === "string" ? app.icon_src.trim() : "";
  if (source) return { source, text: "" };
  const text = String(app.icon_emoji || app.icon_text || "").trim();
  return { source: "", text };
}

let activeCardMenu = null;

function closeActiveCardMenu() {
  if (!activeCardMenu) return;
  activeCardMenu.dataset.open = "false";
  activeCardMenu.firstElementChild.dispatchEvent(new Event("reset-actions"));
  activeCardMenu = null;
}

function clampMenuOffset(value, min, max) {
  if (!Number.isFinite(value) || max <= min) return min;
  return Math.max(min, Math.min(max, value));
}

function renderApps(root, host, payload) {
  if (activeCardMenu && payload?.online && activeCardMenu.dataset.origin === payload.frameworkBaseUrl) return;
  const apps = Array.isArray(payload?.apps) ? payload.apps : [];
  setFrameworkStatus(
    !!payload?.online,
    payload?.frameworkBaseUrl || "framework",
    String(payload?.error || ""),
  );

  closeActiveCardMenu();
  root.innerHTML = "";
  if (apps.length === 0) {
    root.innerHTML = '<div class="empty-state">No applications available.</div>';
    return;
  }

  const grid = document.createElement("div");
  grid.className = "apps-grid";

  apps.forEach((app) => {
    const card = document.createElement("article");
    card.className = "app-card";
    card.dataset.running = String(!!app.running);

    const launch = document.createElement("button");
    launch.type = "button";
    launch.className = "app-launch-button";
    launch.title = app.description || app.name || app.id;

    const icon = document.createElement("span");
    icon.className = "app-icon";
    if (app.id === "code_te2") icon.classList.add("app-icon-code-te2");
    const resolvedIcon = resolveIcon(app);
    if (resolvedIcon.source) {
      const image = document.createElement("img");
      image.src = resolvedIcon.source;
      image.alt = "";
      image.loading = "lazy";
      image.decoding = "async";
      icon.appendChild(image);
    } else {
      icon.textContent = resolvedIcon.text || String(app.name || app.id || "?").slice(0, 1);
    }

    const name = document.createElement("span");
    name.className = "app-name";
    name.textContent = app.name || app.id;
    launch.append(icon, name);

    launch.addEventListener("click", async () => {
      launch.disabled = true;
      try {
        const result = await host.openApp(app.id);
        if (result?.focused) {
          launch.disabled = false;
          return;
        }
        if (!result?.url) throw new Error("App open response is missing a URL");
        host.navigate(result.url);
      } catch (error) {
        host.toast(error?.message || "Failed to open app");
        launch.disabled = false;
      }
    });

    card.appendChild(launch);
    if (!app.local) {
      let longPressTimer = 0;
      let suppressClickUntil = 0;
      let pointerId = null;
      let startX = 0;
      let startY = 0;

      const menuGroup = document.createElement("div");
      menuGroup.className = "app-card-menu-group";
      menuGroup.dataset.open = "false";
      menuGroup.dataset.origin = payload.frameworkBaseUrl || "";

      const menu = document.createElement("div");
      menu.className = "app-card-menu";
      menu.setAttribute("role", "menu");

      const closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.className = "app-card-menu-close";
      closeButton.setAttribute("role", "menuitem");
      closeButton.setAttribute("aria-label", `Close ${app.name || app.id}`);
      closeButton.innerHTML = `
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path d="M3 3l10 10M13 3L3 13"></path>
        </svg>
        <span>Close</span>
      `;

      const openCardMenu = (event) => {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        const rect = card.getBoundingClientRect();
        const localX = typeof event?.clientX === "number"
          ? event.clientX - rect.left
          : rect.width - 20;
        const localY = typeof event?.clientY === "number"
          ? event.clientY - rect.top
          : 18;
        closeActiveCardMenu();
        menuGroup.dataset.open = "true";
        menu.style.left = `${clampMenuOffset(rect.left + localX, 4, window.innerWidth - menu.offsetWidth - 4)}px`;
        menu.style.top = `${clampMenuOffset(rect.top + localY, 4, window.innerHeight - menu.offsetHeight - 4)}px`;
        activeCardMenu = menuGroup;
        suppressClickUntil = Date.now() + 900;
        menu.firstElementChild.focus({ preventScroll: true });
      };

      closeButton.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeButton.disabled = true;
        try {
          await host.quitApp(app.id);
          closeActiveCardMenu();
          await refresh();
        } catch (error) {
          host.toast(error?.message || "Failed to quit app");
          closeButton.disabled = false;
        }
      });

      card.addEventListener("contextmenu", openCardMenu);
      card.addEventListener("pointerdown", (event) => {
        if (event.pointerType !== "touch" || menu.contains(event.target)) return;
        pointerId = event.pointerId;
        startX = event.clientX;
        startY = event.clientY;
        longPressTimer = window.setTimeout(() => openCardMenu(event), 520);
      });
      card.addEventListener("pointermove", (event) => {
        if (event.pointerId !== pointerId || !longPressTimer) return;
        if (
          Math.abs(event.clientX - startX) > 8
          || Math.abs(event.clientY - startY) > 8
        ) {
          clearTimeout(longPressTimer);
          longPressTimer = 0;
        }
      });
      const clearLongPress = (event) => {
        if (pointerId !== null && event.pointerId !== pointerId) return;
        clearTimeout(longPressTimer);
        longPressTimer = 0;
        pointerId = null;
      };
      card.addEventListener("pointerup", clearLongPress);
      card.addEventListener("pointercancel", clearLongPress);
      launch.addEventListener("click", (event) => {
        if (Date.now() >= suppressClickUntil) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        suppressClickUntil = 0;
      }, { capture: true });

      addAppActions({ app, host, icon, menu, close: closeActiveCardMenu, refresh, origin: payload.frameworkBaseUrl });
      if (app.running) menu.appendChild(closeButton);
      menuGroup.appendChild(menu);
      card.appendChild(menuGroup);
    }
    grid.appendChild(card);
  });

  root.appendChild(grid);
}

let activeRoot = null;
let activeHost = null;
let refreshTimer = 0;
let refreshPromise = null;

async function runRefresh(root, host) {
  try {
    const payload = await host.getApps();
    if (root === activeRoot && host === activeHost) {
      renderApps(root, host, payload);
    }
  } catch (error) {
    if (root === activeRoot && host === activeHost) {
      setFrameworkStatus(false, "");
      root.innerHTML = '<div class="empty-state">Settings is temporarily unavailable.</div>';
    }
  }
}

function refresh() {
  if (!activeRoot || !activeHost) return Promise.resolve();
  if (refreshPromise) return refreshPromise;
  const root = activeRoot;
  const host = activeHost;
  const nextRefresh = runRefresh(root, host);
  refreshPromise = nextRefresh;
  void nextRefresh.finally(() => {
    if (refreshPromise === nextRefresh) refreshPromise = null;
  });
  return nextRefresh;
}

async function renderLocalThenRefresh(root, host) {
  try {
    if (typeof host.getLocalApps === "function") {
      const payload = await host.getLocalApps();
      if (root === activeRoot && host === activeHost) {
        renderApps(root, host, payload);
      }
    }
  } catch {
    // The full refresh below owns the fallback state.
  }
  await refresh();
}

export const appsExtension = {
  id: "apps",
  mount(root, host) {
    activeRoot = root;
    activeHost = host;
    void renderLocalThenRefresh(root, host);
    refreshTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 5000);
    const closeMenuOnPointerDown = (event) => {
      if (!activeCardMenu || activeCardMenu.contains(event.target)) return;
      closeActiveCardMenu();
    };
    const closeMenuOnKeyDown = (event) => {
      if (event.key === "Escape") closeActiveCardMenu();
    };
    document.addEventListener("pointerdown", closeMenuOnPointerDown);
    document.addEventListener("keydown", closeMenuOnKeyDown);
    return {
      refresh,
      dispose() {
        document.removeEventListener("pointerdown", closeMenuOnPointerDown);
        document.removeEventListener("keydown", closeMenuOnKeyDown);
        closeActiveCardMenu();
        clearInterval(refreshTimer);
        refreshTimer = 0;
        activeRoot = null;
        activeHost = null;
        refreshPromise = null;
      },
    };
  },
};
