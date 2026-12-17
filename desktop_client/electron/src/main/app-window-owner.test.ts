import assert from "node:assert/strict";
import test from "node:test";
import { findAppOwner, focusAppOwner } from "./app-window-owner";

function fixture(id: string, destroyed = false) {
  const events: string[] = [];
  return {
    id, events,
    window: {
      isDestroyed: () => destroyed, isMinimized: () => true,
      restore() { events.push("restore"); },
      show() { events.push("show"); },
      focus() { events.push("focus"); },
    },
    view: {webContents: id},
    registries: {secondary: {ownsContents: (sender: string) => sender === id + ":second"}},
  };
}

test("either launch path restores only the matching live owner", () => {
  const main = fixture("editor"), child = fixture("terminal");
  assert.ok(focusAppOwner("terminal", main, [child]));
  assert.deepEqual(child.events, ["restore", "show", "focus"]);
  assert.deepEqual(main.events, []);
  assert.ok(focusAppOwner("editor", main, [child]));
  assert.deepEqual(main.events, ["restore", "show", "focus"]);
  assert.equal(focusAppOwner("other", main, [child]), false);
  assert.equal(focusAppOwner("old", null, [fixture("old", true)]), false);
});

test("child primary and secondary IPC route together and stale senders have no owner", () => {
  const editor = fixture("editor");
  const owners = [fixture("terminal"), editor, fixture("old", true)];
  assert.equal(findAppOwner(owners, "editor"), editor);
  assert.equal(findAppOwner(owners, "editor:second"), editor);
  assert.equal(findAppOwner(owners, "old:second"), undefined);
  assert.equal(findAppOwner(owners, "unregistered"), undefined);
});
