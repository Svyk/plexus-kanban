import assert from "node:assert/strict";
import test from "node:test";

import { escapeStep } from "../src/view/filter.js";
import { keyAction } from "../src/view/keys.js";

const ev = (key, extra = {}) => ({ key, code: "", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...extra });
const letter = (code, extra = {}) => ev(code.slice(3).toLowerCase(), { code, ...extra });
const card = (event) => keyAction(event, { mode: "card" });
const header = (event) => keyAction(event, { mode: "header" });

test("card mode: selection keys", () => {
  assert.deepEqual(card(ev("ArrowUp")), { type: "select-card", delta: -1 });
  assert.deepEqual(card(ev("ArrowDown")), { type: "select-card", delta: 1 });
  assert.deepEqual(card(letter("KeyK")), { type: "select-card", delta: -1 });
  assert.deepEqual(card(letter("KeyJ")), { type: "select-card", delta: 1 });
  assert.deepEqual(card(ev("ArrowLeft")), { type: "select-adjacent", delta: -1 });
  assert.deepEqual(card(ev("ArrowRight")), { type: "select-adjacent", delta: 1 });
  assert.deepEqual(card(letter("KeyH")), { type: "select-adjacent", delta: -1 });
  assert.deepEqual(card(letter("KeyL")), { type: "select-adjacent", delta: 1 });
});

test("card mode: enter, escape, add", () => {
  assert.deepEqual(card(ev("Enter")), { type: "edit" });
  assert.deepEqual(card(ev("Escape")), { type: "clear" });
  assert.deepEqual(card(letter("KeyN")), { type: "add-card", where: "below" });
  assert.deepEqual(card(letter("KeyN", { shiftKey: true })), { type: "add-card", where: "top" });
  assert.deepEqual(card(letter("KeyC")), { type: "add-column" });
});

test("card mode: moves", () => {
  assert.deepEqual(card(ev("ArrowLeft", { shiftKey: true })), { type: "move-card-column", delta: -1 });
  assert.deepEqual(card(ev("ArrowRight", { shiftKey: true })), { type: "move-card-column", delta: 1 });
  assert.deepEqual(card(ev("ArrowUp", { shiftKey: true })), { type: "move-card", delta: -1 });
  assert.deepEqual(card(ev("ArrowDown", { shiftKey: true })), { type: "move-card", delta: 1 });
  assert.deepEqual(card(ev("ArrowUp", { shiftKey: true, altKey: true })), { type: "move-card-edge", edge: "top" });
  assert.deepEqual(card(ev("ArrowDown", { shiftKey: true, altKey: true })), { type: "move-card-edge", edge: "bottom" });
});

test("Meta and Ctrl are ignored so Cmd+Z and friends pass through", () => {
  for (const mod of ["metaKey", "ctrlKey"]) {
    assert.equal(card(ev("ArrowUp", { [mod]: true })), null);
    assert.equal(card(ev("Enter", { [mod]: true })), null);
    assert.equal(card(letter("KeyN", { [mod]: true })), null);
    assert.equal(card(letter("KeyZ", { [mod]: true })), null);
    assert.equal(card(ev("Escape", { [mod]: true })), null);
    assert.equal(header(ev("ArrowRight", { [mod]: true, shiftKey: true, altKey: true })), null);
  }
});

test("unhandled keys return null", () => {
  assert.equal(card(ev(" ", { code: "Space", shiftKey: true })), null);
  assert.equal(card(ev("?", { code: "Slash", shiftKey: true })), null);
  assert.equal(card(letter("KeyX")), null);
  assert.equal(card(ev("Tab")), null);
  assert.equal(card(ev("ArrowUp", { altKey: true })), null);
  assert.equal(card(letter("KeyJ", { shiftKey: true })), null);
});

test("letters use event.code, not event.key", () => {
  assert.deepEqual(card(ev("т", { code: "KeyN" })), { type: "add-card", where: "below" });
  assert.deepEqual(card(ev("о", { code: "KeyJ" })), { type: "select-card", delta: 1 });
  assert.equal(card(ev("n", { code: "KeyM" })), null);
  assert.equal(card(ev("n", { code: "" })), null);
});

test("composing events are ignored", () => {
  assert.equal(card(ev("Enter", { isComposing: true })), null);
});

test("header mode", () => {
  assert.deepEqual(header(ev("Enter")), { type: "edit-title" });
  assert.deepEqual(header(ev("ArrowDown")), { type: "select-first-card" });
  assert.deepEqual(header(letter("KeyC")), { type: "add-column" });
  assert.deepEqual(header(ev("Escape")), { type: "clear" });
  assert.deepEqual(header(ev("ArrowLeft", { shiftKey: true, altKey: true })), { type: "move-column", delta: -1 });
  assert.deepEqual(header(ev("ArrowRight", { shiftKey: true, altKey: true })), { type: "move-column", delta: 1 });
  assert.equal(header(letter("KeyN")), null);
  assert.equal(header(ev("ArrowLeft", { shiftKey: true })), null);
  assert.equal(header(ev("ArrowUp")), null);
});

test("Space toggles children in card mode only", () => {
  assert.deepEqual(card(ev(" ", { code: "Space" })), { type: "toggle-children" });
  assert.equal(header(ev(" ", { code: "Space" })), null);
  assert.equal(card(ev(" ", { code: "Space", ctrlKey: true })), null);
});

test("slash opens the filter in card and header mode", () => {
  assert.deepEqual(card(ev("/", { code: "Slash" })), { type: "filter" });
  assert.deepEqual(header(ev("/", { code: "Slash" })), { type: "filter" });
  assert.equal(card(ev("/", { code: "Slash", metaKey: true })), null);
});

test("Escape is a clear action that clears the filter before the selection", () => {
  assert.deepEqual(card(ev("Escape")), { type: "clear" });
  assert.equal(escapeStep({ filterQuery: "bug", hasSelection: true }), "clear-filter");
  assert.equal(escapeStep({ filterQuery: "", hasSelection: true }), "clear-selection");
});
