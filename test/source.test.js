import assert from "node:assert/strict";
import test from "node:test";

import { boardFromPull } from "../src/model/board.js";
import source from "../src/source/native-children.js";

const card = (uid, string, order) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order });
const col = (uid, string, order, cards) => ({
  ":block/uid": uid, ":block/string": string, ":block/order": order,
  ":block/children": cards.map(([u, s], i) => card(u, s, i)),
});
const board = (cols) => ({
  ":block/uid": "BOARD", ":block/string": "{{[[kanban]]}}", ":block/open": true,
  ":block/children": cols.map(([u, s, cards], i) => col(u, s, i, cards)),
});

const cols = () => [
  ["TODO1", "To do", [["A1", "A1"], ["A2", "A2"], ["A3", "A3"]]],
  ["DOING", "Doing", [["B1", "B1"], ["B2", "B2"]]],
  ["DONE1", "Done", [["C1", "C1"]]],
];
const model = () => boardFromPull(board(cols()));
const layout = (m) => m.columns.map((c) => [c.uid, c.cards.map((x) => [x.uid, x.order])]);

test("move within a column uses gap indexes", () => {
  const m = model();
  assert.deepEqual(source.planMove(m, "A1", "TODO1", 1).writes, [{ op: "move", uid: "A1", parent: "TODO1", order: 2 }]);
  assert.deepEqual(source.planMove(m, "A1", "TODO1", 2).writes[0].order, 3);
  assert.deepEqual(source.planMove(m, "A3", "TODO1", 0).writes[0].order, 0);
});

test("move across columns", () => {
  const m = model();
  const plan = source.planMove(m, "A2", "DOING", 1);
  assert.deepEqual(plan.writes, [{ op: "move", uid: "A2", parent: "DOING", order: 1 }]);
  const next = plan.apply(m);
  assert.deepEqual(layout(next), [
    ["TODO1", [["A1", 0], ["A3", 1]]],
    ["DOING", [["B1", 0], ["A2", 1], ["B2", 2]]],
    ["DONE1", [["C1", 0]]],
  ]);
});

test("no-ops return null and indexes clamp", () => {
  const m = model();
  assert.equal(source.planMove(m, "A1", "TODO1", 0), null);
  assert.equal(source.planMove(m, "A3", "TODO1", 99), null);
  assert.equal(source.planMove(m, "nope", "TODO1", 0), null);
  assert.equal(source.planMove(m, "A1", "nope", 0), null);
  assert.equal(source.planMoveColumn(m, "DOING", 1), null);
  assert.equal(source.planMoveColumn(m, "nope", 0), null);
  assert.equal(source.planAdd(m, "nope", 0, "x", "N1"), null);
  assert.equal(source.planMove(m, "A1", "DONE1", 99).writes[0].order, 1);
  assert.equal(source.planMove(m, "A1", "DONE1", -5).writes[0].order, 0);
  assert.equal(source.planMove(m, "A1", "TODO1", 99).writes[0].order, 3);
});

test("apply does not mutate and matches the pulled result", () => {
  const m = model();
  const before = JSON.stringify(m);
  const plan = source.planMove(m, "A1", "TODO1", 1);
  const next = plan.apply(m);
  assert.equal(JSON.stringify(m), before);
  const expected = boardFromPull(board([
    ["TODO1", "To do", [["A2", "A2"], ["A1", "A1"], ["A3", "A3"]]],
    ["DOING", "Doing", [["B1", "B1"], ["B2", "B2"]]],
    ["DONE1", "Done", [["C1", "C1"]]],
  ]));
  assert.equal(next.fingerprint, expected.fingerprint);
  assert.equal(next.renderKey, expected.renderKey);
});

test("cross-column apply matches the pulled result", () => {
  const m = model();
  const next = source.planMove(m, "B2", "DONE1", 0).apply(m);
  const expected = boardFromPull(board([
    ["TODO1", "To do", [["A1", "A1"], ["A2", "A2"], ["A3", "A3"]]],
    ["DOING", "Doing", [["B1", "B1"]]],
    ["DONE1", "Done", [["B2", "B2"], ["C1", "C1"]]],
  ]));
  assert.equal(next.fingerprint, expected.fingerprint);
  assert.equal(next.renderKey, expected.renderKey);
});

test("column move", () => {
  const m = model();
  const plan = source.planMoveColumn(m, "TODO1", 2);
  assert.deepEqual(plan.writes, [{ op: "move", uid: "TODO1", parent: "BOARD", order: 3 }]);
  const next = plan.apply(m);
  assert.deepEqual(next.columns.map((c) => [c.uid, c.order]), [["DOING", 0], ["DONE1", 1], ["TODO1", 2]]);
  assert.equal(source.planMoveColumn(m, "DONE1", 0).writes[0].order, 0);
  const expected = boardFromPull(board([
    ["DOING", "Doing", [["B1", "B1"], ["B2", "B2"]]],
    ["DONE1", "Done", [["C1", "C1"]]],
    ["TODO1", "To do", [["A1", "A1"], ["A2", "A2"], ["A3", "A3"]]],
  ]));
  assert.equal(next.fingerprint, expected.fingerprint);
});

test("add card and add column", () => {
  const m = model();
  const addCard = source.planAdd(m, "DOING", 1, "{{[[TODO]]}} new", "N1");
  assert.deepEqual(addCard.writes, [{ op: "create", uid: "N1", parent: "DOING", order: 1, string: "{{[[TODO]]}} new" }]);
  const next = addCard.apply(m);
  const fresh = next.columns[1].cards[1];
  assert.deepEqual([fresh.uid, fresh.childCount, fresh.open, fresh.marker], ["N1", 0, true, "TODO"]);
  assert.deepEqual(next.columns[1].cards.map((c) => c.order), [0, 1, 2]);
  const expected = boardFromPull(board([
    ["TODO1", "To do", [["A1", "A1"], ["A2", "A2"], ["A3", "A3"]]],
    ["DOING", "Doing", [["B1", "B1"], ["N1", "{{[[TODO]]}} new"], ["B2", "B2"]]],
    ["DONE1", "Done", [["C1", "C1"]]],
  ]));
  assert.equal(next.fingerprint, expected.fingerprint);
  assert.equal(next.renderKey, expected.renderKey);
  assert.equal(source.planAdd(m, "DOING", 99, "", "N2").writes[0].order, 2);

  const addColumn = source.planAddColumn(m, 1, "Review", "N3");
  assert.deepEqual(addColumn.writes, [{ op: "create", uid: "N3", parent: "BOARD", order: 1, string: "Review" }]);
  const withColumn = addColumn.apply(m);
  assert.deepEqual(withColumn.columns.map((c) => [c.uid, c.order]), [["TODO1", 0], ["N3", 1], ["DOING", 2], ["DONE1", 3]]);
  assert.equal(withColumn.columns[1].title, "Review");
});

test("execute maps writes to the data api", async () => {
  const calls = [];
  const api = { data: { block: {
    move: async (arg) => calls.push(["move", arg]),
    create: async (arg) => calls.push(["create", arg]),
  } } };
  await source.execute({ op: "move", uid: "A1", parent: "P", order: 2 }, api);
  await source.execute({ op: "create", uid: "N", parent: "P", order: 0, string: "hi" }, api);
  assert.deepEqual(calls, [
    ["move", { location: { "parent-uid": "P", order: 2 }, block: { uid: "A1" } }],
    ["create", { location: { "parent-uid": "P", order: 0 }, block: { uid: "N", string: "hi" } }],
  ]);
  await assert.rejects(source.execute({ op: "zap" }, api));
});

test("planAddColumns is on the source and execute runs fromMarkdown", async () => {
  const m = model();
  const plan = source.planAddColumns(m, ["A", "B"], ["u1", "u2"]);
  assert.equal(plan.writes[0].op, "markdown");
  const calls = [];
  const api = { data: { block: { fromMarkdown: async (arg) => calls.push(arg) } } };
  await source.execute(plan.writes[0], api);
  assert.deepEqual(calls, [{ location: { "parent-uid": "BOARD", order: "last" }, "markdown-string": "- A\n- B" }]);
});

test("read passes statusOf through to the model", () => {
  const raw = board([["TODO1", "To do", [["A1", "a #[[task-status/Blocked]]"]]]]);
  const api = { data: { pull: () => raw } };
  assert.equal(source.read("BOARD", api, { statusOf: () => "Hooked" }).columns[0].cards[0].status, "Hooked");
  assert.equal(source.read("BOARD", api).columns[0].cards[0].status, "Blocked");
});
