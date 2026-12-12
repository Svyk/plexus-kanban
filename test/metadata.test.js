import assert from "node:assert/strict";
import test from "node:test";

import { METADATA_TITLE, createMetadata } from "../src/metadata.js";

const rec = (uid, schema, view) => ({
  ":block/uid": `blk-${uid}`,
  ":block/string": `plexus-kanban/board:: ${uid}`,
  ":block/children": [
    ...(schema === null ? [] : [{ ":block/uid": `sch-${uid}`, ":block/string": `schema:: ${schema}` }]),
    ...(view === null ? [] : [{ ":block/uid": `vw-${uid}`, ":block/string": `view:: ${view}` }]),
  ],
});

function fakeApi({ records = [], page = records.length > 0 } = {}) {
  let n = 0;
  const state = { page, blocks: [], watches: [], creates: 0, pageCreates: 0, updates: [], rows: records.map((r) => [r]) };
  const api = {
    util: { generateUID: () => `g${(n += 1)}` },
    data: {
      q: () => state.rows,
      pull: (pattern, entity) => (entity[0] === ":node/title" && state.page ? { ":block/uid": "PAGE" } : null),
      addPullWatch: (pattern, entity, cb) => state.watches.push({ pattern, entity, cb }),
      removePullWatch: (pattern, entity, cb) => state.watches.splice(state.watches.findIndex((w) => w.cb === cb), 1),
      page: { create: async ({ page: p }) => { assert.equal(p.title, METADATA_TITLE); state.pageCreates += 1; state.page = true; } },
      block: {
        create: async (arg) => { state.creates += 1; state.blocks.push(arg); },
        update: async (arg) => { state.updates.push(arg); },
      },
    },
  };
  return { api, state };
}

test("installing writes nothing, defaults apply", () => {
  const { api, state } = fakeApi();
  const meta = createMetadata({ api });
  assert.deepEqual(meta.get("B1"), { fullWidth: false, native: false, wip: {}, bind: {}, collapsed: [], cardChildren: "count", readonly: false });
  assert.equal(state.creates + state.pageCreates, 0);
  assert.equal(state.watches.length, 0);
  assert.deepEqual(meta.boards(), []);
});

test("boot reads stored views and watches the page", () => {
  const { api, state } = fakeApi({ records: [rec("B1", 1, '{"fullWidth":true,"wip":{"c1":3},"bind":{"c2":"done"},"collapsed":["c3"]}')] });
  const meta = createMetadata({ api });
  const view = meta.get("B1");
  assert.equal(view.fullWidth, true);
  assert.deepEqual(view.wip, { c1: 3 });
  assert.deepEqual(view.bind, { c2: "done" });
  assert.deepEqual(view.collapsed, ["c3"]);
  assert.equal(view.native, false);
  assert.equal(view.cardChildren, "count");
  assert.equal(view.readonly, false);
  assert.equal(state.watches.length, 1);
  assert.equal(state.watches[0].entity, `[:node/title "${METADATA_TITLE}"]`);
  meta.dispose();
  assert.equal(state.watches.length, 0);
});

test("unparseable view or a newer schema is read only and never rewritten", async () => {
  const { api, state } = fakeApi({ records: [rec("BAD", 1, "{nope"), rec("NEW", 2, '{"native":true}')] });
  const meta = createMetadata({ api });
  assert.equal(meta.get("BAD").readonly, true);
  assert.equal(meta.get("BAD").fullWidth, false);
  assert.equal(meta.get("NEW").readonly, true);
  assert.deepEqual(await meta.set("BAD", { native: true }), { ok: false, reason: "schema" });
  assert.deepEqual(await meta.set("NEW", { native: true }), { ok: false, reason: "schema" });
  assert.equal(state.updates.length + state.creates, 0);
});

test("first set creates the page, board block and both children; later sets update view only", async () => {
  const { api, state } = fakeApi();
  const meta = createMetadata({ api });
  const events = [];
  meta.on("change", (e) => events.push(e));
  const result = await meta.set("B1", { fullWidth: true });
  assert.deepEqual(result, { ok: true });
  assert.equal(state.pageCreates, 1);
  assert.equal(state.creates, 3);
  const [board, schema, view] = state.blocks;
  assert.deepEqual(board.location, { "parent-uid": "PAGE", order: "last" });
  assert.equal(board.block.string, "plexus-kanban/board:: B1");
  assert.ok(!board.block.string.includes("(("));
  assert.equal(schema.block.string, "schema:: 1");
  assert.deepEqual(schema.location, { "parent-uid": board.block.uid, order: 0 });
  assert.equal(view.block.string, 'view:: {"fullWidth":true,"native":false,"wip":{},"bind":{},"collapsed":[],"cardChildren":"count"}');
  assert.equal(state.watches.length, 1);
  assert.equal(meta.get("B1").fullWidth, true);
  assert.deepEqual(meta.boards(), ["B1"]);

  await meta.set("B1", { native: true });
  assert.equal(state.creates, 3);
  assert.equal(state.pageCreates, 1);
  assert.equal(state.updates.length, 1);
  assert.equal(state.updates[0].block.uid, view.block.uid);
  assert.ok(state.updates[0].block.string.startsWith("view:: {"));
  assert.ok(state.updates[0].block.string.includes('"native":true'));
  assert.equal(events.length, 2);
  assert.equal(events[0].boardUid, "B1");

  await meta.set("B1", { native: true });
  assert.equal(state.updates.length, 1);
  assert.equal(events.length, 2);
});

test("concurrent first sets create the board once and write in order", async () => {
  const { api, state } = fakeApi();
  const meta = createMetadata({ api });
  const [a, b] = await Promise.all([meta.set("B1", { fullWidth: true }), meta.set("B1", { native: true })]);
  assert.deepEqual([a.ok, b.ok], [true, true]);
  assert.equal(state.creates, 3);
  assert.equal(state.updates.length, 1);
  assert.ok(state.updates[0].block.string.includes('"fullWidth":true') && state.updates[0].block.string.includes('"native":true'));
});

test("wip and bind replace wholesale; dead column uids are pruned", async () => {
  const { api } = fakeApi({ records: [rec("B1", 1, '{"wip":{"a":1,"b":2},"bind":{"a":"done","b":"status:Doing"},"collapsed":["a","b"]}')] });
  const meta = createMetadata({ api });
  await meta.set("B1", { wip: { a: 5, z: 9 } });
  assert.deepEqual(meta.get("B1").wip, { a: 5, z: 9 });
  assert.deepEqual(meta.get("B1").bind, { a: "done", b: "status:Doing" });
  await meta.set("B1", { fullWidth: true }, { liveColumnUids: ["a"] });
  const view = meta.get("B1");
  assert.deepEqual(view.wip, { a: 5 });
  assert.deepEqual(view.bind, { a: "done" });
  assert.deepEqual(view.collapsed, ["a"]);
});

test("an external edit re-reads and emits change; our own write does not echo", async () => {
  const { api, state } = fakeApi({ records: [rec("B1", 1, '{"native":false}')] });
  const meta = createMetadata({ api });
  const events = [];
  meta.on("change", (e) => events.push(e));
  state.rows = [[rec("B1", 1, '{"native":true}')]];
  state.watches[0].cb();
  assert.equal(meta.get("B1").native, true);
  assert.equal(events.length, 1);
  state.watches[0].cb();
  assert.equal(events.length, 1);
  await meta.set("B1", { fullWidth: true });
  const own = events.length;
  state.rows = [[rec("B1", 1, '{"fullWidth":true,"native":true,"wip":{},"bind":{},"collapsed":[],"cardChildren":"count"}')]];
  state.watches[0].cb();
  assert.equal(events.length, own);
});

test("off() stops events and dispose is idempotent", () => {
  const { api } = fakeApi({ records: [rec("B1", 1, "{}")] });
  const meta = createMetadata({ api });
  const off = meta.on("change", () => assert.fail("removed"));
  off();
  meta.dispose();
  meta.dispose();
});

test("reads data.q rows with bare keys, as Roam returns them", () => {
  const bare = { uid: "blk-B1", string: "plexus-kanban/board:: B1", children: [{ uid: "sch-B1", string: "schema:: 1" }, { uid: "vw-B1", string: 'view:: {"bind":{"c2":"done"}}' }] };
  const { api } = fakeApi({ page: true });
  api.data.q = () => [[bare]];
  const meta = createMetadata({ api });
  assert.deepEqual(meta.get("B1").bind, { c2: "done" });
  assert.equal(meta.get("B1").readonly, false);
  meta.dispose();
});
