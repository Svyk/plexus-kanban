import assert from "node:assert/strict";
import test from "node:test";

import { GUARD_CSS, boardUidOf, shouldCollapse, surfaceOf, viewOptions } from "../src/discovery.js";

function chain(...datasets) {
  let parent = null;
  for (const dataset of [...datasets].reverse()) parent = { dataset, parentElement: parent };
  return { dataset: {}, parentElement: parent };
}

test("boardUidOf picks the nearest ancestor with a uid", () => {
  assert.equal(boardUidOf(chain({ uid: "REF" }, { blockUid: "CONT" })), "REF");
  assert.equal(boardUidOf(chain({}, { blockUid: "CONT" }, { uid: "FAR" })), "CONT");
  assert.equal(boardUidOf(chain({ blockUid: "-yXJ0-zGp" })), "-yXJ0-zGp");
  assert.equal(boardUidOf(chain({ uid: "vX-vz0p-p" })), "vX-vz0p-p");
  assert.equal(boardUidOf(chain({}, {})), null);
});

test("surfaceOf", () => {
  const el = (hit) => ({ closest: (sel) => (hit && sel.includes(hit) ? {} : null) });
  assert.equal(surfaceOf(el(".bp3-popover")), "preview");
  assert.equal(surfaceOf(el("#right-sidebar")), "sidebar");
  assert.equal(surfaceOf(el(".rm-embed-container")), "embed");
  assert.equal(surfaceOf(el(".rm-block-ref")), "ref");
  assert.equal(surfaceOf(el(null)), "main");
});

test("shouldCollapse", () => {
  assert.equal(shouldCollapse({ open: true, surface: "main", flag: null }), true);
  assert.equal(shouldCollapse({ open: true, surface: "sidebar", flag: undefined }), true);
  assert.equal(shouldCollapse({ open: true, surface: "preview", flag: null }), false);
  assert.equal(shouldCollapse({ open: false, surface: "main", flag: null }), false);
  assert.equal(shouldCollapse({ open: true, surface: "main", flag: "1" }), false);
});

test("guard css", () => {
  assert.equal(
    GUARD_CSS,
    ".kanban-board:not(.pk-native):not(.pk-claimed){visibility:hidden}.kanban-board.pk-claimed{display:none}",
  );
});

test("viewOptions passes the session and makes previews read only", () => {
  const session = { uid: "B1" };
  const base = { nativeBoard: {}, model: {}, api: {}, session };
  const main = viewOptions({ ...base, surface: "main" });
  assert.equal(main.session, session);
  assert.equal(main.readOnly, false);
  for (const surface of ["sidebar", "embed", "ref"]) assert.equal(viewOptions({ ...base, surface }).readOnly, false);
  const preview = viewOptions({ ...base, surface: "preview" });
  assert.equal(preview.session, session);
  assert.equal(preview.readOnly, true);
});

// ---- M3: native opt-out, bindings, statuses ----

import { BOARD_PATTERN } from "../src/model/board.js";
import { createLifecycle } from "../src/lifecycle.js";
import { bindingToast, installDiscovery } from "../src/discovery.js";
import { disposeAllSessions } from "../src/session.js";

function fakeEl(uid) {
  const classes = new Set();
  return {
    dataset: {},
    parentElement: { dataset: { uid }, parentElement: null },
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
    },
    classes,
    matches: (sel) => sel === ".kanban-board",
    closest: () => null,
    isConnected: true,
  };
}

function discoverySetup({ native = false } = {}) {
  const el = fakeEl("BOARD");
  const doc = {
    body: {},
    head: { append() {} },
    querySelectorAll: (sel) => (sel === ".kanban-board" ? [el] : sel === ".kanban-board.pk-native" ? [el].filter((e) => e.classes.has("pk-native")) : []),
  };
  class FakeObserver { observe() {} disconnect() {} }
  const pulls = [];
  const watches = [];
  const watchAdds = [];
  const tree = {
    ":block/uid": "BOARD", ":block/string": "{{[[kanban]]}}", ":block/open": true,
    ":block/children": [{ ":block/uid": "C1", ":block/string": "To do", ":block/order": 0, ":block/children": [
      { ":block/uid": "K1", ":block/string": "{{[[TODO]]}} task", ":block/order": 0 },
    ] }, { ":block/uid": "C2", ":block/string": "Done", ":block/order": 1, ":block/children": [] }],
  };
  const api = {
    graph: { name: "g" },
    data: {
      pull: (pattern, entity) => { pulls.push([pattern, entity[1]]); return pattern === BOARD_PATTERN ? tree : { ":block/string": "{{[[kanban]]}}" }; },
      addPullWatch: (p, e, cb) => { watches.push(cb); watchAdds.push(e); },
      removePullWatch: (p, e, cb) => watches.splice(watches.indexOf(cb), 1),
      block: {
        move: async ({ location, block }) => {
          const cols = tree[":block/children"];
          let node = null;
          for (const col of cols) {
            const hit = (col[":block/children"] ?? []).find((k) => k[":block/uid"] === block.uid);
            if (hit) { node = hit; col[":block/children"] = col[":block/children"].filter((k) => k !== hit); }
          }
          const target = cols.find((col) => col[":block/uid"] === location["parent-uid"]);
          target[":block/children"] = [...(target[":block/children"] ?? [])];
          target[":block/children"].splice(location.order, 0, node);
        },
      },
    },
  };
  const metaState = { native, bind: {} };
  const listeners = new Set();
  const meta = {
    get: () => ({ native: metaState.native, bind: metaState.bind }),
    on: (e, fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    dispose: () => { meta.disposed = true; },
    fire: () => listeners.forEach((fn) => fn({})),
  };
  const applied = [];
  const bindings = { apply: async (binding, card) => { applied.push([binding, card.uid]); return bindings.result ?? { ok: true }; } };
  return { el, doc, Observer: FakeObserver, api, meta, metaState, bindings, applied, pulls, watches, watchAdds, win: {} };
}

test("a board flagged native in metadata is tagged pk-native with no view and no session", () => {
  disposeAllSessions();
  const s = discoverySetup({ native: true });
  const lifecycle = createLifecycle();
  installDiscovery(lifecycle, { ...s, win: s.win });
  assert.ok(s.el.classes.has("pk-native"));
  assert.ok(!s.el.classes.has("pk-claimed"));
  assert.equal(s.watches.length, 0);
  assert.ok(!s.pulls.some(([pattern]) => pattern === BOARD_PATTERN));
  disposeAllSessions();
});

test("clearing the native flag re-claims a board that was native for that reason", () => {
  disposeAllSessions();
  const s = discoverySetup({ native: true });
  installDiscovery(createLifecycle(), s);
  assert.ok(s.el.classes.has("pk-native"));
  s.metaState.native = false;
  s.meta.fire();
  assert.ok(s.pulls.some(([pattern]) => pattern === BOARD_PATTERN), "claimBoard ran again");
  assert.equal(s.watchAdds.length, 1, "a session was opened for the board");
  disposeAllSessions();
});

test("a board that failed to mount is not re-claimed by a metadata change", () => {
  disposeAllSessions();
  const s = discoverySetup({ native: false });
  installDiscovery(createLifecycle(), s);
  assert.ok(s.el.classes.has("pk-native"), "fake element cannot mount a view, so it stays native");
  const pullsBefore = s.pulls.length;
  s.meta.fire();
  assert.equal(s.pulls.length, pullsBefore);
  disposeAllSessions();
});

test("releaseAll disposes metadata", async () => {
  disposeAllSessions();
  const s = discoverySetup({ native: true });
  const lifecycle = createLifecycle();
  installDiscovery(lifecycle, s);
  await lifecycle.dispose();
  assert.equal(s.meta.disposed, true);
  assert.ok(!s.el.classes.has("pk-native"));
});

test("a move into a bound column calls bindings with the moved card; a failed binding toasts", async () => {
  disposeAllSessions();
  const s = discoverySetup({ native: true });
  s.metaState.bind = { C2: "done" };
  const lifecycle = createLifecycle();
  const discovery = installDiscovery(lifecycle, s);
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { locks: { request: (n, o, cb) => cb({}) } }, configurable: true, writable: true });
  try {
    const session = discovery.session("BOARD");
    const toasts = [];
    session.on("toast", (t) => toasts.push(t.message));
    assert.deepEqual(await session.move("K1", "C2", 0), { ok: true });
    assert.deepEqual(s.applied, [["done", "K1"]]);
    assert.deepEqual(toasts, []);
    await new Promise((r) => setTimeout(r, 5));
    s.bindings.result = { ok: false, reason: "unavailable" };
    s.metaState.bind = { C1: "status:Doing" };
    await session.move("K1", "C1", 0);
    assert.deepEqual(s.applied.at(-1), ["status:Doing", "K1"]);
    assert.deepEqual(toasts, ["binding off: Task Status Tags not running"]);
    s.metaState.bind = {};
    const count = s.applied.length;
    await session.move("K1", "C2", 0);
    assert.equal(s.applied.length, count);
  } finally {
    disposeAllSessions();
    if (original) Object.defineProperty(globalThis, "navigator", original); else delete globalThis.navigator;
  }
});

test("bindingToast wording", () => {
  assert.equal(bindingToast("done", "unavailable"), "binding off: Better Tasks not running");
  assert.equal(bindingToast("status:Doing", "unavailable"), "binding off: Task Status Tags not running");
  assert.equal(bindingToast("done", "not-a-task"), "binding off: not-a-task");
});

test("sessions read statuses from Task Status Tags when it is running", () => {
  disposeAllSessions();
  const s = discoverySetup({ native: true });
  s.win = { RoamTaskStatusTags: { statusOf: (text) => (text.includes("task") ? "Doing" : null) } };
  const discovery = installDiscovery(createLifecycle(), s);
  const session = discovery.session("BOARD");
  assert.equal(session.model.columns[0].cards[0].status, "Doing");
  disposeAllSessions();
  const t = discoverySetup({ native: true });
  const plain = installDiscovery(createLifecycle(), t).session("BOARD");
  assert.equal(plain.model.columns[0].cards[0].status, null);
  disposeAllSessions();
});
