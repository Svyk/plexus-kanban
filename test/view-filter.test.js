import assert from "node:assert/strict";
import test from "node:test";

import { bindingLabel, parseWipInput, wipState, withBind, withCollapsed, withWip, withoutCollapsed } from "../src/view/column.js";
import { escapeStep, matchesFilter } from "../src/view/filter.js";

test("matchesFilter is case-insensitive substring", () => {
  assert.equal(matchesFilter("Write the Spec", "spec"), true);
  assert.equal(matchesFilter("Write the Spec", "SPEC"), true);
  assert.equal(matchesFilter("Write the Spec", "plan"), false);
  assert.equal(matchesFilter("Write the Spec", "  spec "), true);
});

test("empty query matches everything", () => {
  assert.equal(matchesFilter("anything", ""), true);
  assert.equal(matchesFilter("", ""), true);
  assert.equal(matchesFilter("anything", "   "), true);
  assert.equal(matchesFilter("anything", undefined), true);
  assert.equal(matchesFilter(undefined, "x"), false);
});

test("escapeStep clears the filter before the selection", () => {
  assert.equal(escapeStep({ filterQuery: "x", hasSelection: true }), "clear-filter");
  assert.equal(escapeStep({ filterQuery: "", hasSelection: true }), "clear-selection");
  assert.equal(escapeStep({ filterQuery: "", hasSelection: false }), "none");
});

test("wipState shows count or count/limit and flags over-limit", () => {
  assert.deepEqual(wipState(3, undefined), { text: "3", over: false });
  assert.deepEqual(wipState(3, 0), { text: "3", over: false });
  assert.deepEqual(wipState(3, 3), { text: "3/3", over: false });
  assert.deepEqual(wipState(4, 3), { text: "4/3", over: true });
});

test("parseWipInput", () => {
  assert.deepEqual(parseWipInput(""), { clear: true });
  assert.deepEqual(parseWipInput(" 5 "), { value: 5 });
  assert.equal(parseWipInput("0"), null);
  assert.equal(parseWipInput("2.5"), null);
  assert.equal(parseWipInput("abc"), null);
});

test("bindingLabel", () => {
  assert.equal(bindingLabel(null, {}), null);
  assert.deepEqual(bindingLabel("done", { bt: false }), { text: "→ Done", off: false });
  assert.deepEqual(bindingLabel("status:Doing", { tst: true }), { text: "→ Doing", off: false });
  assert.deepEqual(bindingLabel("status:Doing", { tst: false }), { text: "binding off: Task Status Tags not running", off: true });
  assert.equal(bindingLabel("weird", {}), null);
});

test("metadata patch helpers do not mutate their input", () => {
  const wip = { a: 2 };
  assert.deepEqual(withWip(wip, "b", { value: 3 }), { a: 2, b: 3 });
  assert.deepEqual(withWip(wip, "a", { clear: true }), {});
  assert.deepEqual(wip, { a: 2 });
  assert.deepEqual(withBind({ a: "done" }, "a", null), {});
  assert.deepEqual(withBind(undefined, "a", "status:X"), { a: "status:X" });
  assert.deepEqual(withCollapsed(["a"], "b"), ["a", "b"]);
  assert.deepEqual(withCollapsed(["a"], "a"), ["a"]);
  assert.deepEqual(withoutCollapsed(["a", "b"], "a"), ["b"]);
  assert.deepEqual(withoutCollapsed(undefined, "a"), []);
});
