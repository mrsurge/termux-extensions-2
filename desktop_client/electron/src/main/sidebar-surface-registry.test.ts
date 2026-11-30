import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { toggleDetachedDevTools } from "./devtools";
import { buildSync } from "esbuild";
import type { WebContents } from "electron";
import type { ElectronSidebarSurfaceDescriptor } from "../shared/app-view-contracts";
import { ELECTRON_SIDEBAR_SURFACE_DESCRIPTOR_VERSION } from "../shared/app-view-contracts";
import type { DetachedSidebarSurfaceRegistryOptions } from "./sidebar-surface-registry";

class Contents extends EventEmitter {
  sent: unknown[] = [];
  reloads = 0;
  inspecting = false;
  isDevToolsOpened() { return this.inspecting; }
  openDevTools() { this.inspecting = true; }
  closeDevTools() { this.inspecting = false; }
  reloadIgnoringCache() { this.reloads++; }
  isDestroyed() { return false; }
  getURL() { return "http://localhost/app"; }
  close() {}
  setWindowOpenHandler() {}
  async loadURL() {}
  async executeJavaScript() {}
  send(...args: unknown[]) { this.sent.push(args); }
}
class View {
  static all: View[] = [];
  constructor() { View.all.push(this); }
  webContents = new Contents();
  setBackgroundColor() {}
  visibility: boolean[] = [];
  setVisible(visible: boolean) { this.visibility.push(visible); }
  bounds: Electron.Rectangle | null = null;
  setBounds(bounds: Electron.Rectangle) { this.bounds = bounds; }
}
class Window extends EventEmitter {
  static all: Window[] = [];
  webContents = new Contents();
  contentView = { addChildView() {}, removeChildView() {} };
  minimized = false;
  focusCount = 0;
  destroyed = false;
  constructor() { super(); Window.all.push(this); }
  setMenu() {}
  isDestroyed() { return this.destroyed; }
  isMinimized() { return this.minimized; }
  minimize() { this.minimized = true; }
  restore() { this.minimized = false; }
  show() {}
  focus() { this.focusCount++; }
  getContentSize() { return [980, 720]; }
  async loadURL() {}
}

test("detached minimize uses only the authenticated chrome owner and preserves restore", async () => {
  Window.all = [];
  View.all = [];
  const output = buildSync({ entryPoints: ["src/main/sidebar-surface-registry.ts"], bundle: true, platform: "node", format: "cjs", external: ["electron"], write: false });
  const module = { exports: {} };
  runInNewContext(output.outputFiles[0].text, {
    module, exports: module.exports, console, URL,
    require: (name: string) => {
      if (name === "electron") return { BrowserWindow: Window, WebContentsView: View };
      if (name === "node:path") return { resolve: (...parts: string[]) => parts.join("/") };
      throw new Error(`Unexpected import ${name}`);
    },
  });
  const { DetachedSidebarSurfaceRegistry } = module.exports as typeof import("./sidebar-surface-registry");
  const main = new Window();
  const app = new Contents();
  const registry = new DetachedSidebarSurfaceRegistry({
    toggleInspector: async (target: WebContents) => toggleDetachedDevTools(true, target),
    getMainWindow: () => main,
    getAppContents: () => app,
    getAppPath: () => ".",
    getAppViewBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    getAppZoomFactor: () => 1,
    getRelayOrigin: () => "http://localhost",
    shellUrl: "http://localhost/surface",
    frameworkPartition: "test",
    registerTrustedContents() {}, unregisterTrustedContents() {}, installContextMenu() {},
  } as unknown as DetachedSidebarSurfaceRegistryOptions);
  const descriptor: ElectronSidebarSurfaceDescriptor = {
    version: ELECTRON_SIDEBAR_SURFACE_DESCRIPTOR_VERSION, renderer: "url", hostId: "host", surfaceId: "one", presentationId: "p1",
    label: "One", url: "http://localhost/one", windowName: "", appId: "", projectPath: "",
    profileId: "", shellId: "", devRuntime: false, devTools: false, consoleWorkerId: "",
  };
  await registry.detach(descriptor, false);
  await registry.detach({ ...descriptor, surfaceId: "two", presentationId: "p2" }, false);
  registry.reloadAssets();
  assert.deepEqual(View.all.map(view => view.webContents.reloads), [1, 1]);
  const [, one, two] = Window.all;
  const sender = (value: Contents) => value as unknown as WebContents;
  assert.equal(registry.handleShellAction(sender(app), "minimize"), false);
  assert.equal(registry.handleShellAction(sender(new Contents()), "minimize"), false);
  assert.equal(registry.handleShellAction(sender(one.webContents), "minimize"), true);
  assert.equal(registry.handleShellAction(sender(one.webContents), "devtools"), true);
  assert.equal(View.all[0].webContents.inspecting, true);
  assert.equal(one.webContents.inspecting, false);
  assert.equal(View.all[1].webContents.inspecting, false);
  assert.equal(registry.handleShellAction(sender(one.webContents), "devtools"), true);
  assert.equal(View.all[0].webContents.inspecting, false);
  assert.equal(one.minimized, true);
  assert.equal(main.minimized, false);
  assert.equal(two.minimized, false);
  assert.equal(app.sent.length, 0, "minimize must not emit lifecycle actions");
  registry.focus("one", "p1");
  assert.equal(one.minimized, false);
  const priorFocus = one.focusCount;
  await registry.detach(descriptor, true);
  await registry.detach(descriptor, true);
  assert.equal(one.focusCount, priorFocus + 2, "every icon activation raises its existing window");
  one.destroyed = true;
  assert.equal(registry.handleShellAction(sender(one.webContents), "minimize"), false);
  View.all[0].webContents.emit("focus");
  assert.equal(app.sent.length, 0, "detached focus is not embedded activation");
  const embedded = { ...descriptor, renderer: "persistent-extension" as const,
    surfaceId: "embedded", presentationId: "p3" };
  const bounds = { x: 0, y: 0, width: 300, height: 400 };
  await registry.place(embedded, bounds, true);
  const embeddedView = View.all[2];
  embeddedView.visibility.length = 0;
  await registry.place(embedded, { ...bounds, height: 240 }, true);
  assert.ok(!embeddedView.visibility.includes(false), "resizing a visible pane must preserve input focus");
  const embeddedContents = embeddedView.webContents;
  embeddedContents.emit("focus");
  assert.deepEqual(JSON.parse(JSON.stringify(app.sent)), [[
    "te2-desktop:sidebar-surface-event",
    { type: "focused", hostId: "host", surfaceId: "embedded", presentationId: "p3" },
  ]]);
  const visibleBounds = embeddedView.bounds;
  await registry.place(embedded, { ...bounds, x: 800, width: 0 }, false);
  assert.equal(embeddedView.visibility.at(-1), false);
  assert.equal(embeddedView.bounds, visibleBounds, "hidden sidebar does not squash the live document");
  embeddedContents.emit("focus");
  assert.equal(app.sent.length, 1, "hidden content cannot claim foreground");
  await registry.place(embedded, bounds, true);
  assert.equal(embeddedView.visibility.at(-1), true);
  assert.equal(embeddedView.bounds?.width, bounds.width);
  assert.equal(View.all.length, 3, "reopening must reuse the original native view");
  await registry.place({ ...embedded, presentationId: "p4" }, bounds, true);
  embeddedContents.emit("focus");
  assert.equal(app.sent.length, 1, "replaced content cannot claim foreground");
  const panelWindow = new Window();
  let attaches = 0;
  let releases = 0;
  panelWindow.contentView.addChildView = () => { attaches++; };
  panelWindow.contentView.removeChildView = () => { releases++; };
  const count = View.all.length;
  registry.panelAction("transfer", "embedded", "p4");
  assert.equal(registry.panelSnapshot().active, "embedded");
  const place = () => registry.placePanel("embedded", "p4", bounds, panelWindow as unknown as Electron.BrowserWindow);
  place();
  await registry.place({ ...embedded, presentationId: "p4" }, bounds, true);
  place();
  assert.equal(attaches, 1);
  assert.equal(releases, 0);
  registry.selectFiles();
  assert.equal(registry.panelSnapshot().active, "");
  registry.panelAction("select", "embedded", "p4");
  place();
  registry.releasePanelOwners();
  assert.equal(releases, 1);
  registry.panelAction("return", "embedded", "p4");
  assert.equal(registry.panelSnapshot().panels.length, 0);
  assert.equal(View.all.length, count, "transfer retained the original extension page");
});

test("detached chrome exposes the minimize action, not main window control", () => {
  const source = readFileSync("src/surface/index.tsx", "utf8");
  assert.match(source, /aria-label="Minimize detached window"/);
  assert.match(source, /act\("minimize"\)/);
  assert.doesNotMatch(source, /window_control/);
});
