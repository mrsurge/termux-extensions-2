import assert from "node:assert/strict";
import { test } from "node:test";
import { destinationPath } from "./host-switch";

const relay = "http://localhost:5000";
const active = [{id: "editor", running: true}];
test("host selection retains only the active app's own path", () => {
  assert.equal(destinationPath(active, "editor", relay + "/app/editor/path?token=old", relay), "/app/editor/path");
  assert.equal(destinationPath(active, "editor", "https://other/app/editor/path", relay), "/app/editor");
  assert.equal(destinationPath(active, "editor", relay + "/app?app_id=editor", relay), "/app/editor");
});
test("inactive, missing and launcher selections go home; invalid responses fail", () => {
  assert.equal(destinationPath([{id:"editor", running:false}], "editor", "", relay), null);
  assert.equal(destinationPath(active, "terminal", "", relay), null);
  assert.equal(destinationPath(active, "", "", relay), null);
  assert.throws(() => destinationPath({}, "editor", "", relay));
});
