import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Window } from "happy-dom";

const source = await readFile(new URL("../../../templates/app_shell.html", import.meta.url), "utf8");
const start = source.indexOf("let appShellMetricsRaf");
const metrics = source.slice(start, source.indexOf("function scheduleAppShellLayoutMetrics", start));

test("desktop Code TE2 uses stable CSS dimensions and restores measured viewport sizing", async () => {
  const win = new Window();
  try {
    const doc = win.document;
    doc.body.innerHTML = '<script type="application/json" id="__app_id_json">"code_te2"</script><header class="app-toolbar"></header><div id="app-container"></div>';
    const root = doc.documentElement;
    const height = name => root.style.getPropertyValue(name);
    const viewport = { height: win.innerHeight, offsetTop: 0, scale: 1 };
    Object.defineProperty(win, "visualViewport", {value: viewport});
    Object.defineProperty(doc.querySelector("header"), "offsetHeight", {value: 54});
    let reads = 0;
    Object.defineProperty(doc.getElementById("app-container"), "clientHeight", {get() { reads++; return 520; }});
    const update = win.eval("(() => {" + metrics + "; return updateAppShellLayoutMetrics; })()");
    update();
    update();
    assert.equal(reads, 0);
    assert.equal(height("--te-shell-viewport-height"), "100dvh");
    assert.equal(height("--framework-toolbar-height"), "54px");
    assert.match(height("--te-app-container-height"), /calc\(100dvh - var\(--framework-toolbar-height/);
    viewport.height = 574;
    update();
    assert.equal(height("--te-shell-viewport-height"), "574px");
    assert.equal(height("--te-app-container-height"), "520px");
    viewport.height = win.innerHeight;
    for (const mode of ["te-embed", "gv-native"]) {
      root.className = mode;
      update();
      assert.equal(height("--framework-toolbar-height"), "0px");
      assert.equal(height("--te-app-container-height"), "520px");
    }
    root.className = "";
    update();
    assert.equal(height("--te-shell-viewport-height"), "100dvh");
  } finally { await win.happyDOM.abort(); }
});
