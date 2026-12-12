import assert from "node:assert/strict";
import test from "node:test";

import {
  CARD_MIME,
  COLUMN_MIME,
  ROAM_LIST_MIME,
  ROAM_PARENTS_MIME,
  acceptsCardDrag,
  cardPayload,
  dropIndex,
  foreignCardString,
  parseColumnDrop,
  parseDrop,
  slotOffset,
} from "../src/view/drag.js";

const reader = (map) => (type) => map[type] ?? "";

test("dropIndex", () => {
  assert.equal(dropIndex([], 50), 0);
  assert.equal(dropIndex([100, 200, 300], 10), 0);
  assert.equal(dropIndex([100, 200, 300], 150), 1);
  assert.equal(dropIndex([100, 200, 300], 250), 2);
  assert.equal(dropIndex([100, 200, 300], 999), 3);
  assert.equal(dropIndex([100, 200, 300], 100), 0);
});

test("dropIndex excludes the dragged card from the midpoints", () => {
  const mids = [{ uid: "A", mid: 20 }, { uid: "B", mid: 60 }, { uid: "C", mid: 100 }];
  const without = (uid) => mids.filter((m) => m.uid !== uid).map((m) => m.mid);
  assert.equal(dropIndex(without("B"), 70), 1);
  assert.equal(dropIndex(without("A"), 70), 1);
  assert.equal(dropIndex(without("C"), 70), 2);
  assert.equal(dropIndex(without("B"), 10), 0);
});

test("parseDrop: own board card is a move", () => {
  const getData = reader({ [CARD_MIME]: JSON.stringify({ board: "B1", uid: "c1" }), [ROAM_LIST_MIME]: "c1" });
  assert.deepEqual(parseDrop(getData, "B1"), { kind: "move", uid: "c1" });
});

test("parseDrop: card from another board is foreign", () => {
  const getData = reader({ [CARD_MIME]: JSON.stringify({ board: "B2", uid: "c9" }) });
  assert.deepEqual(parseDrop(getData, "B1"), { kind: "foreign", uid: "c9" });
});

test("parseDrop: roam mimes, only-parents preferred, first line wins", () => {
  const both = reader({ [ROAM_PARENTS_MIME]: "p1\np2", [ROAM_LIST_MIME]: "x1\nx2" });
  assert.deepEqual(parseDrop(both, "B1"), { kind: "foreign", uid: "p1" });
  const list = reader({ [ROAM_LIST_MIME]: "\n x1 \nx2\r\n" });
  assert.deepEqual(parseDrop(list, "B1"), { kind: "foreign", uid: "x1" });
});

test("parseDrop: unusable payloads are ignored", () => {
  assert.equal(parseDrop(reader({}), "B1"), null);
  assert.equal(parseDrop(reader({ [CARD_MIME]: "{nope" }), "B1"), null);
  assert.equal(parseDrop(reader({ [CARD_MIME]: JSON.stringify({ board: "B1" }) }), "B1"), null);
  assert.equal(parseDrop(reader({ [ROAM_LIST_MIME]: "  \n " }), "B1"), null);
});

test("parseColumnDrop only accepts this board", () => {
  const own = reader({ [COLUMN_MIME]: JSON.stringify({ board: "B1", uid: "col1" }) });
  assert.deepEqual(parseColumnDrop(own, "B1"), { uid: "col1" });
  assert.equal(parseColumnDrop(own, "B2"), null);
  assert.equal(parseColumnDrop(reader({}), "B1"), null);
});

test("cardPayload carries the mimes the work order names", () => {
  const payload = cardPayload("B1", "c1");
  assert.equal(payload[ROAM_LIST_MIME], "c1");
  assert.equal(payload[ROAM_PARENTS_MIME], "c1");
  assert.equal(payload["text/plain"], "((c1))");
  assert.deepEqual(JSON.parse(payload[CARD_MIME]), { board: "B1", uid: "c1" });
});

test("foreignCardString and acceptsCardDrag", () => {
  assert.equal(foreignCardString("u1", "Some Page"), "[[Some Page]]");
  assert.equal(foreignCardString("u1", null), "((u1))");
  assert.equal(acceptsCardDrag(["Files", ROAM_LIST_MIME]), true);
  assert.equal(acceptsCardDrag([CARD_MIME]), true);
  assert.equal(acceptsCardDrag(["text/plain"]), false);
  assert.equal(acceptsCardDrag(undefined), false);
});

test("slotOffset", () => {
  assert.equal(slotOffset([], 0), 0);
  const rects = [{ top: 0, bottom: 40 }, { top: 48, bottom: 90 }];
  assert.equal(slotOffset(rects, 0), -4);
  assert.equal(slotOffset(rects, 1), 44);
  assert.equal(slotOffset(rects, 2), 94);
});
