import assert from "node:assert/strict";
import test from "node:test";

import { adjacentRowIndex, clickOpensEditor, isTitleKeyBlocked, shouldInterceptEnter } from "../src/view/editor.js";

const enter = (extra = {}) => ({ key: "Enter", shift: false, alt: false, meta: false, ctrl: false, composing: false, menuOpen: false, ...extra });

test("shouldInterceptEnter", () => {
  assert.equal(shouldInterceptEnter(enter()), true);
  assert.equal(shouldInterceptEnter(enter({ shift: true })), false);
  assert.equal(shouldInterceptEnter(enter({ alt: true })), false);
  assert.equal(shouldInterceptEnter(enter({ meta: true })), false);
  assert.equal(shouldInterceptEnter(enter({ ctrl: true })), false);
  assert.equal(shouldInterceptEnter(enter({ composing: true })), false);
  assert.equal(shouldInterceptEnter(enter({ menuOpen: true })), false);
  assert.equal(shouldInterceptEnter(enter({ key: "a" })), false);
});

const node = (...selectors) => ({ matches: (sel) => selectors.some((s) => sel.split(",").map((p) => p.trim()).includes(s)) });

test("clickOpensEditor", () => {
  assert.equal(clickOpensEditor([node(".pk-card-body")]), true);
  assert.equal(clickOpensEditor([node("span"), node(".pk-card-body")]), true);
  assert.equal(clickOpensEditor([node(".rm-page-ref"), node(".pk-card-body")]), false);
  assert.equal(clickOpensEditor([node("span"), node("a")]), false);
  assert.equal(clickOpensEditor([node(".rm-block-ref")]), false);
  assert.equal(clickOpensEditor([node(".rm-tag")]), false);
  assert.equal(clickOpensEditor([node("input")]), false);
  assert.equal(clickOpensEditor([node("button")]), false);
  assert.equal(clickOpensEditor([node(".rm-xparser-default-alias")]), false);
  assert.equal(clickOpensEditor([node("[data-link-uid]")]), false);
  assert.equal(clickOpensEditor([]), true);
});

test("adjacentRowIndex clamps", () => {
  assert.equal(adjacentRowIndex(0, 3), 0);
  assert.equal(adjacentRowIndex(2, 3), 2);
  assert.equal(adjacentRowIndex(5, 3), 2);
  assert.equal(adjacentRowIndex(-1, 3), 0);
  assert.equal(adjacentRowIndex(4, 0), -1);
});

test("isTitleKeyBlocked", () => {
  const k = (key, extra = {}) => ({ key, shift: false, alt: false, meta: false, ctrl: false, menuOpen: false, ...extra });
  assert.equal(isTitleKeyBlocked(k("ArrowUp")), true);
  assert.equal(isTitleKeyBlocked(k("ArrowDown")), true);
  assert.equal(isTitleKeyBlocked(k("Tab")), true);
  assert.equal(isTitleKeyBlocked(k("Tab", { shift: true })), true);
  assert.equal(isTitleKeyBlocked(k("ArrowLeft")), false);
  assert.equal(isTitleKeyBlocked(k("ArrowUp", { menuOpen: true })), false);
  assert.equal(isTitleKeyBlocked(k("Tab", { menuOpen: true })), false);
  assert.equal(isTitleKeyBlocked(k("ArrowUp", { meta: true })), false);
});
