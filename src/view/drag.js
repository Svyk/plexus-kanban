export const CARD_MIME = "application/x-plexus-kanban-card";
export const COLUMN_MIME = "application/x-plexus-kanban-column";
export const ROAM_PARENTS_MIME = "roam/block-uid-list-only-parents";
export const ROAM_LIST_MIME = "roam/block-uid-list";

export const dragState = { card: null, column: null };

export function dropIndex(midpoints, position) {
  let index = 0;
  for (const midpoint of midpoints) {
    if (position > midpoint) index += 1;
    else break;
  }
  return index;
}

function parseJson(text) {
  if (!text) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && typeof value.uid === "string" && value.uid ? value : null;
  } catch {
    return null;
  }
}

export function parseDrop(getData, boardUid) {
  const own = parseJson(getData(CARD_MIME));
  if (own) return { kind: own.board === boardUid ? "move" : "foreign", uid: own.uid };
  const list = getData(ROAM_PARENTS_MIME) || getData(ROAM_LIST_MIME) || "";
  const first = String(list).split(/\r?\n/).map((part) => part.trim()).find(Boolean);
  return first ? { kind: "foreign", uid: first } : null;
}

export function parseColumnDrop(getData, boardUid) {
  const own = parseJson(getData(COLUMN_MIME));
  return own && own.board === boardUid ? { uid: own.uid } : null;
}

export function hasDragType(types, mime) {
  return Array.from(types ?? []).includes(mime);
}

export function acceptsCardDrag(types) {
  return hasDragType(types, CARD_MIME) || hasDragType(types, ROAM_PARENTS_MIME) || hasDragType(types, ROAM_LIST_MIME);
}

export function cardPayload(boardUid, uid) {
  return {
    [ROAM_LIST_MIME]: uid,
    [ROAM_PARENTS_MIME]: uid,
    "text/plain": `((${uid}))`,
    [CARD_MIME]: JSON.stringify({ board: boardUid, uid }),
  };
}

export function foreignCardString(uid, title) {
  return title ? `[[${title}]]` : `((${uid}))`;
}

export function slotOffset(rects, index, gap = 8) {
  if (!rects.length) return 0;
  if (index < rects.length) return rects[index].top - gap / 2;
  return rects[rects.length - 1].bottom + gap / 2;
}

export function attachDrag(view) {
  const { root, doc } = view;
  let cardIndicator = null;
  let columnIndicator = null;

  const clearIndicators = () => {
    cardIndicator?.remove();
    columnIndicator?.remove();
    cardIndicator = null;
    columnIndicator = null;
  };

  const ensure = (current, className) => {
    if (current) return current;
    const el = doc.createElement("div");
    el.className = className;
    return el;
  };

  const dragged = () => (dragState.card && dragState.card.board === view.boardUid ? dragState.card.uid : null);

  const onDragStart = (event) => {
    if (view.readOnly) return;
    const target = event.target;
    const card = target.closest?.(".pk-card");
    const header = target.closest?.(".pk-column-header");
    if (card && root.contains(card)) {
      const uid = card.dataset.uid;
      if (view.editor.editingUid === uid) return event.preventDefault();
      const dt = event.dataTransfer;
      for (const [type, value] of Object.entries(cardPayload(view.boardUid, uid))) dt.setData(type, value);
      dt.effectAllowed = "copyMove";
      card.classList.add("pk-dragging");
      dragState.card = { board: view.boardUid, uid };
    } else if (header && root.contains(header)) {
      const uid = header.parentElement.dataset.uid;
      if (view.editor.editingUid === uid) return event.preventDefault();
      const dt = event.dataTransfer;
      dt.setData(COLUMN_MIME, JSON.stringify({ board: view.boardUid, uid }));
      dt.effectAllowed = "move";
      header.classList.add("pk-dragging");
      dragState.column = { board: view.boardUid, uid };
    }
  };

  const columnSlot = (event) => {
    const skip = dragState.column?.uid;
    const columns = [...view.columnsEl.querySelectorAll(".pk-column")].filter((el) => el.dataset.uid !== skip);
    const rects = columns.map((el) => el.getBoundingClientRect());
    const index = dropIndex(rects.map((r) => (r.left + r.right) / 2), event.clientX);
    return { index, rects };
  };

  const cardSlot = (event, columnEl) => {
    const skip = dragged();
    const cardsEl = columnEl.querySelector(".pk-cards");
    const cards = [...cardsEl.querySelectorAll(".pk-card")].filter((el) => el.dataset.uid !== skip);
    if (columnEl.classList.contains("pk-collapsed")) return { index: cards.length, rects: [], cardsEl };
    const rects = cards.map((el) => el.getBoundingClientRect());
    const index = dropIndex(rects.map((r) => (r.top + r.bottom) / 2), event.clientY);
    return { index, rects, cardsEl };
  };

  const onDragOver = (event) => {
    if (view.readOnly) return;
    const types = event.dataTransfer?.types;
    if (hasDragType(types, COLUMN_MIME)) {
      if (!view.columnsEl.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      const { index, rects } = columnSlot(event);
      columnIndicator = ensure(columnIndicator, "pk-column-drop-indicator");
      const base = view.columnsEl.getBoundingClientRect();
      const x = rects.length ? slotOffset(rects.map((r) => ({ top: r.left, bottom: r.right })), index, 12) : 0;
      columnIndicator.style.left = `${x - base.left + (view.columnsEl.scrollLeft || 0)}px`;
      if (columnIndicator.parentNode !== view.columnsEl) view.columnsEl.append(columnIndicator);
      return;
    }
    if (!acceptsCardDrag(types)) return;
    const columnEl = event.target.closest?.(".pk-column");
    if (!columnEl || !root.contains(columnEl)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = hasDragType(types, CARD_MIME) && dragged() ? "move" : "copy";
    const { index, rects, cardsEl } = cardSlot(event, columnEl);
    cardIndicator = ensure(cardIndicator, "pk-drop-indicator");
    const base = cardsEl.getBoundingClientRect();
    cardIndicator.style.top = `${slotOffset(rects, index) - base.top}px`;
    if (cardIndicator.parentNode !== cardsEl) cardsEl.append(cardIndicator);
  };

  const onDragLeave = (event) => {
    const next = event.relatedTarget;
    if (!next || !root.contains(next)) clearIndicators();
  };

  const onDrop = (event) => {
    if (view.readOnly) return;
    const getData = (type) => event.dataTransfer.getData(type);
    const types = event.dataTransfer?.types;
    if (hasDragType(types, COLUMN_MIME)) {
      if (!view.columnsEl.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      const column = parseColumnDrop(getData, view.boardUid);
      const { index } = columnSlot(event);
      clearIndicators();
      if (column) view.dropColumn(column.uid, index);
      return;
    }
    const columnEl = event.target.closest?.(".pk-column");
    if (!columnEl || !root.contains(columnEl)) return;
    const payload = parseDrop(getData, view.boardUid);
    if (!payload) return;
    event.preventDefault();
    event.stopPropagation();
    const { index } = cardSlot(event, columnEl);
    clearIndicators();
    view.dropCard(payload, columnEl.dataset.uid, index);
  };

  const onDragEnd = () => {
    clearIndicators();
    for (const el of root.querySelectorAll(".pk-dragging")) el.classList.remove("pk-dragging");
    dragState.card = null;
    dragState.column = null;
  };

  root.addEventListener("dragstart", onDragStart);
  root.addEventListener("dragover", onDragOver);
  root.addEventListener("dragleave", onDragLeave);
  root.addEventListener("drop", onDrop);
  root.addEventListener("dragend", onDragEnd);

  return () => {
    root.removeEventListener("dragstart", onDragStart);
    root.removeEventListener("dragover", onDragOver);
    root.removeEventListener("dragleave", onDragLeave);
    root.removeEventListener("drop", onDrop);
    root.removeEventListener("dragend", onDragEnd);
    clearIndicators();
  };
}
