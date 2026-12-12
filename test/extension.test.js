import assert from "node:assert/strict";
import test from "node:test";

import extension from "../src/extension.js";

function installFakes() {
  const head = { children: [], append(node) { this.children.push(node); } };
  const document = {
    head,
    body: {},
    createElement: (tag) => ({
      tag,
      id: "",
      textContent: "",
      remove() {
        const i = head.children.indexOf(this);
        if (i >= 0) head.children.splice(i, 1);
      },
    }),
    querySelectorAll: () => [],
  };
  const observers = [];
  class FakeObserver {
    constructor() { this.live = false; observers.push(this); }
    observe() { this.live = true; }
    disconnect() { this.live = false; }
  }
  const saved = {
    document: globalThis.document,
    MutationObserver: globalThis.MutationObserver,
    roamAlphaAPI: globalThis.roamAlphaAPI,
  };
  globalThis.document = document;
  globalThis.MutationObserver = FakeObserver;
  globalThis.roamAlphaAPI = { graph: { name: "test" } };
  const restore = () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  };
  return { head, observers, restore };
}

const fakeExtensionApi = () => ({});

test("onload installs one guard and one observer; unload removes them and is idempotent", async () => {
  const fakes = installFakes();
  try {
    assert.equal(typeof extension.onload, "function");
    assert.equal(typeof extension.onunload, "function");
    const cleanup = await extension.onload({ extensionAPI: fakeExtensionApi(), extension: { version: "test" } });
    assert.equal(typeof cleanup, "function");
    assert.equal(fakes.head.children.filter((n) => n.id === "pk-guard").length, 1);
    assert.equal(fakes.observers.filter((o) => o.live).length, 1);
    assert.equal(typeof globalThis.__PK_DIAG.views, "function");
    assert.equal(globalThis.__PLEXUS_KANBAN_VERSION, "test");

    await cleanup();
    await extension.onunload();
    await extension.onunload();
    assert.equal(fakes.head.children.length, 0);
    assert.equal(fakes.observers.filter((o) => o.live).length, 0);
    assert.equal(globalThis.__PK_DIAG, undefined);
    assert.equal(globalThis.__PLEXUS_KANBAN_VERSION, undefined);
  } finally {
    await extension.onunload();
    fakes.restore();
  }
});

test("a second load disposes the previous runtime before registering again", async () => {
  const fakes = installFakes();
  try {
    await extension.onload({ extensionAPI: fakeExtensionApi(), extension: { version: "one" } });
    const firstObserver = fakes.observers[0];
    const cleanup = await extension.onload({ extensionAPI: fakeExtensionApi(), extension: { version: "two" } });
    assert.equal(firstObserver.live, false);
    assert.equal(fakes.observers.filter((o) => o.live).length, 1);
    assert.equal(fakes.head.children.length, 1);
    assert.equal(globalThis.__PLEXUS_KANBAN_VERSION, "two");
    await cleanup();
    assert.equal(fakes.head.children.length, 0);
  } finally {
    await extension.onunload();
    fakes.restore();
  }
});
