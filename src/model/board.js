import { DONE_COLUMN, todoState } from "../shared/kanban-helpers.js";

export const BOARD_PATTERN = "[:block/uid :block/string :block/open {:block/children [:block/uid :block/string :block/order {:block/children [:block/uid :block/string :block/order :block/open {:block/_refs [:block/uid]} {:block/children [:block/uid :block/string]}]}]}]";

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

const DUE_CHILD = /^BT_attrDue::\s*(.+)$/;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DATE_TITLE = new RegExp(`^(${MONTHS.join("|")}) (\\d{1,2})(?:st|nd|rd|th), (\\d{4})$`);
const STATUS_BRACKET = /#\[\[task-status\/([^\]]+)\]\]/;
const STATUS_PLAIN = /#task-status\/(\S+)/;

export function dueLabel(raw) {
  const title = String(raw).trim().replace(/^\[\[/, "").replace(/\]\]$/, "");
  const hit = DATE_TITLE.exec(title);
  return hit ? `${hit[1].slice(0, 3)} ${Number(hit[2])}` : title;
}

function dueOf(children) {
  for (const child of children) {
    const hit = DUE_CHILD.exec(child[":block/string"] ?? "");
    if (hit) {
      const raw = hit[1].trim();
      return { raw, label: dueLabel(raw) };
    }
  }
  return null;
}

function statusFrom(string, statusOf) {
  if (typeof statusOf === "function") {
    const hooked = statusOf(string);
    if (hooked !== undefined) return hooked ?? null;
  }
  const hit = STATUS_BRACKET.exec(string) ?? STATUS_PLAIN.exec(string);
  return hit ? hit[1] : null;
}

function cardFrom(raw, statusOf) {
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
    childCount: children.filter((child) => !/^BT_attr\w*::/.test(child[":block/string"] ?? "")).length,
    childTodo,
    marker: markerOf(string),
    status: statusFrom(string, statusOf),
    due: dueOf(children),
    refCount: (raw[":block/_refs"] ?? []).length,
  };
}

function columnFrom(raw, statusOf) {
  const cards = [...(raw[":block/children"] ?? [])].sort(byOrder).map((card) => cardFrom(card, statusOf));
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
      card.status,
      card.due?.raw ?? null,
      card.refCount,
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

export function boardFromPull(pull, { statusOf } = {}) {
  if (!pull) return null;
  const columns = [...(pull[":block/children"] ?? [])].sort(byOrder).map((column) => columnFrom(column, statusOf));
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
