import assert from "node:assert/strict";
import test from "node:test";
import { configureWaylandColor } from "./wayland-color";

const feature = "WaylandWpColorManagerV1";
function run(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, switches: Record<string, string> = {}) {
  const writes: string[] = [];
  const cli = {
    getSwitchValue: (key: string) => switches[key] ?? "",
    appendSwitch(key: string, value = "") { writes.push(value); switches[key] = value; },
  };
  configureWaylandColor(platform, env, cli);
  configureWaylandColor(platform, env, cli);
  return writes;
}
test("Wayland desktop merges once and preserves explicit feature choices", () => {
  const env = {XDG_SESSION_TYPE:"wayland"};
  assert.deepEqual(run("linux", env, {"disable-features":"Foo,Bar"}), ["Foo,Bar," + feature]);
  assert.deepEqual(run("linux", env, {"disable-features":feature}), []);
  assert.deepEqual(run("linux", env, {"enable-features":feature + "<Trial"}), []);
});
test("honors Ozone selection, with no change to Android, X11 or headless sessions", () => {
  assert.deepEqual(run("linux", {}, {"ozone-platform":"wayland"}), [feature]);
  assert.deepEqual(run("linux", {WAYLAND_DISPLAY:"wayland-0"}), [feature]);
  assert.deepEqual(run("linux", {XDG_SESSION_TYPE:"wayland"}, {"ozone-platform":"x11"}), []);
  assert.deepEqual(run("linux", {XDG_SESSION_TYPE:"x11", WAYLAND_DISPLAY:"wayland-0"}), []);
  assert.deepEqual(run("linux", {}), []);
  assert.deepEqual(run("android", {XDG_SESSION_TYPE:"wayland"}), []);
});
