import assert from "node:assert/strict";
import test from "node:test";

import { createBindings } from "../src/bindings.js";

const todo = { uid: "C1", string: "{{[[TODO]]}} ship", marker: "TODO" };
const plain = { uid: "C2", string: "note", marker: null };

function setup({ bt, tst } = {}) {
  const updates = [];
  const win = {};
  if (bt) win.RoamExtensionTools = { "better-tasks": { tools: bt } };
  if (tst) win.RoamTaskStatusTags = tst;
  const api = { data: { block: { update: async (arg) => updates.push(arg) } } };
  return { bindings: createBindings({ win, api }), updates, win };
}

test("available reports both integrations and status names", () => {
  assert.deepEqual(setup().bindings.available(), { bt: false, tst: false, statuses: [] });
  const { bindings } = setup({
    bt: { bt_modify: { name: "bt_modify", execute: async () => ({}) } },
    tst: { statuses: () => [{ key: "a", name: "Doing" }, { key: "b", name: "Blocked" }] },
  });
  assert.deepEqual(bindings.available(), { bt: true, tst: true, statuses: ["Doing", "Blocked"] });
});

test("done: Better Tasks bt_modify (array or object registry)", async () => {
  const calls = [];
  const execute = async (args) => { calls.push(args); return { ok: true }; };
  const asArray = setup({ bt: [{ name: "bt_modify", execute }] });
  assert.deepEqual(await asArray.bindings.apply("done", todo), { ok: true });
  const asObject = setup({ bt: { bt_modify: { execute } } });
  assert.deepEqual(await asObject.bindings.apply("done", todo), { ok: true });
  assert.deepEqual(calls, [{ uid: "C1", status: "DONE" }, { uid: "C1", status: "DONE" }]);
  assert.equal(asArray.updates.length, 0);
});

test("done: Better Tasks error and throw become reasons", async () => {
  const errored = setup({ bt: [{ name: "bt_modify", execute: async () => ({ error: "no such task" }) }] });
  assert.deepEqual(await errored.bindings.apply("done", todo), { ok: false, reason: "no such task" });
  const thrown = setup({ bt: [{ name: "bt_modify", execute: async () => { throw new Error("boom"); } }] });
  assert.deepEqual(await thrown.bindings.apply("done", todo), { ok: false, reason: "boom" });
});

test("done without Better Tasks flips only the marker on a TODO", async () => {
  const { bindings, updates } = setup();
  assert.deepEqual(await bindings.apply("done", todo), { ok: true });
  assert.deepEqual(updates, [{ block: { uid: "C1", string: "{{[[DONE]]}} ship" } }]);
  assert.deepEqual(await bindings.apply("done", plain), { ok: false, reason: "not-a-task" });
  assert.deepEqual(await bindings.apply("done", { ...todo, marker: "DONE" }), { ok: true });
  assert.equal(updates.length, 1);
});

test("status: sets through Task Status Tags", async () => {
  const calls = [];
  const tst = { setStatus: async (uid, name) => { calls.push([uid, name]); return { status: "updated", didWrite: true }; } };
  const { bindings, updates } = setup({ tst });
  assert.deepEqual(await bindings.apply("status:Doing", todo), { ok: true });
  assert.deepEqual(calls, [["C1", "Doing"]]);
  assert.deepEqual(await bindings.apply("status:Doing", plain), { ok: false, reason: "not-a-task" });
  assert.equal(calls.length, 1);
  assert.equal(updates.length, 0);
});

test("status: unchanged is ok, other results fail with their reason", async () => {
  const answers = [{ status: "unchanged" }, { status: "rejected", reason: "unknown status" }, { status: "rejected" }];
  const { bindings } = setup({ tst: { setStatus: async () => answers.shift() } });
  assert.deepEqual(await bindings.apply("status:X", todo), { ok: true });
  assert.deepEqual(await bindings.apply("status:X", todo), { ok: false, reason: "unknown status" });
  assert.deepEqual(await bindings.apply("status:X", todo), { ok: false, reason: "rejected" });
});

test("status: missing API is unavailable, a throw is a reason", async () => {
  assert.deepEqual(await setup().bindings.apply("status:Doing", todo), { ok: false, reason: "unavailable" });
  const { bindings } = setup({ tst: { setStatus: async () => { throw new Error("bad"); } } });
  assert.deepEqual(await bindings.apply("status:Doing", todo), { ok: false, reason: "bad" });
});

test("anything else does nothing", async () => {
  const { bindings, updates } = setup({ bt: [{ name: "bt_modify", execute: async () => assert.fail("no") }] });
  assert.deepEqual(await bindings.apply("weird", todo), { ok: false, reason: "unknown-binding" });
  assert.deepEqual(await bindings.apply(null, todo), { ok: false, reason: "no-binding" });
  assert.equal(updates.length, 0);
});

test("never writes BT_attr blocks or status tags", async () => {
  const writes = [];
  const win = { RoamTaskStatusTags: { setStatus: async () => ({ status: "updated" }) } };
  const api = { data: { block: { update: async (a) => writes.push(a), create: async (a) => writes.push(a) } } };
  const bindings = createBindings({ win, api });
  await bindings.apply("done", todo);
  await bindings.apply("status:Doing", todo);
  for (const write of writes) assert.ok(!/BT_attr|task-status/.test(JSON.stringify(write)));
});
