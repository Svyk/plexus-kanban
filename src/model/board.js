import { DONE_COLUMN, todoState } from "../shared/kanban-helpers.js";

export const BOARD_PATTERN = "[:block/uid :block/string :block/open {:block/children [:block/uid :block/string :block/order {:block/children [:block/uid :block/string :block/order :block/open {:block/children [:block/uid :block/string]}]}]}]";

const BOARD_STRING = /\{\{\s*(\[\[)?kanban(\]\])?\s*\}\}/i;

export function isBoardString(string) {
  return BOARD_STRING.test(String(string || ""));
}

const byOrder = (a, b) => (a[":block/order"] ?? 0) - (b[":block/order"] ?? 0);

export function markerOf(string) {
  const state = todoState(string);
  if (!state) return null;
  return state === DONE_COLUMN ? "DONE" : "TODO";
}

function cardFrom(raw) {
  const string = raw[":block/string"] ?? "";
  const children = raw[":block/children"] ?? [];
  const childTodo = { done: 0, total: 0 };
  for (const child of children) {
    const marker = markerOf(child[":block/string"]);
    if (!marker) continue;
    childTodo.total += 1;
    if (marker === "DONE") childTodo.done += 1;
  }
  return {
    uid: raw[":block/uid"],
    string,
    order: raw[":block/order"] ?? 0,
    open: raw[":block/open"] !== false,
    childCount: children.length,
    childTodo,
    marker: markerOf(string),
  };
}

function columnFrom(raw) {
  const cards = [...(raw[":block/children"] ?? [])].sort(byOrder).map(cardFrom);
  return {
    uid: raw[":block/uid"],
    title: raw[":block/string"] ?? "",
    order: raw[":block/order"] ?? 0,
    cards,
  };
}

export function fingerprint(model) {
  return JSON.stringify(model.columns.map((column) => [
    column.uid,
    column.order,
    column.title,
    column.cards.map((card) => [card.uid, card.order, card.string, column.uid]),
  ]));
}

export function renderKey(model) {
  return JSON.stringify([
    fingerprint(model),
    model.columns.map((column) => column.cards.map((card) => [
      card.childCount,
      card.childTodo.done,
      card.childTodo.total,
      card.open,
    ])),
  ]);
}

export function indexOfColumn(model, uid) {
  const columnIndex = model.columns.findIndex((column) => column.uid === uid);
  return columnIndex < 0 ? null : { columnIndex, column: model.columns[columnIndex] };
}

export function indexOfCard(model, uid) {
  for (let columnIndex = 0; columnIndex < model.columns.length; columnIndex += 1) {
    const column = model.columns[columnIndex];
    const cardIndex = column.cards.findIndex((card) => card.uid === uid);
    if (cardIndex >= 0) return { columnIndex, cardIndex, column, card: column.cards[cardIndex] };
  }
  return null;
}

export function boardFromPull(pull) {
  if (!pull) return null;
  const columns = [...(pull[":block/children"] ?? [])].sort(byOrder).map(columnFrom);
  const model = {
    uid: pull[":block/uid"],
    string: pull[":block/string"] ?? "",
    open: pull[":block/open"] !== false,
    columns,
    fingerprint: "",
    renderKey: "",
  };
  model.fingerprint = fingerprint(model);
  model.renderKey = renderKey(model);
  return model;
}
