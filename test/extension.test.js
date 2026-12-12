import assert from "node:assert/strict";
import test from "node:test";

import extension, { boardOfFocusTarget, toggleNative } from "../src/extension.js";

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
  globalThis.roamAlphaAPI = {
    graph: { name: "test" },
    data: { q: () => [], pull: () => null, addPullWatch() {}, removePullWatch() {} },
  };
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

test("onload registers one palette command, four AI tools and window.PlexusKanban; unload removes them", async () => {
  const fakes = installFakes();
  const commands = [];
  const removedCommands = [];
  const tools = [];
  const removedTools = [];
  const extensionAPI = {
    ui: { commandPalette: { addCommand: (c) => commands.push(c.label), removeCommand: ({ label }) => removedCommands.push(label) } },
    ai: { addTool: (t) => tools.push(t.name), removeTool: ({ name }) => removedTools.push(name) },
  };
  try {
    const cleanup = await extension.onload({ extensionAPI, extension: { version: "test" } });
    assert.deepEqual(commands, ["Plexus Kanban: Native view for this board"]);
    assert.deepEqual(tools, ["kanban_list_boards", "kanban_read_board", "kanban_move_card", "kanban_add_card"]);
    assert.equal(globalThis.PlexusKanban.apiVersion, 1);
    assert.equal(globalThis.PlexusKanban.version, "test");
    assert.equal(globalThis.RoamExtensionTools["plexus-kanban"].tools.length, 4);

    await cleanup();
    assert.deepEqual(removedCommands, commands);
    assert.deepEqual(removedTools, tools);
    assert.equal(globalThis.PlexusKanban, undefined);
    assert.equal(globalThis.RoamExtensionTools["plexus-kanban"], undefined);
  } finally {
    await extension.onunload();
    fakes.restore();
    delete globalThis.RoamExtensionTools;
  }
});

test("a reload leaves exactly one command and one API", async () => {
  const fakes = installFakes();
  const live = new Set();
  const extensionAPI = { ui: { commandPalette: { addCommand: (c) => live.add(c.label), removeCommand: ({ label }) => live.delete(label) } } };
  try {
    await extension.onload({ extensionAPI, extension: { version: "one" } });
    const first = globalThis.PlexusKanban;
    await extension.onload({ extensionAPI, extension: { version: "two" } });
    assert.equal(live.size, 1);
    assert.notEqual(globalThis.PlexusKanban, first);
    assert.equal(globalThis.PlexusKanban.version, "two");
  } finally {
    await extension.onunload();
    fakes.restore();
    delete globalThis.RoamExtensionTools;
  }
});

test("toggleNative flips the flag for the focused block's board, falls back to the focused view, else does nothing", async () => {
  const sets = [];
  const meta = { get: () => ({ native: false }), set: async (uid, patch) => { sets.push([uid, patch]); return { ok: true }; } };
  const kanban = { boardOf: (uid) => (uid === "CARD" ? "BOARD" : null) };
  const api = { ui: { getFocusedBlock: () => ({ "block-uid": "CARD" }) } };
  await toggleNative({ api, doc: {}, kanban, meta });
  const viaView = { activeElement: { closest: (sel) => (sel === ".pk-root" ? { dataset: { boardUid: "VIEW" } } : null) } };
  await toggleNative({ api: { ui: { getFocusedBlock: () => null } }, doc: viaView, kanban, meta });
  assert.deepEqual(sets, [["BOARD", { native: true }], ["VIEW", { native: true }]]);
  const none = await toggleNative({ api: { ui: { getFocusedBlock: () => null } }, doc: { activeElement: null }, kanban, meta });
  assert.deepEqual(none, { ok: false, reason: "no-board" });
  assert.equal(sets.length, 2);
});

test("the palette command uses the last focused board when the palette holds focus", async () => {
  const sets = [];
  const meta = { get: () => ({ native: false }), set: async (uid, patch) => { sets.push([uid, patch]); return { ok: true }; } };
  const noFocus = { ui: { getFocusedBlock: () => null } };
  await toggleNative({ api: noFocus, doc: { activeElement: null }, kanban: { boardOf: () => null }, meta, lastBoard: "LAST" });
  assert.deepEqual(sets, [["LAST", { native: true }]]);
  const el = (hits) => ({ closest: (sel) => hits[sel] ?? null });
  assert.deepEqual(boardOfFocusTarget(el({ ".pk-root": { dataset: { boardUid: "B" } } })), { board: "B" });
  assert.equal(boardOfFocusTarget(el({ ".bp3-portal, .bp3-overlay, .rm-command-palette": {} })), null);
  assert.deepEqual(boardOfFocusTarget(el({})), { board: null });
});
