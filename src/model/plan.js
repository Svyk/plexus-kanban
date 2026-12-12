import { fingerprint, indexOfCard, indexOfColumn, markerOf, renderKey } from "./board.js";

const clamp = (value, min, max) => Math.min(Math.max(Number.isFinite(value) ? Math.trunc(value) : max, min), max);

function cloneModel(model) {
  return {
    ...model,
    columns: model.columns.map((column) => ({
      ...column,
      cards: column.cards.map((card) => ({ ...card, childTodo: { ...card.childTodo } })),
    })),
  };
}

function renumber(list) {
  list.forEach((item, index) => { item.order = index; });
}

function finish(model) {
  model.fingerprint = fingerprint(model);
  model.renderKey = renderKey(model);
  return model;
}

export function planMoveCard(model, cardUid, toColumnUid, finalIndex) {
  const from = indexOfCard(model, cardUid);
  const to = indexOfColumn(model, toColumnUid);
  if (!from || !to) return null;
  const same = from.column.uid === to.column.uid;
  const index = clamp(finalIndex, 0, same ? to.column.cards.length - 1 : to.column.cards.length);
  if (same && index === from.cardIndex) return null;
  const order = same && index >= from.cardIndex ? index + 1 : index;
  return {
    writes: [{ op: "move", uid: cardUid, parent: toColumnUid, order }],
    apply(current) {
      const next = cloneModel(current);
      const source = indexOfCard(next, cardUid);
      const target = indexOfColumn(next, toColumnUid);
      const [card] = source.column.cards.splice(source.cardIndex, 1);
      target.column.cards.splice(index, 0, card);
      renumber(source.column.cards);
      renumber(target.column.cards);
      return finish(next);
    },
  };
}

export function planMoveColumn(model, columnUid, finalIndex) {
  const from = indexOfColumn(model, columnUid);
  if (!from) return null;
  const index = clamp(finalIndex, 0, model.columns.length - 1);
  if (index === from.columnIndex) return null;
  const order = index >= from.columnIndex ? index + 1 : index;
  return {
    writes: [{ op: "move", uid: columnUid, parent: model.uid, order }],
    apply(current) {
      const next = cloneModel(current);
      const [column] = next.columns.splice(from.columnIndex, 1);
      next.columns.splice(index, 0, column);
      renumber(next.columns);
      return finish(next);
    },
  };
}

export function planAddCard(model, columnUid, finalIndex, string = "", uid) {
  const target = indexOfColumn(model, columnUid);
  if (!target || !uid) return null;
  const index = clamp(finalIndex, 0, target.column.cards.length);
  return {
    writes: [{ op: "create", uid, parent: columnUid, order: index, string }],
    apply(current) {
      const next = cloneModel(current);
      const column = indexOfColumn(next, columnUid).column;
      column.cards.splice(index, 0, {
        uid,
        string,
        order: index,
        open: true,
        childCount: 0,
        childTodo: { done: 0, total: 0 },
        marker: markerOf(string),
        status: null,
        due: null,
        refCount: 0,
      });
      renumber(column.cards);
      return finish(next);
    },
  };
}

export function planAddColumn(model, finalIndex, title = "", uid) {
  if (!uid) return null;
  const index = clamp(finalIndex, 0, model.columns.length);
  return {
    writes: [{ op: "create", uid, parent: model.uid, order: index, string: title }],
    apply(current) {
      const next = cloneModel(current);
      next.columns.splice(index, 0, { uid, title, order: index, cards: [] });
      renumber(next.columns);
      return finish(next);
    },
  };
}

export function planAddColumns(model, titles, uids) {
  const clean = (titles ?? []).map((title) => String(title ?? "").replace(/\s*[\r\n]+\s*/g, " ").trim());
  if (!clean.length || !Array.isArray(uids) || uids.length !== clean.length || uids.some((uid) => !uid)) return null;
  return {
    writes: [{ op: "markdown", parent: model.uid, order: "last", markdown: clean.map((title) => `- ${title}`).join("\n"), uids }],
    apply(current) {
      const next = cloneModel(current);
      clean.forEach((title, i) => next.columns.push({ uid: uids[i], title, order: next.columns.length, cards: [] }));
      return finish(next);
    },
  };
}
