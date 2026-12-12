import assert from "node:assert/strict";
import test from "node:test";

import { disposeAllSessions, getSession, sessionCount } from "../src/session.js";

function setup() {
  const watches = [];
  const api = {
    data: {
      addPullWatch: (pattern, entity, cb) => watches.push({ pattern, entity, cb }),
      removePullWatch: (pattern, entity, cb) => {
        const i = watches.findIndex((w) => w.cb === cb);
        assert.ok(i >= 0);
        assert.equal(watches[i].pattern, pattern);
        assert.equal(watches[i].entity, entity);
        watches.splice(i, 1);
      },
    },
  };
  let fp = "a";
  const source = {
    pattern: "[:block/uid]",
    read: (uid) => ({ uid, columns: [], fingerprint: fp }),
  };
  const view = () => ({ updates: [], update(m) { this.updates.push(m); } });
  return { api, source, watches, view, setFp: (v) => { fp = v; } };
}

test("one watch per uid regardless of view count", () => {
  disposeAllSessions();
  const { api, source, watches } = setup();
  const a = getSession("u1", { api, source });
  const b = getSession("u1", { api, source });
  assert.equal(a, b);
  assert.equal(watches.length, 1);
  assert.equal(sessionCount(), 1);
  disposeAllSessions();
  assert.equal(watches.length, 0);
  assert.equal(sessionCount(), 0);
});

test("unchanged fingerprint skips update, change updates every view", () => {
  disposeAllSessions();
  const { api, source, watches, view, setFp } = setup();
  const session = getSession("u1", { api, source });
  const v1 = view();
  const v2 = view();
  session.addView(v1);
  session.addView(v2);
  watches[0].cb();
  assert.equal(v1.updates.length, 0);
  setFp("b");
  watches[0].cb();
  assert.equal(v1.updates.length, 1);
  assert.equal(v2.updates.length, 1);
  assert.equal(session.model.fingerprint, "b");
  disposeAllSessions();
});

test("last view leaving removes the watch and the session", () => {
  disposeAllSessions();
  const { api, source, watches, view } = setup();
  const session = getSession("u1", { api, source });
  const cb = watches[0].cb;
  const v1 = view();
  const v2 = view();
  session.addView(v1);
  session.addView(v2);
  session.removeView(v1);
  assert.equal(watches.length, 1);
  session.removeView(v2);
  assert.equal(watches.length, 0);
  assert.equal(sessionCount(), 0);
  assert.equal(typeof cb, "function");
});

// ---- write path ----

import { boardFromPull } from "../src/model/board.js";
import nativeChildren from "../src/source/native-children.js";

const blk = (uid, string, kids = []) => ({ uid, string, kids });
function freshTree() {
  return blk("BOARD", "{{[[kanban]]}}", [
    blk("TODO1", "To do", [blk("A1", "A1"), blk("A2", "A2"), blk("A3", "A3")]),
    blk("DOING", "Doing", [blk("B1", "B1"), blk("B2", "B2")]),
    blk("DONE1", "Done", [blk("C1", "C1")]),
  ]);
}
const toPull = (b, order = 0) => ({
  ":block/uid": b.uid, ":block/string": b.string, ":block/order": order, ":block/open": true,
  ":block/children": b.kids.map((k, i) => toPull(k, i)),
});
function find(b, uid) {
  if (b.uid === uid) return b;
  for (const k of b.kids) { const hit = find(k, uid); if (hit) return hit; }
  return null;
}
function parentOf(b, uid) {
  for (const k of b.kids) { if (k.uid === uid) return b; const hit = parentOf(k, uid); if (hit) return hit; }
  return null;
}

function writeSetup({ echo = true } = {}) {
  const tree = freshTree();
  const watches = [];
  const fire = () => watches.forEach((w) => w.cb());
  const calls = { move: 0, create: 0 };
  const api = {
    graph: { name: "g" },
    util: { generateUID: () => "NEW1" },
    data: {
      pull: () => toPull(tree),
      addPullWatch: (pattern, entity, cb) => watches.push({ cb }),
      removePullWatch: (pattern, entity, cb) => { watches.splice(watches.findIndex((w) => w.cb === cb), 1); },
      block: {
        move: async ({ location, block }) => {
          calls.move += 1;
          if (api.failMove) throw new Error("boom");
          const from = parentOf(tree, block.uid);
          const node = find(tree, block.uid);
          const to = find(tree, location["parent-uid"]);
          const old = from.kids.indexOf(node);
          const at = location.order === "last" ? to.kids.length : location.order;
          to.kids.splice(at, 0, node);
          from.kids.splice(from === to && at <= old ? old + 1 : old, 1);
          if (echo) setTimeout(fire, 0);
        },
        create: async ({ location, block }) => {
          calls.create += 1;
          find(tree, location["parent-uid"]).kids.splice(location.order, 0, blk(block.uid, block.string));
          if (echo) setTimeout(fire, 0);
        },
      },
    },
  };
  return { api, tree, fire, calls };
}
const tick = () => new Promise((r) => setTimeout(r, 5));
const uids = (b) => b.kids.map((k) => [k.uid, k.kids.map((c) => c.uid)]);

function withNav(nav, fn) {
  return async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true, writable: true });
    try { await fn(); } finally {
      if (original) Object.defineProperty(globalThis, "navigator", original); else delete globalThis.navigator;
    }
  };
}
const grantAll = { locks: { request: (name, opts, cb) => cb({ name }) } };

test("move: one write, one optimistic repaint, echo absorbed", withNav(grantAll, async () => {
  disposeAllSessions();
  const { api, tree, calls } = writeSetup();
  const session = getSession("BOARD", { api, source: nativeChildren });
  const view = { updates: [], update(m) { this.updates.push(m); } };
  session.addView(view);
  const result = await session.move("A1", "DOING", 1);
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.move, 1);
  assert.equal(view.updates.length, 1);
  await tick();
  assert.equal(view.updates.length, 1);
  assert.equal(session.stats.writes, 1);
  assert.equal(session.stats.absorbed, 1);
  assert.equal(session.stats.reconciled, 0);
  assert.deepEqual(uids(tree)[1], ["DOING", ["B1", "A1", "B2"]]);
  assert.equal(session.model.fingerprint, boardFromPull(toPull(tree)).fingerprint);
  disposeAllSessions();
}));

test("add card returns the new uid", withNav(grantAll, async () => {
  disposeAllSessions();
  const { api, tree } = writeSetup();
  const session = getSession("BOARD", { api, source: nativeChildren });
  const result = await session.addCard("DONE1", 0, "hi");
  assert.deepEqual(result, { ok: true, uid: "NEW1" });
  assert.deepEqual(uids(tree)[2], ["DONE1", ["NEW1", "C1"]]);
  await tick();
  assert.equal(session.stats.absorbed, 1);
  disposeAllSessions();
}));

test("noop makes no write", withNav(grantAll, async () => {
  disposeAllSessions();
  const { api, calls } = writeSetup();
  const session = getSession("BOARD", { api, source: nativeChildren });
  assert.deepEqual(await session.move("A1", "TODO1", 0), { ok: false, reason: "noop" });
  assert.equal(calls.move, 0);
  disposeAllSessions();
}));

test("conflict: fresh read differs, no write, model reloads", withNav(grantAll, async () => {
  disposeAllSessions();
  const { api, tree, calls } = writeSetup();
  const session = getSession("BOARD", { api, source: nativeChildren });
  const toasts = [];
  session.on("toast", (t) => toasts.push(t.message));
  session.testHooks.beforeWrite = async () => { find(tree, "B1").string = "renamed"; };
  const result = await session.move("A1", "DOING", 0);
  assert.deepEqual(result, { ok: false, reason: "conflict" });
  assert.equal(calls.move, 0);
  assert.equal(session.stats.conflicts, 1);
  assert.equal(session.model.fingerprint, boardFromPull(toPull(tree)).fingerprint);
  assert.deepEqual(toasts, ["Board changed elsewhere; reloaded. Try again."]);
  disposeAllSessions();
}));

test("failure rolls back, refreshes and toasts", withNav(grantAll, async () => {
  disposeAllSessions();
  const { api, tree } = writeSetup();
  api.failMove = true;
  const session = getSession("BOARD", { api, source: nativeChildren });
  const toasts = [];
  session.on("toast", (t) => toasts.push(t.message));
  const result = await session.move("A1", "DOING", 0);
  assert.deepEqual(result, { ok: false, reason: "failed" });
  assert.equal(session.stats.rollbacks, 1);
  assert.deepEqual(toasts, ["Couldn't save to Roam; reloaded the board."]);
  assert.equal(session.model.fingerprint, boardFromPull(toPull(tree)).fingerprint);
  disposeAllSessions();
}));

test("lock not granted: locked, no write", withNav({ locks: { request: (n, o, cb) => cb(null) } }, async () => {
  disposeAllSessions();
  const { api, tree, calls } = writeSetup();
  const session = getSession("BOARD", { api, source: nativeChildren });
  const result = await session.move("A1", "DOING", 0);
  assert.deepEqual(result, { ok: false, reason: "locked" });
  assert.equal(calls.move, 0);
  assert.equal(session.stats.locked, 1);
  assert.equal(session.model.fingerprint, boardFromPull(toPull(tree)).fingerprint);
  disposeAllSessions();
}));

test("no navigator.locks still writes", withNav({}, async () => {
  disposeAllSessions();
  const { api, calls } = writeSetup();
  const session = getSession("BOARD", { api, source: nativeChildren });
  assert.equal((await session.move("A1", "DOING", 0)).ok, true);
  assert.equal(calls.move, 1);
  disposeAllSessions();
}));

test("ops are serialized; the second plans from the first's result", withNav(grantAll, async () => {
  disposeAllSessions();
  const { api, tree } = writeSetup();
  const session = getSession("BOARD", { api, source: nativeChildren });
  const [r1, r2] = await Promise.all([session.move("A1", "DOING", 0), session.move("A2", "DOING", 1)]);
  assert.equal(r1.ok && r2.ok, true);
  assert.deepEqual(uids(tree)[1], ["DOING", ["A1", "A2", "B1", "B2"]]);
  await tick();
  assert.equal(session.model.fingerprint, boardFromPull(toPull(tree)).fingerprint);
  disposeAllSessions();
}));

test("external edit reconciles only while an expectation is pending", withNav(grantAll, async () => {
  disposeAllSessions();
  const { api, tree, fire } = writeSetup({ echo: false });
  const session = getSession("BOARD", { api, source: nativeChildren });
  const view = { updates: [], update(m) { this.updates.push(m); } };
  session.addView(view);
  await session.move("A1", "DOING", 0);
  assert.equal(view.updates.length, 1);
  find(tree, "C1").string = "edited elsewhere";
  fire();
  assert.equal(session.stats.reconciled, 1);
  assert.equal(view.updates.length, 2);
  find(tree, "C1").string = "edited again";
  fire();
  assert.equal(session.stats.reconciled, 1);
  assert.equal(view.updates.length, 3);
  disposeAllSessions();
}));

// ---- M3: addColumns and afterMove ----

test("addColumns: one markdown write, provisional uids reconcile with the refresh", withNav(grantAll, async () => {
  disposeAllSessions();
  const { api, tree } = writeSetup();
  const seq = ["p1", "p2"];
  api.util.generateUID = () => seq.shift();
  let markdownCalls = 0;
  api.data.block.fromMarkdown = async ({ location, "markdown-string": md }) => {
    markdownCalls += 1;
    assert.deepEqual(location, { "parent-uid": "BOARD", order: "last" });
    md.split("\n").forEach((line, i) => tree.kids.push(blk(`real${i}`, line.slice(2))));
    setTimeout(() => api.fire?.(), 0);
  };
  const session = getSession("BOARD", { api, source: nativeChildren });
  api.data.addPullWatch = (pattern, entity, cb) => { api.fire = cb; };
  session.dispose();
  disposeAllSessions();
  const again = getSession("BOARD", { api, source: nativeChildren });
  const result = await again.addColumns(["X", "Y"]);
  assert.deepEqual(result, { ok: true, uids: ["p1", "p2"] });
  assert.equal(markdownCalls, 1);
  assert.deepEqual(again.model.columns.slice(-2).map((c) => c.uid), ["p1", "p2"]);
  await tick();
  assert.deepEqual(again.model.columns.slice(-2).map((c) => c.uid), ["real0", "real1"]);
  assert.equal(again.stats.reconciled, 1);
  assert.equal(again.stats.conflicts, 0);
  assert.deepEqual(await again.addColumns([]), { ok: false, reason: "noop" });
  disposeAllSessions();
}));

test("afterMove fires only when the column changes, and its errors never escape", withNav(grantAll, async () => {
  disposeAllSessions();
  const { api } = writeSetup();
  const session = getSession("BOARD", { api, source: nativeChildren });
  const seen = [];
  session.afterMove = async (card, to) => { seen.push([card, to]); if (to === "DONE1") throw new Error("nope"); };
  const toasts = [];
  session.on("toast", (t) => toasts.push(t.message));
  await session.move("A1", "TODO1", 2);
  assert.deepEqual(seen, []);
  assert.deepEqual(await session.move("B1", "DOING", 0), { ok: false, reason: "noop" });
  assert.deepEqual(seen, []);
  assert.deepEqual(await session.move("A2", "DOING", 0), { ok: true });
  assert.deepEqual(seen, [["A2", "DOING"]]);
  assert.deepEqual(await session.move("B2", "DONE1", 0), { ok: true });
  assert.deepEqual(toasts, ["binding off: nope"]);
  await tick();
  disposeAllSessions();
}));
