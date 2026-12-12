import assert from "node:assert/strict";
import test from "node:test";

import { createAiTools, installAiTools } from "../src/ai-tools.js";
import { BOARD_PATTERN } from "../src/model/board.js";
import { createLifecycle } from "../src/lifecycle.js";
import { createPublicApi, installPublicApi } from "../src/public-api.js";
import { disposeAllSessions, getSession, peekSession, sessionCount } from "../src/session.js";

const blk = (uid, string, kids = []) => ({ uid, string, kids });
const tree = () => blk("BOARD", "{{[[kanban]]}}", [
  blk("TODO1", "To do", [blk("A1", "{{[[TODO]]}} one"), blk("A2", "two"), blk("A3", "three")]),
  blk("DOING", "Doing", [blk("B1", "B1")]),
  blk("DONE1", "Done", []),
]);

const find = (b, uid) => (b.uid === uid ? b : b.kids.reduce((hit, k) => hit ?? find(k, uid), null));
const parentOf = (b, uid) => b.kids.reduce((hit, k) => hit ?? (k.uid === uid ? b : parentOf(k, uid)), null);
const ancestors = (root, uid) => { const out = []; for (let p = parentOf(root, uid); p; p = parentOf(root, p.uid)) out.push(p); return out; };
const toPull = (b, order = 0) => ({
  ":block/uid": b.uid, ":block/string": b.string, ":block/order": order, ":block/open": true,
  ":block/children": b.kids.map((k, i) => toPull(k, i)),
});

function setup() {
  const root = tree();
  const watches = [];
  const api = {
    graph: { name: "g" },
    util: { generateUID: (() => { let n = 0; return () => `N${(n += 1)}`; })() },
    data: {
      q: () => [["BOARD", "{{[[kanban]]}}", "PAGE1", "Projects"], ["NOTE", "talk about kanban", "PAGE2", "Notes"]],
      pull: (pattern, [, uid]) => {
        const node = find(root, uid);
        if (!node) return null;
        if (pattern === BOARD_PATTERN) return toPull(node);
        if (pattern === "[:block/string]") return { ":block/string": node.string };
        if (pattern.includes(":block/parents")) {
          return { ":block/uid": uid, ":block/string": node.string, ":block/parents": ancestors(root, uid).map((p) => ({ ":block/uid": p.uid, ":block/string": p.string })) };
        }
        return toPull(node);
      },
      addPullWatch: (pattern, entity, cb) => watches.push(cb),
      removePullWatch: (pattern, entity, cb) => watches.splice(watches.indexOf(cb), 1),
      block: {
        move: async ({ location, block }) => {
          const from = parentOf(root, block.uid);
          const node = find(root, block.uid);
          const to = find(root, location["parent-uid"]);
          const old = from.kids.indexOf(node);
          const at = location.order === "last" ? to.kids.length : location.order;
          to.kids.splice(at, 0, node);
          from.kids.splice(from === to && at <= old ? old + 1 : old, 1);
        },
        create: async ({ location, block }) => {
          find(root, location["parent-uid"]).kids.splice(location.order, 0, blk(block.uid, block.string));
        },
      },
    },
  };
  const meta = { get: () => ({ wip: { DOING: 2 }, bind: { DONE1: "done" } }) };
  const afterMoves = [];
  const events = { on: () => () => {} };
  const kanban = createPublicApi({
    api,
    version: "9.9.9",
    openSession: (uid) => getSession(uid, { api, afterMove: async (...args) => { afterMoves.push(args); } }),
    peekSession,
    meta,
    events,
  });
  return { api, root, kanban, afterMoves, watches };
}

const grantAll = { locks: { request: (name, opts, cb) => cb({ name }) } };
function withNav(fn) {
  return async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { value: grantAll, configurable: true, writable: true });
    disposeAllSessions();
    try { await fn(); } finally {
      disposeAllSessions();
      if (original) Object.defineProperty(globalThis, "navigator", original); else delete globalThis.navigator;
    }
  };
}
const layout = (root) => root.kids.map((c) => [c.uid, c.kids.map((k) => k.uid)]);

test("shape: exactly the spec surface", () => {
  const { kanban } = setup();
  assert.deepEqual(Object.keys(kanban).sort(), ["addCard", "addColumn", "apiVersion", "boardOf", "capabilities", "isAvailable", "listBoards", "moveCard", "on", "open", "read", "version"]);
  assert.equal(kanban.apiVersion, 1);
  assert.equal(kanban.version, "9.9.9");
  assert.deepEqual(kanban.capabilities, ["boards", "move", "add", "wip"]);
  assert.equal(kanban.isAvailable(), true);
  assert.ok(Object.isFrozen(kanban));
});

test("listBoards filters with isBoardString and counts", () => {
  const { kanban } = setup();
  assert.deepEqual(kanban.listBoards(), [{ uid: "BOARD", pageUid: "PAGE1", pageTitle: "Projects", columns: 3, cards: 4 }]);
  assert.deepEqual(kanban.listBoards({ pageUid: "PAGE2" }), []);
  assert.equal(sessionCount(), 0);
});

test("boardOf walks up to the nearest board, or is the board", () => {
  const { kanban } = setup();
  assert.equal(kanban.boardOf("A1"), "BOARD");
  assert.equal(kanban.boardOf("((A1))"), "BOARD");
  assert.equal(kanban.boardOf("DOING"), "BOARD");
  assert.equal(kanban.boardOf("BOARD"), "BOARD");
  assert.equal(kanban.boardOf("nope"), null);
});

test("read returns the spec shape with wip and binding, and leaks no session", withNav(async () => {
  const { kanban } = setup();
  const board = kanban.read("BOARD");
  assert.equal(board.uid, "BOARD");
  assert.deepEqual(board.columns.map((c) => [c.uid, c.title, c.wip, c.binding]), [["TODO1", "To do", null, null], ["DOING", "Doing", 2, null], ["DONE1", "Done", null, "done"]]);
  assert.deepEqual(board.columns[0].cards[0], { uid: "A1", string: "{{[[TODO]]}} one", marker: "TODO", status: null, due: null, children: { done: 0, total: 0 } });
  assert.equal(kanban.read("A1"), null);
  assert.equal(sessionCount(), 0);
}));

test("moveCard by column title and by uid, positions, then the session is gone", withNav(async () => {
  const { kanban, root, afterMoves } = setup();
  assert.deepEqual(await kanban.moveCard({ uid: "A1", toColumn: "Doing" }), { ok: true });
  assert.deepEqual(layout(root), [["TODO1", ["A2", "A3"]], ["DOING", ["B1", "A1"]], ["DONE1", []]]);
  assert.deepEqual(afterMoves, [["A1", "DOING"]]);
  assert.deepEqual(await kanban.moveCard({ uid: "A2", toColumn: "DOING", position: "top" }), { ok: true });
  assert.deepEqual(layout(root)[1], ["DOING", ["A2", "B1", "A1"]]);
  assert.deepEqual(await kanban.moveCard({ uid: "A3", toColumn: "DOING", position: 1 }), { ok: true });
  assert.deepEqual(layout(root)[1], ["DOING", ["A2", "A3", "B1", "A1"]]);
  assert.deepEqual(await kanban.moveCard({ uid: "((A1))", toColumn: "To do", position: "bottom" }), { ok: true });
  assert.deepEqual(layout(root)[0], ["TODO1", ["A1"]]);
  assert.deepEqual(await kanban.moveCard({ uid: "A1", toColumn: "Nope" }), { ok: false, reason: "no-column" });
  assert.deepEqual(await kanban.moveCard({ uid: "ZZ", toColumn: "Doing" }), { ok: false, reason: "no-card" });
  assert.equal(sessionCount(), 0);
}));

test("addCard and addColumn", withNav(async () => {
  const { kanban, root } = setup();
  const card = await kanban.addCard({ boardUid: "BOARD", column: "Done", string: "fresh" });
  assert.equal(card.ok, true);
  assert.equal(typeof card.uid, "string");
  assert.deepEqual(layout(root)[2], ["DONE1", [card.uid]]);
  assert.equal(find(root, card.uid).string, "fresh");
  await kanban.addCard({ boardUid: "BOARD", column: "DONE1", string: "top one", position: "top" });
  assert.equal(root.kids[2].kids[0].string, "top one");
  const column = await kanban.addColumn({ boardUid: "BOARD", title: "Review", position: 1 });
  assert.equal(column.ok, true);
  assert.deepEqual(root.kids.map((c) => c.string), ["To do", "Review", "Doing", "Done"]);
  assert.deepEqual(await kanban.addCard({ boardUid: "BOARD", column: "Nope", string: "x" }), { ok: false, reason: "no-column" });
  assert.deepEqual(await kanban.addCard({ boardUid: "A1", column: "Done", string: "x" }), { ok: false, reason: "no-board" });
  assert.equal(sessionCount(), 0);
}));

test("a session that already had a view survives a write", withNav(async () => {
  const { kanban, api } = setup();
  const session = getSession("BOARD", { api });
  session.addView({ update() {} });
  await kanban.moveCard({ uid: "A1", toColumn: "Doing" });
  assert.equal(sessionCount(), 1);
}));

test("open uses the main window or the sidebar", async () => {
  const { kanban, api } = setup();
  const calls = [];
  api.ui = { mainWindow: { openBlock: async (a) => calls.push(["main", a]) }, rightSidebar: { addWindow: async (a) => calls.push(["side", a]) } };
  await kanban.open("((BOARD))");
  await kanban.open("BOARD", { sidebar: true });
  assert.deepEqual(calls, [["main", { block: { uid: "BOARD" } }], ["side", { window: { type: "block", "block-uid": "BOARD" } }]]);
});

test("on() forwards host events and rejects unknown names", () => {
  const handlers = new Map();
  const kanban = createPublicApi({ api: { data: {} }, openSession() {}, peekSession() {}, meta: {}, events: { on: (e, fn) => { handlers.set(e, fn); return () => {}; } } });
  const seen = [];
  const off = kanban.on("mount", (p) => seen.push(p));
  handlers.get("mount")({ boardUid: "B" });
  off();
  handlers.get("mount")({ boardUid: "C" });
  assert.deepEqual(seen, [{ boardUid: "B" }]);
  assert.equal(typeof kanban.on("bogus", () => {}), "function");
});

test("install sets window.PlexusKanban, fires ready; dispose removes only our own and fires unload", async () => {
  const events = [];
  const win = { dispatchEvent: (e) => events.push(e.type) };
  const lifecycle = createLifecycle();
  const { api } = setup();
  const kanban = installPublicApi(lifecycle, { api, openSession() {}, peekSession() {}, meta: {}, events: { on: () => () => {} } }, { win });
  assert.equal(win.PlexusKanban, kanban);
  assert.deepEqual(events, ["plexus-kanban:ready"]);
  await lifecycle.dispose();
  assert.equal(win.PlexusKanban, undefined);
  assert.deepEqual(events, ["plexus-kanban:ready", "plexus-kanban:unload"]);

  const other = {};
  const win2 = { dispatchEvent: (e) => events.push(e.type) };
  const lifecycle2 = createLifecycle();
  installPublicApi(lifecycle2, { api, openSession() {}, peekSession() {}, meta: {}, events: { on: () => () => {} } }, { win: win2 });
  win2.PlexusKanban = other;
  const before = events.length;
  await lifecycle2.dispose();
  assert.equal(win2.PlexusKanban, other);
  assert.equal(events.length, before);
});

test("AI tools: four tools with the spec scopes, bare or (( )) uids", withNav(async () => {
  const { kanban, root } = setup();
  const tools = createAiTools(kanban);
  assert.deepEqual(tools.map((t) => [t.name, t.scope]), [["kanban_list_boards", "read"], ["kanban_read_board", "read"], ["kanban_move_card", "edit"], ["kanban_add_card", "edit"]]);
  for (const tool of tools) {
    assert.ok(tool.description.length > 20);
    assert.equal(typeof tool.handler, "function");
    assert.equal(tool.inputSchema.additionalProperties, false);
  }
  const [list, read, move, add] = tools.map((t) => t.handler);
  assert.equal(list({}).count, 1);
  assert.equal(list({ page: "proj" }).count, 1);
  assert.equal(list({ page: "zzz" }).count, 0);
  assert.equal(read({ board: "((BOARD))" }).columns.length, 3);
  assert.throws(() => read({ board: "A1" }), /Not a Kanban board/);
  assert.deepEqual(await move({ card: "((A1))", column: "Done" }), { moved: true });
  assert.equal(layout(root)[2][1][0], "A1");
  await assert.rejects(move({ card: "A2", column: "Nope" }), /no-column/);
  const added = await add({ board: "BOARD", column: "Doing", text: "via ai" });
  assert.equal(find(root, added.uid).string, "via ai");
}));

test("installAiTools registers through ai.addTool, mirrors on RoamExtensionTools, and removes both", async () => {
  const { kanban } = setup();
  const added = [];
  const removed = [];
  const extensionAPI = { ai: { addTool: (t) => added.push(t.name), removeTool: ({ name }) => removed.push(name) } };
  const win = {};
  const lifecycle = createLifecycle();
  installAiTools(lifecycle, extensionAPI, kanban, { win });
  assert.equal(added.length, 4);
  const entry = win.RoamExtensionTools["plexus-kanban"];
  assert.deepEqual(entry.tools.map((t) => t.name), added);
  assert.ok(entry.tools.every((t) => typeof t.execute === "function"));
  await lifecycle.dispose();
  assert.deepEqual(removed.sort(), [...added].sort());
  assert.equal(win.RoamExtensionTools["plexus-kanban"], undefined);

  const bare = {};
  installAiTools(createLifecycle(), {}, kanban, { win: bare });
  assert.equal(bare.RoamExtensionTools["plexus-kanban"].tools.length, 4);
});
