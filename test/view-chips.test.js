import assert from "node:assert/strict";
import test from "node:test";

import { chipsFor, isDone, isOverdue, parseRoamDate } from "../src/view/chips.js";

const today = new Date(2026, 9, 10);

test("parseRoamDate reads Roam date titles", () => {
  assert.deepEqual(parseRoamDate("[[October 5th, 2026]]"), new Date(2026, 9, 5));
  assert.deepEqual(parseRoamDate("December 1st, 2025"), new Date(2025, 11, 1));
  assert.equal(parseRoamDate("someday"), null);
  assert.equal(parseRoamDate(null), null);
  assert.equal(parseRoamDate("Smarch 3rd, 2026"), null);
});

test("isOverdue is strictly before today", () => {
  assert.equal(isOverdue({ raw: "[[October 9th, 2026]]" }, today), true);
  assert.equal(isOverdue({ raw: "[[October 10th, 2026]]" }, today), false);
  assert.equal(isOverdue({ raw: "[[October 11th, 2026]]" }, today), false);
  assert.equal(isOverdue({ raw: "nonsense" }, today), false);
  assert.equal(isOverdue(null, today), false);
});

test("a bare card has no chips", () => {
  assert.deepEqual(chipsFor({ marker: null, childCount: 0, refCount: 0 }, today), []);
  assert.deepEqual(chipsFor({}, today), []);
});

test("every chip, in order", () => {
  const chips = chipsFor(
    {
      marker: "TODO",
      status: "Doing",
      due: { raw: "[[October 5th, 2026]]", label: "Oct 5" },
      childCount: 5,
      childTodo: { done: 3, total: 5 },
      refCount: 2,
    },
    today,
  );
  assert.deepEqual(chips, [
    { kind: "marker", text: "TODO", done: false },
    { kind: "status", text: "Doing" },
    { kind: "due", text: "Oct 5", overdue: true },
    { kind: "children", text: "3/5" },
    { kind: "refs", text: "↗ 2" },
  ]);
});

test("children chip falls back to the plain count", () => {
  assert.deepEqual(chipsFor({ childCount: 4, childTodo: { done: 0, total: 0 } }, today), [{ kind: "children", text: "4" }]);
  assert.deepEqual(chipsFor({ childCount: 4 }, today), [{ kind: "children", text: "4" }]);
});

test("DONE marker is muted and never overdue", () => {
  const card = { marker: "DONE", due: { raw: "[[October 1st, 2026]]", label: "Oct 1" } };
  assert.equal(isDone(card), true);
  assert.equal(isDone({ marker: "TODO" }), false);
  const chips = chipsFor(card, today);
  assert.deepEqual(chips[0], { kind: "marker", text: "DONE", done: true });
  assert.equal(chips[1].overdue, false);
});

test("a due label without a parseable date is not overdue", () => {
  assert.deepEqual(chipsFor({ due: { raw: "x", label: "soon" } }, today), [{ kind: "due", text: "soon", overdue: false }]);
});
