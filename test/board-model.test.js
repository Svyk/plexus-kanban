import assert from "node:assert/strict";
import test from "node:test";

import { boardFromPull, fingerprint, indexOfCard, indexOfColumn, isBoardString, renderKey } from "../src/model/board.js";

const card = (uid, string, order, children) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ...(children ? { ":block/children": children } : {}),
});

function probe() {
  return {
    ":block/uid": "HIR3eYhPo",
    ":block/string": "{{[[kanban]]}}",
    ":block/open": true,
    ":block/children": [
      {
        ":block/uid": "Fh2T7ezZh", ":block/string": "To do", ":block/order": 0,
        ":block/children": [
          card("A1", "Write spec", 0, [card("A1a", "{{[[TODO]]}} draft", 0), card("A1b", "{{[[DONE]]}} outline", 1)]),
          card("A2", "{{[[TODO]]}} Review", 1),
        ],
      },
      {
        ":block/uid": "yAI7iPcUi", ":block/string": "Doing", ":block/order": 1,
        ":block/children": [card("B1", "Build", 0), card("B2", "Test", 1)],
      },
      {
        ":block/uid": "-yXJ0-zGp", ":block/string": "Done", ":block/order": 2,
        ":block/children": [card("C1", "{{[[DONE]]}} Ship", 0), card("C2", "Retro", 1)],
      },
    ],
  };
}

test("boardFromPull builds the probe board", () => {
  const model = boardFromPull(probe());
  assert.equal(model.uid, "HIR3eYhPo");
  assert.deepEqual(model.columns.map((c) => [c.uid, c.title]), [
    ["Fh2T7ezZh", "To do"], ["yAI7iPcUi", "Doing"], ["-yXJ0-zGp", "Done"],
  ]);
  assert.equal(model.columns.reduce((n, c) => n + c.cards.length, 0), 6);
  const a1 = model.columns[0].cards[0];
  assert.equal(a1.childCount, 2);
  assert.deepEqual(a1.childTodo, { done: 1, total: 2 });
  assert.equal(a1.marker, null);
  assert.equal(model.columns[0].cards[1].marker, "TODO");
  assert.equal(model.columns[2].cards[0].marker, "DONE");
  assert.equal(model.columns[1].cards[0].childCount, 0);
  assert.equal(model.fingerprint, fingerprint(model));
});

test("unsorted orders are sorted", () => {
  const pull = probe();
  pull[":block/children"].reverse();
  pull[":block/children"][2][":block/children"].reverse();
  const model = boardFromPull(pull);
  assert.deepEqual(model.columns.map((c) => c.title), ["To do", "Doing", "Done"]);
  assert.deepEqual(model.columns[0].cards.map((c) => c.uid), ["A1", "A2"]);
});

test("missing pull is null", () => {
  assert.equal(boardFromPull(null), null);
  assert.equal(boardFromPull(undefined), null);
});

test("isBoardString", () => {
  for (const s of ["{{[[kanban]]}}", "{{kanban}}", "{{ [[kanban]] }}"]) assert.equal(isBoardString(s), true, s);
  for (const s of ["{{[[table]]}}", "kanban", "", null]) assert.equal(isBoardString(s), false, String(s));
});

test("fingerprint tracks structure and text", () => {
  const base = boardFromPull(probe()).fingerprint;
  assert.equal(boardFromPull(probe()).fingerprint, base);

  const reorder = probe();
  reorder[":block/children"][1][":block/children"][0][":block/order"] = 1;
  reorder[":block/children"][1][":block/children"][1][":block/order"] = 0;
  assert.notEqual(boardFromPull(reorder).fingerprint, base);

  const reparent = probe();
  const [moved] = reparent[":block/children"][0][":block/children"].splice(1, 1);
  moved[":block/order"] = 2;
  reparent[":block/children"][1][":block/children"].push(moved);
  assert.notEqual(boardFromPull(reparent).fingerprint, base);

  const edit = probe();
  edit[":block/children"][0][":block/children"][0][":block/string"] = "Write the spec";
  assert.notEqual(boardFromPull(edit).fingerprint, base);

  const rename = probe();
  rename[":block/children"][1][":block/string"] = "In progress";
  assert.notEqual(boardFromPull(rename).fingerprint, base);
});

test("renderKey adds child counts and open state, fingerprint ignores them", () => {
  const base = boardFromPull(probe());
  assert.equal(base.renderKey, renderKey(base));

  const extra = probe();
  extra[":block/children"][0][":block/children"][1][":block/children"] = [card("X1", "{{[[TODO]]}} sub", 0)];
  const withChild = boardFromPull(extra);
  assert.equal(withChild.fingerprint, base.fingerprint);
  assert.notEqual(withChild.renderKey, base.renderKey);

  const closed = probe();
  closed[":block/children"][1][":block/children"][0][":block/open"] = false;
  const closedModel = boardFromPull(closed);
  assert.equal(closedModel.fingerprint, base.fingerprint);
  assert.notEqual(closedModel.renderKey, base.renderKey);
});

test("indexOfCard and indexOfColumn", () => {
  const model = boardFromPull(probe());
  const hit = indexOfCard(model, "B2");
  assert.deepEqual([hit.columnIndex, hit.cardIndex, hit.column.title, hit.card.uid], [1, 1, "Doing", "B2"]);
  assert.equal(indexOfCard(model, "nope"), null);
  const col = indexOfColumn(model, "-yXJ0-zGp");
  assert.deepEqual([col.columnIndex, col.column.title], [2, "Done"]);
  assert.equal(indexOfColumn(model, "nope"), null);
});
