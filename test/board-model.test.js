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

// ---- M3: chips ----

import { BOARD_PATTERN, dueLabel } from "../src/model/board.js";
import { planAddColumns } from "../src/model/plan.js";

const chipBoard = (cardRaw) => ({
  ":block/uid": "B", ":block/string": "{{[[kanban]]}}", ":block/open": true,
  ":block/children": [{ ":block/uid": "C", ":block/string": "To do", ":block/order": 0, ":block/children": [cardRaw] }],
});
const firstCard = (m) => m.columns[0].cards[0];

test("pattern asks for refs on cards", () => {
  assert.ok(BOARD_PATTERN.includes("{:block/_refs [:block/uid]}"));
});

test("refCount counts reverse refs", () => {
  const raw = { ...card("X", "x", 0), ":block/_refs": [{ ":block/uid": "r1" }, { ":block/uid": "r2" }] };
  assert.equal(firstCard(boardFromPull(chipBoard(raw))).refCount, 2);
  assert.equal(firstCard(boardFromPull(chipBoard(card("X", "x", 0)))).refCount, 0);
});

test("due comes from the first BT_attrDue child", () => {
  const raw = card("X", "{{[[TODO]]}} x", 0, [
    card("n", "note", 0),
    card("d", "BT_attrDue:: [[October 5th, 2026]]", 1),
    card("d2", "BT_attrDue:: [[May 1st, 2027]]", 2),
  ]);
  assert.deepEqual(firstCard(boardFromPull(chipBoard(raw))).due, { raw: "[[October 5th, 2026]]", label: "Oct 5" });
  assert.equal(firstCard(boardFromPull(chipBoard(card("X", "x", 0, [card("n", "note", 0)])))).due, null);
  assert.equal(dueLabel("[[December 22nd, 2026]]"), "Dec 22");
  assert.equal(dueLabel("[[Someday]]"), "Someday");
  assert.equal(dueLabel("Next week"), "Next week");
});

test("status from tag text, or from an injected statusOf", () => {
  const bracket = card("X", "do it #[[task-status/Blocked]]", 0);
  const plain = card("X", "do it #task-status/Waiting", 0);
  assert.equal(firstCard(boardFromPull(chipBoard(bracket))).status, "Blocked");
  assert.equal(firstCard(boardFromPull(chipBoard(plain))).status, "Waiting");
  assert.equal(firstCard(boardFromPull(chipBoard(card("X", "plain", 0)))).status, null);
  const hooked = boardFromPull(chipBoard(bracket), { statusOf: () => "Custom" });
  assert.equal(firstCard(hooked).status, "Custom");
  assert.equal(firstCard(boardFromPull(chipBoard(bracket), { statusOf: () => null })).status, null);
  assert.equal(firstCard(boardFromPull(chipBoard(bracket), { statusOf: () => undefined })).status, "Blocked");
});

test("renderKey changes with chip data, fingerprint does not", () => {
  const base = boardFromPull(chipBoard(card("X", "x", 0)));
  const withDue = boardFromPull(chipBoard(card("X", "x", 0, [card("d", "BT_attrDue:: [[October 5th, 2026]]", 0)])));
  const withRefs = boardFromPull(chipBoard({ ...card("X", "x", 0), ":block/_refs": [{ ":block/uid": "r" }] }));
  const withStatus = boardFromPull(chipBoard(card("X", "x", 0)), { statusOf: () => "Blocked" });
  for (const other of [withDue, withRefs, withStatus]) assert.notEqual(other.renderKey, base.renderKey);
  assert.equal(withRefs.fingerprint, base.fingerprint);
  assert.equal(withStatus.fingerprint, base.fingerprint);
  assert.equal(renderKey(base), base.renderKey);
});

test("planAddColumns writes one markdown block and inserts provisional columns", () => {
  const m = boardFromPull(chipBoard(card("X", "x", 0)));
  const plan = planAddColumns(m, ["To do", "Do\ning", "Done"], ["p1", "p2", "p3"]);
  assert.deepEqual(plan.writes, [{ op: "markdown", parent: "B", order: "last", markdown: "- To do\n- Do ing\n- Done", uids: ["p1", "p2", "p3"] }]);
  const next = plan.apply(m);
  assert.deepEqual(next.columns.map((c) => [c.uid, c.title, c.order]), [["C", "To do", 0], ["p1", "To do", 1], ["p2", "Do ing", 2], ["p3", "Done", 3]]);
  assert.notEqual(next.fingerprint, m.fingerprint);
  assert.equal(planAddColumns(m, [], []), null);
  assert.equal(planAddColumns(m, ["a"], []), null);
});

test("Better Tasks attribute children are not counted as card children", () => {
  const model = boardFromPull({ ":block/uid": "B", ":block/string": "{{[[kanban]]}}", ":block/children": [
    { ":block/uid": "c", ":block/string": "Col", ":block/order": 0, ":block/children": [
      { ":block/uid": "k", ":block/string": "{{[[DONE]]}} Task", ":block/order": 0, ":block/children": [
        { ":block/uid": "a", ":block/string": "BT_attrCompleted:: [[December 12th, 2026]]" },
        { ":block/uid": "n", ":block/string": "a note" },
      ] },
    ] },
  ] });
  assert.equal(model.columns[0].cards[0].childCount, 1);
});
