/* Plexus Kanban v0.1.0 | MIT | generated; edit src/ */

// src/lifecycle.js
function isPromiseLike(value) {
  return value != null && typeof value.then === "function";
}
async function callSafely(disposer) {
  const result = disposer();
  if (isPromiseLike(result)) await result;
}
function createLifecycle() {
  let disposed = false;
  const disposers = [];
  const add = (disposer) => {
    if (typeof disposer !== "function") throw new TypeError("A disposer must be a function");
    if (disposed) {
      void callSafely(disposer).catch((error) => console.error("[plexus-kanban] Late cleanup failed", error));
      return disposer;
    }
    disposers.push(disposer);
    return disposer;
  };
  return {
    get disposed() {
      return disposed;
    },
    add,
    async command(commandApi, config) {
      if (!commandApi?.addCommand || !commandApi?.removeCommand) {
        throw new TypeError("A command API with addCommand/removeCommand is required");
      }
      await commandApi.addCommand(config);
      add(() => commandApi.removeCommand({ label: config.label }));
    },
    event(target, type, listener, options) {
      target.addEventListener(type, listener, options);
      add(() => target.removeEventListener(type, listener, options));
      return listener;
    },
    interval(callback, delay, ...args) {
      const id = globalThis.setInterval(callback, delay, ...args);
      add(() => globalThis.clearInterval(id));
      return id;
    },
    timeout(callback, delay, ...args) {
      const id = globalThis.setTimeout(callback, delay, ...args);
      add(() => globalThis.clearTimeout(id));
      return id;
    },
    observer(observer, target, options) {
      observer.observe(target, options);
      add(() => observer.disconnect());
      return observer;
    },
    node(node, parent = globalThis.document?.body) {
      if (!parent) throw new Error("A parent node is required outside the browser");
      parent.append(node);
      add(() => node.remove());
      return node;
    },
    pullWatch(dataApi, pattern, entity, callback) {
      if (!dataApi?.addPullWatch || !dataApi?.removePullWatch) {
        throw new TypeError("A Roam data API with addPullWatch/removePullWatch is required");
      }
      dataApi.addPullWatch(pattern, entity, callback);
      add(() => dataApi.removePullWatch(pattern, entity, callback));
      return callback;
    },
    async settingsPanel(extensionAPI, config) {
      await extensionAPI.settings.panel.create(config);
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      const errors = [];
      for (const disposer of disposers.splice(0).reverse()) {
        try {
          await callSafely(disposer);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, "One or more extension cleanups failed");
    }
  };
}

// src/shared/kanban-helpers.js
var TODO_FIELD = "To do";
var DONE_COLUMN = "Done";
var MARK = /\{\{\[\[(TODO|DONE)\]\]\}\}/;
function todoState(string) {
  const hit = MARK.exec(String(string || ""));
  if (!hit) return "";
  return hit[1] === "DONE" ? DONE_COLUMN : TODO_FIELD;
}

// src/model/board.js
var BOARD_PATTERN = "[:block/uid :block/string :block/open {:block/children [:block/uid :block/string :block/order {:block/children [:block/uid :block/string :block/order :block/open {:block/children [:block/uid :block/string]}]}]}]";
var BOARD_STRING = /\{\{\s*(\[\[)?kanban(\]\])?\s*\}\}/i;
function isBoardString(string) {
  return BOARD_STRING.test(String(string || ""));
}
var byOrder = (a, b) => (a[":block/order"] ?? 0) - (b[":block/order"] ?? 0);
function markerOf(string) {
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
    marker: markerOf(string)
  };
}
function columnFrom(raw) {
  const cards = [...raw[":block/children"] ?? []].sort(byOrder).map(cardFrom);
  return {
    uid: raw[":block/uid"],
    title: raw[":block/string"] ?? "",
    order: raw[":block/order"] ?? 0,
    cards
  };
}
function fingerprint(model) {
  return JSON.stringify(model.columns.map((column) => [
    column.uid,
    column.order,
    column.title,
    column.cards.map((card) => [card.uid, card.order, card.string, column.uid])
  ]));
}
function renderKey(model) {
  return JSON.stringify([
    fingerprint(model),
    model.columns.map((column) => column.cards.map((card) => [
      card.childCount,
      card.childTodo.done,
      card.childTodo.total,
      card.open
    ]))
  ]);
}
function indexOfColumn(model, uid) {
  const columnIndex = model.columns.findIndex((column) => column.uid === uid);
  return columnIndex < 0 ? null : { columnIndex, column: model.columns[columnIndex] };
}
function indexOfCard(model, uid) {
  for (let columnIndex = 0; columnIndex < model.columns.length; columnIndex += 1) {
    const column = model.columns[columnIndex];
    const cardIndex = column.cards.findIndex((card) => card.uid === uid);
    if (cardIndex >= 0) return { columnIndex, cardIndex, column, card: column.cards[cardIndex] };
  }
  return null;
}
function boardFromPull(pull) {
  if (!pull) return null;
  const columns = [...pull[":block/children"] ?? []].sort(byOrder).map(columnFrom);
  const model = {
    uid: pull[":block/uid"],
    string: pull[":block/string"] ?? "",
    open: pull[":block/open"] !== false,
    columns,
    fingerprint: "",
    renderKey: ""
  };
  model.fingerprint = fingerprint(model);
  model.renderKey = renderKey(model);
  return model;
}

// src/view/drag.js
var CARD_MIME = "application/x-plexus-kanban-card";
var COLUMN_MIME = "application/x-plexus-kanban-column";
var ROAM_PARENTS_MIME = "roam/block-uid-list-only-parents";
var ROAM_LIST_MIME = "roam/block-uid-list";
var dragState = { card: null, column: null };
function dropIndex(midpoints, position) {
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
function parseDrop(getData, boardUid) {
  const own = parseJson(getData(CARD_MIME));
  if (own) return { kind: own.board === boardUid ? "move" : "foreign", uid: own.uid };
  const list = getData(ROAM_PARENTS_MIME) || getData(ROAM_LIST_MIME) || "";
  const first = String(list).split(/\r?\n/).map((part) => part.trim()).find(Boolean);
  return first ? { kind: "foreign", uid: first } : null;
}
function parseColumnDrop(getData, boardUid) {
  const own = parseJson(getData(COLUMN_MIME));
  return own && own.board === boardUid ? { uid: own.uid } : null;
}
function hasDragType(types, mime) {
  return Array.from(types ?? []).includes(mime);
}
function acceptsCardDrag(types) {
  return hasDragType(types, CARD_MIME) || hasDragType(types, ROAM_PARENTS_MIME) || hasDragType(types, ROAM_LIST_MIME);
}
function cardPayload(boardUid, uid) {
  return {
    [ROAM_LIST_MIME]: uid,
    [ROAM_PARENTS_MIME]: uid,
    "text/plain": `((${uid}))`,
    [CARD_MIME]: JSON.stringify({ board: boardUid, uid })
  };
}
function foreignCardString(uid, title) {
  return title ? `[[${title}]]` : `((${uid}))`;
}
function slotOffset(rects, index, gap = 8) {
  if (!rects.length) return 0;
  if (index < rects.length) return rects[index].top - gap / 2;
  return rects[rects.length - 1].bottom + gap / 2;
}
function attachDrag(view) {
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
  const dragged = () => dragState.card && dragState.card.board === view.boardUid ? dragState.card.uid : null;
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
      const { index: index2, rects: rects2 } = columnSlot(event);
      columnIndicator = ensure(columnIndicator, "pk-column-drop-indicator");
      const base2 = view.columnsEl.getBoundingClientRect();
      const x = rects2.length ? slotOffset(rects2.map((r) => ({ top: r.left, bottom: r.right })), index2, 12) : 0;
      columnIndicator.style.left = `${x - base2.left + (view.columnsEl.scrollLeft || 0)}px`;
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
      const { index: index2 } = columnSlot(event);
      clearIndicators();
      if (column) view.dropColumn(column.uid, index2);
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

// src/view/editor.js
var NO_EDITOR_SELECTOR = "a, .rm-page-ref, .rm-block-ref, .rm-tag, input, button, .rm-xparser-default-alias, [data-link-uid]";
var MENU_SELECTOR = ".rm-autocomplete__results";
function shouldInterceptEnter({ key, shift, alt, meta, ctrl, composing, menuOpen }) {
  return key === "Enter" && !shift && !alt && !meta && !ctrl && !composing && !menuOpen;
}
function clickOpensEditor(targetChain) {
  for (const el of targetChain ?? []) {
    if (typeof el?.matches === "function" && el.matches(NO_EDITOR_SELECTOR)) return false;
  }
  return true;
}
function adjacentRowIndex(rowIndex, count) {
  if (count <= 0) return -1;
  return Math.min(Math.max(rowIndex, 0), count - 1);
}
function isTitleKeyBlocked({ key, shift, alt, meta, ctrl, menuOpen }) {
  if (menuOpen || alt || meta || ctrl) return false;
  if (key === "Tab") return true;
  return !shift && (key === "ArrowUp" || key === "ArrowDown");
}
function chainOf(target, stop) {
  const chain = [];
  for (let node = target; node && node.nodeType === 1; node = node.parentElement) {
    chain.push(node);
    if (node === stop) break;
  }
  return chain;
}
var frame = (win) => new Promise((resolve) => win.requestAnimationFrame ? win.requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16));
var sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function waitQuiet(win, host, { idle = 120, cap = 900 } = {}) {
  return new Promise((resolve) => {
    const Observer = win.MutationObserver ?? globalThis.MutationObserver;
    let idleTimer = null;
    let observer = null;
    const done = () => {
      clearTimeout(idleTimer);
      clearTimeout(capTimer);
      observer?.disconnect();
      resolve();
    };
    const capTimer = setTimeout(done, cap);
    if (Observer) {
      observer = new Observer(() => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(done, idle);
      });
      observer.observe(host, { childList: true, subtree: true, attributes: true });
    }
    idleTimer = setTimeout(done, idle);
  });
}
var Editor = class {
  constructor(view) {
    this.view = view;
    this.current = null;
  }
  get editingUid() {
    return this.current ? this.current.uid : null;
  }
  isEditing(uid) {
    return this.current?.uid === uid;
  }
  menuOpen() {
    return Boolean(this.view.doc.querySelector(MENU_SELECTOR));
  }
  open(kind, uid, { select = false } = {}) {
    const view = this.view;
    if (view.readOnly) return false;
    if (this.current) {
      if (this.current.uid === uid) return true;
      this.abort();
    }
    const entry = kind === "card" ? view.cards.get(uid) : view.columns.get(uid);
    if (!entry) return false;
    const doc = view.doc;
    const readEl = kind === "card" ? entry.body : entry.title;
    const host = doc.createElement("div");
    host.className = "pk-editor";
    readEl.after(host);
    readEl.hidden = true;
    const draggableEl = kind === "card" ? entry.el : entry.header;
    draggableEl.draggable = false;
    const cur = { kind, uid, host, readEl, draggableEl, lastKey: null, select, closing: null, dead: false };
    this.current = cur;
    cur.onKeydown = (event) => this.onKeydown(cur, event);
    cur.onFocusOut = () => this.onFocusOut(cur);
    host.addEventListener("keydown", cur.onKeydown, true);
    host.addEventListener("focusout", cur.onFocusOut);
    view.api.ui.components.renderBlock({ uid, el: host, open: false, "open?": false });
    waitQuiet(doc.defaultView ?? globalThis, host).then(() => {
      if (cur.dead) return;
      const input = host.querySelector(".rm-block__input");
      if (!input) return;
      const win = doc.defaultView ?? globalThis;
      const Mouse = win.MouseEvent ?? globalThis.MouseEvent;
      for (const type of ["mousedown", "mouseup", "click"]) {
        input.dispatchEvent(new Mouse(type, { bubbles: true, cancelable: true, view: win }));
      }
    });
    return true;
  }
  finish(cur) {
    if (cur.dead) return;
    cur.dead = true;
    const view = this.view;
    cur.host.removeEventListener("keydown", cur.onKeydown, true);
    cur.host.removeEventListener("focusout", cur.onFocusOut);
    try {
      view.api.ui.components.unmountNode({ el: cur.host });
    } finally {
      cur.host.remove();
      cur.readEl.hidden = false;
      if (this.current === cur) this.current = null;
      cur.draggableEl.draggable = !view.readOnly;
    }
    const model = view.session?.model;
    if (model) view.update(model);
    if (!view.disposed && (cur.select || cur.lastKey === "Escape")) view.select(cur.uid);
  }
  abort() {
    const cur = this.current;
    if (cur) this.finish(cur);
  }
  close({ select } = {}) {
    const cur = this.current;
    if (!cur) return Promise.resolve();
    if (select) cur.select = true;
    const active = this.view.doc.activeElement;
    if (active && cur.host.contains(active) && typeof active.blur === "function") active.blur();
    if (cur.closing) return cur.closing;
    cur.closing = this.settle(cur).finally(() => {
      cur.closing = null;
    });
    return cur.closing;
  }
  async settle(cur) {
    const win = this.view.doc.defaultView ?? globalThis;
    await frame(win);
    await sleep(150);
    if (cur.dead) return;
    const active = this.view.doc.activeElement;
    if (active && cur.host.contains(active)) return;
    if (this.menuOpen()) return;
    this.finish(cur);
  }
  onFocusOut(cur) {
    if (cur.dead || cur.closing) return;
    cur.closing = this.settle(cur).finally(() => {
      cur.closing = null;
    });
  }
  onKeydown(cur, event) {
    cur.lastKey = event.key;
    const view = this.view;
    const menuOpen = this.menuOpen();
    const stop = () => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const mods = {
      key: event.key,
      shift: event.shiftKey,
      alt: event.altKey,
      meta: event.metaKey,
      ctrl: event.ctrlKey,
      composing: event.isComposing,
      menuOpen
    };
    if (event.key === "Escape" && !menuOpen && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
      stop();
      this.close({ select: cur.kind === "card" });
      return;
    }
    if (shouldInterceptEnter(mods)) {
      stop();
      if (cur.kind === "title") {
        this.close();
        return;
      }
      const spot = view.locateCard(cur.uid);
      this.close().then(() => spot ? view.addCardAt(spot.column.uid, spot.rowIndex + 1) : null);
      return;
    }
    if (cur.kind === "title") {
      if (isTitleKeyBlocked(mods)) stop();
      return;
    }
    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !event.altKey) {
      const primary = view.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!primary) return;
      const spot = view.locateCard(cur.uid);
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      const adjacent = spot ? view.model().columns[spot.columnIndex + delta] : null;
      if (!adjacent) return;
      if (event.shiftKey) {
        stop();
        this.close().then(() => view.moveCard(cur.uid, adjacent.uid, adjacent.cards.length)).then(() => view.openWhenReady("card", cur.uid));
        return;
      }
      const target = adjacent.cards[adjacentRowIndex(spot.rowIndex, adjacent.cards.length)];
      if (!target) return;
      stop();
      this.close().then(() => view.openWhenReady("card", target.uid));
    }
  }
};

// src/view/keys.js
var ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
var LETTER_ARROWS = { KeyH: "left", KeyL: "right", KeyK: "up", KeyJ: "down" };
var dirValue = (dir) => dir === "left" || dir === "up" ? -1 : 1;
function directionOf(event) {
  if (ARROWS[event.key]) return { dir: ARROWS[event.key], letter: false };
  if (LETTER_ARROWS[event.code]) return { dir: LETTER_ARROWS[event.code], letter: true };
  return null;
}
function keyAction(event, ctx = {}) {
  if (event.metaKey || event.ctrlKey || event.isComposing) return null;
  const { shiftKey: shift, altKey: alt } = event;
  const mode = ctx.mode === "header" ? "header" : "card";
  if (event.key === "Escape") return { type: "clear" };
  if (event.key === "Enter" && !shift && !alt) return { type: mode === "header" ? "edit-title" : "edit" };
  if (event.code === "KeyC" && !shift && !alt) return { type: "add-column" };
  const direction = directionOf(event);
  if (mode === "header") {
    if (!direction) return null;
    const { dir: dir2, letter: letter2 } = direction;
    if (!letter2 && alt && shift && (dir2 === "left" || dir2 === "right")) {
      return { type: "move-column", delta: dirValue(dir2) };
    }
    if (alt || shift) return null;
    if (dir2 === "down") return { type: "select-first-card" };
    if (dir2 === "left" || dir2 === "right") return { type: "select-adjacent", delta: dirValue(dir2) };
    return null;
  }
  if (event.code === "KeyN" && !alt) return { type: "add-card", where: shift ? "top" : "below" };
  if (!direction) return null;
  const { dir, letter } = direction;
  if (letter) {
    if (shift || alt) return null;
    return dir === "up" || dir === "down" ? { type: "select-card", delta: dirValue(dir) } : { type: "select-adjacent", delta: dirValue(dir) };
  }
  if (!shift && !alt) {
    return dir === "up" || dir === "down" ? { type: "select-card", delta: dirValue(dir) } : { type: "select-adjacent", delta: dirValue(dir) };
  }
  if (shift && !alt) {
    return dir === "up" || dir === "down" ? { type: "move-card", delta: dirValue(dir) } : { type: "move-card-column", delta: dirValue(dir) };
  }
  if (shift && alt && (dir === "up" || dir === "down")) {
    return { type: "move-card-edge", edge: dir === "up" ? "top" : "bottom" };
  }
  return null;
}

// src/view.js
var STOP_EVENTS = ["mousedown", "mouseup", "click", "pointerdown", "pointerup", "dblclick"];
var TOAST_MS = 4e3;
var PENDING_MS = 3e3;
var BoardView = class {
  constructor({ nativeBoard, model, surface = "main", api = globalThis.roamAlphaAPI, session = null, readOnly } = {}) {
    this.api = api;
    this.nativeBoard = nativeBoard;
    this.session = session;
    this.surface = surface;
    this.readOnly = readOnly ?? (surface === "preview" || !session);
    const doc = nativeBoard.ownerDocument;
    this.doc = doc;
    this.boardUid = model?.uid ?? session?.uid ?? null;
    this.isMac = /Mac|iPhone|iPad/.test(doc.defaultView?.navigator?.platform ?? "");
    this.columns = /* @__PURE__ */ new Map();
    this.cards = /* @__PURE__ */ new Map();
    this.selectedUid = null;
    this.pending = null;
    this.toastTimer = null;
    this.disposed = false;
    this.cleanups = [];
    this.editor = new Editor(this);
    this.root = doc.createElement("div");
    this.root.className = "pk-root";
    this.root.dataset.surface = surface;
    this.columnsEl = doc.createElement("div");
    this.columnsEl.className = "pk-columns";
    this.toastEl = doc.createElement("div");
    this.toastEl.className = "pk-toast";
    this.toastEl.hidden = true;
    this.root.append(this.columnsEl, this.toastEl);
    this.addColumnButton = null;
    if (!this.readOnly) {
      this.addColumnButton = doc.createElement("button");
      this.addColumnButton.className = "pk-add-column";
      this.addColumnButton.type = "button";
      this.addColumnButton.textContent = "+ Column";
      this.addColumnButton.addEventListener("click", () => this.addColumnAt(this.model().columns.length));
      this.columnsEl.append(this.addColumnButton);
    }
    this.listen(this.root, "click", (event) => this.onClick(event));
    for (const type of STOP_EVENTS) this.listen(this.root, type, (event) => event.stopPropagation());
    if (!this.readOnly) {
      this.listen(this.root, "keydown", (event) => this.onKeydown(event));
      this.listen(this.root, "focusin", (event) => this.onFocusIn(event));
      this.listen(this.root, "focusout", (event) => this.onFocusOut(event));
      this.cleanups.push(attachDrag(this));
    }
    if (typeof session?.on === "function") {
      const off = session.on("toast", ({ message } = {}) => this.toast(message));
      if (typeof off === "function") this.cleanups.push(off);
    }
    nativeBoard.after(this.root);
    if (model) this.update(model);
  }
  listen(el, type, handler) {
    el.addEventListener(type, handler);
    this.cleanups.push(() => el.removeEventListener(type, handler));
  }
  model() {
    return this.session?.model ?? { columns: [] };
  }
  render(host, string) {
    this.api.ui.components.renderString({ string, el: host });
  }
  unmount(host) {
    this.api.ui.components.unmountNode({ el: host });
  }
  toast(message) {
    if (this.disposed || !message) return;
    clearTimeout(this.toastTimer);
    this.toastEl.textContent = String(message);
    this.toastEl.hidden = false;
    this.toastTimer = setTimeout(() => {
      this.toastEl.hidden = true;
      this.toastEl.textContent = "";
      this.toastTimer = null;
    }, TOAST_MS);
  }
  makeColumn(column) {
    const doc = this.doc;
    const el = doc.createElement("div");
    el.className = "pk-column";
    el.dataset.uid = column.uid;
    const header = doc.createElement("div");
    header.className = "pk-column-header";
    header.tabIndex = -1;
    header.draggable = !this.readOnly;
    const title = doc.createElement("div");
    title.className = "pk-column-title";
    const count = doc.createElement("div");
    count.className = "pk-column-count";
    header.append(title, count);
    const cardsEl = doc.createElement("div");
    cardsEl.className = "pk-cards";
    el.append(header, cardsEl);
    let add = null;
    if (!this.readOnly) {
      add = doc.createElement("button");
      add.className = "pk-add-card";
      add.type = "button";
      add.textContent = "+ Add card";
      add.addEventListener("click", () => {
        const spot = this.locateColumn(column.uid);
        if (spot) this.addCardAt(column.uid, spot.column.cards.length);
      });
      el.append(add);
    }
    const entry = { el, header, title, count, cardsEl, add, string: null };
    this.columns.set(column.uid, entry);
    return entry;
  }
  makeCard(card) {
    const doc = this.doc;
    const el = doc.createElement("div");
    el.className = "pk-card";
    el.dataset.uid = card.uid;
    el.tabIndex = -1;
    el.draggable = !this.readOnly;
    const body = doc.createElement("div");
    body.className = "pk-card-body";
    el.append(body);
    const entry = { el, body, string: null };
    this.cards.set(card.uid, entry);
    return entry;
  }
  locateColumn(uid) {
    const columns = this.model().columns;
    const columnIndex = columns.findIndex((column) => column.uid === uid);
    return columnIndex < 0 ? null : { column: columns[columnIndex], columnIndex };
  }
  locateCard(uid) {
    const columns = this.model().columns;
    for (let columnIndex = 0; columnIndex < columns.length; columnIndex += 1) {
      const rowIndex = columns[columnIndex].cards.findIndex((card) => card.uid === uid);
      if (rowIndex >= 0) return { column: columns[columnIndex], columnIndex, rowIndex, card: columns[columnIndex].cards[rowIndex] };
    }
    return null;
  }
  place(parent, els, tail) {
    for (let i = els.length - 1; i >= 0; i -= 1) {
      const el = els[i];
      if (el.parentNode === parent && this.editor.isEditing(el.dataset.uid)) continue;
      const ref = els[i + 1] ?? tail;
      if (el.parentNode === parent && el.nextSibling === ref) continue;
      parent.insertBefore(el, ref);
    }
  }
  update(model) {
    if (this.disposed) return;
    if (model.uid) this.boardUid = model.uid;
    const liveColumns = new Set(model.columns.map((column) => column.uid));
    const liveCards = /* @__PURE__ */ new Set();
    for (const column of model.columns) for (const card of column.cards) liveCards.add(card.uid);
    if (this.editor.editingUid && !liveCards.has(this.editor.editingUid) && !liveColumns.has(this.editor.editingUid)) {
      this.editor.abort();
    }
    for (const [uid, entry] of [...this.cards]) {
      if (liveCards.has(uid)) continue;
      this.unmount(entry.body);
      entry.el.remove();
      this.cards.delete(uid);
      if (this.selectedUid === uid) this.selectedUid = null;
    }
    for (const [uid, entry] of [...this.columns]) {
      if (liveColumns.has(uid)) continue;
      this.unmount(entry.title);
      entry.el.remove();
      this.columns.delete(uid);
      if (this.selectedUid === uid) this.selectedUid = null;
    }
    const columnEls = [];
    for (const column of model.columns) {
      const entry = this.columns.get(column.uid) ?? this.makeColumn(column);
      columnEls.push(entry.el);
      if (entry.string !== column.title && !this.editor.isEditing(column.uid)) {
        if (entry.string !== null) this.unmount(entry.title);
        entry.title.textContent = "";
        this.render(entry.title, column.title);
        entry.string = column.title;
      }
      entry.count.textContent = String(column.cards.length);
      const cardEls = [];
      for (const card of column.cards) {
        const cardEntry = this.cards.get(card.uid) ?? this.makeCard(card);
        if (cardEntry.string !== card.string && !this.editor.isEditing(card.uid)) {
          if (cardEntry.string !== null) this.unmount(cardEntry.body);
          cardEntry.body.textContent = "";
          this.render(cardEntry.body, card.string);
          cardEntry.string = card.string;
        }
        cardEls.push(cardEntry.el);
      }
      this.place(entry.cardsEl, cardEls, null);
    }
    this.place(this.columnsEl, columnEls, this.addColumnButton);
    this.flushPending();
    this.refocus();
  }
  refocus() {
    if (!this.selectedUid || this.editor.current) return;
    const el = this.selectableEl(this.selectedUid);
    if (!el) return;
    const active = this.doc.activeElement;
    if (active === el) return;
    if (active && active !== this.doc.body) return;
    el.focus({ preventScroll: true });
  }
  selectableEl(uid) {
    return this.cards.get(uid)?.el ?? this.columns.get(uid)?.header ?? null;
  }
  select(uid) {
    const el = this.selectableEl(uid);
    if (!el) return;
    this.selectedUid = uid;
    el.focus({ preventScroll: true });
  }
  clearSelection() {
    const el = this.selectedUid ? this.selectableEl(this.selectedUid) : null;
    this.selectedUid = null;
    if (el && this.doc.activeElement === el) el.blur();
  }
  openWhenReady(kind, uid, opts) {
    const exists = kind === "card" ? this.cards.has(uid) : this.columns.has(uid);
    if (exists) {
      this.pending = null;
      this.editor.open(kind, uid, opts);
      return;
    }
    this.pending = { kind, uid, opts, expires: Date.now() + PENDING_MS };
  }
  flushPending() {
    const pending = this.pending;
    if (!pending) return;
    if (Date.now() > pending.expires) {
      this.pending = null;
      return;
    }
    const exists = pending.kind === "card" ? this.cards.has(pending.uid) : this.columns.has(pending.uid);
    if (!exists) return;
    this.pending = null;
    this.editor.open(pending.kind, pending.uid, pending.opts);
  }
  async addCardAt(columnUid, index, string = "") {
    if (this.readOnly || !this.session) return null;
    const result = await this.session.addCard(columnUid, index, string);
    if (result?.ok && result.uid && !string) this.openWhenReady("card", result.uid);
    return result;
  }
  async addColumnAt(index) {
    if (this.readOnly || !this.session) return null;
    const result = await this.session.addColumn(index, "");
    if (result?.ok && result.uid) this.openWhenReady("title", result.uid);
    return result;
  }
  async moveCard(uid, columnUid, index) {
    if (this.readOnly || !this.session) return null;
    return this.session.move(uid, columnUid, index);
  }
  async dropColumn(uid, index) {
    if (this.readOnly || !this.session) return null;
    return this.session.moveColumn(uid, index);
  }
  async dropCard(payload, columnUid, index) {
    if (this.readOnly || !this.session) return null;
    if (payload.kind === "move") return this.session.move(payload.uid, columnUid, index);
    let title = null;
    try {
      title = this.api.data.pull("[:node/title]", [":block/uid", payload.uid])?.[":node/title"] ?? null;
    } catch {
      title = null;
    }
    return this.session.addCard(columnUid, index, foreignCardString(payload.uid, title));
  }
  onClick(event) {
    if (this.readOnly || this.disposed) return;
    const target = event.target;
    if (!target?.closest || target.closest(".pk-editor")) return;
    const card = target.closest(".pk-card");
    if (card && this.root.contains(card)) {
      if (!clickOpensEditor(chainOf(target, card))) return;
      this.editor.open("card", card.dataset.uid);
      return;
    }
    const title = target.closest(".pk-column-title");
    if (title && this.root.contains(title)) {
      if (!clickOpensEditor(chainOf(target, title))) return;
      this.editor.open("title", title.parentElement.parentElement.dataset.uid);
    }
  }
  onFocusIn(event) {
    const el = event.target;
    if (el?.classList?.contains("pk-card")) this.selectedUid = el.dataset.uid;
    else if (el?.classList?.contains("pk-column-header")) this.selectedUid = el.parentElement.dataset.uid;
  }
  onFocusOut(event) {
    const next = event.relatedTarget;
    if (next && !this.root.contains(next)) {
      const el = event.target;
      if (el === this.selectableEl(this.selectedUid)) this.selectedUid = null;
    }
  }
  onKeydown(event) {
    const el = event.target;
    if (!el?.classList || !this.root.contains(el)) return;
    const isCard = el.classList.contains("pk-card");
    const isHeader = el.classList.contains("pk-column-header");
    if (!isCard && !isHeader) return;
    const action = keyAction(event, { mode: isHeader ? "header" : "card" });
    if (!action) return;
    const uid = isCard ? el.dataset.uid : el.parentElement.dataset.uid;
    if (this.run(action, uid, isHeader)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  run(action, uid, isHeader) {
    const model = this.model();
    if (action.type === "clear") {
      this.clearSelection();
      return true;
    }
    if (isHeader) return this.runHeader(action, uid, model);
    const spot = this.locateCard(uid);
    if (!spot) return false;
    const { column, columnIndex, rowIndex } = spot;
    switch (action.type) {
      case "select-card": {
        const next = column.cards[rowIndex + action.delta];
        if (next) this.select(next.uid);
        else if (action.delta < 0) this.select(column.uid);
        return true;
      }
      case "select-adjacent": {
        const adjacent = model.columns[columnIndex + action.delta];
        if (!adjacent) return true;
        const target = adjacent.cards[Math.min(rowIndex, adjacent.cards.length - 1)];
        this.select(target ? target.uid : adjacent.uid);
        return true;
      }
      case "edit":
        this.editor.open("card", uid);
        return true;
      case "move-card-column": {
        const adjacent = model.columns[columnIndex + action.delta];
        if (adjacent) this.moveCard(uid, adjacent.uid, adjacent.cards.length);
        return true;
      }
      case "move-card": {
        const to = rowIndex + action.delta;
        if (to >= 0 && to < column.cards.length) this.moveCard(uid, column.uid, to);
        return true;
      }
      case "move-card-edge": {
        const to = action.edge === "top" ? 0 : column.cards.length - 1;
        if (to !== rowIndex) this.moveCard(uid, column.uid, to);
        return true;
      }
      case "add-card":
        this.addCardAt(column.uid, action.where === "top" ? 0 : rowIndex + 1);
        return true;
      case "add-column":
        this.addColumnAt(columnIndex + 1);
        return true;
      default:
        return false;
    }
  }
  runHeader(action, uid, model) {
    const spot = this.locateColumn(uid);
    if (!spot) return false;
    const { column, columnIndex } = spot;
    switch (action.type) {
      case "edit-title":
        this.editor.open("title", uid);
        return true;
      case "move-column": {
        const to = columnIndex + action.delta;
        if (to >= 0 && to < model.columns.length && this.session) this.session.moveColumn(uid, to);
        return true;
      }
      case "select-first-card":
        if (column.cards[0]) this.select(column.cards[0].uid);
        return true;
      case "select-adjacent": {
        const adjacent = model.columns[columnIndex + action.delta];
        if (adjacent) this.select(adjacent.uid);
        return true;
      }
      case "add-column":
        this.addColumnAt(columnIndex + 1);
        return true;
      default:
        return false;
    }
  }
  dispose() {
    this.disposed = true;
    this.pending = null;
    clearTimeout(this.toastTimer);
    this.toastTimer = null;
    try {
      this.editor.abort();
    } catch {
    }
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    for (const entry of this.cards.values()) this.unmount(entry.body);
    for (const entry of this.columns.values()) this.unmount(entry.title);
    this.cards.clear();
    this.columns.clear();
    this.selectedUid = null;
    this.root.remove();
  }
};

// src/model/plan.js
var clamp = (value, min, max) => Math.min(Math.max(Number.isFinite(value) ? Math.trunc(value) : max, min), max);
function cloneModel(model) {
  return {
    ...model,
    columns: model.columns.map((column) => ({
      ...column,
      cards: column.cards.map((card) => ({ ...card, childTodo: { ...card.childTodo } }))
    }))
  };
}
function renumber(list) {
  list.forEach((item, index) => {
    item.order = index;
  });
}
function finish(model) {
  model.fingerprint = fingerprint(model);
  model.renderKey = renderKey(model);
  return model;
}
function planMoveCard(model, cardUid, toColumnUid, finalIndex) {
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
    }
  };
}
function planMoveColumn(model, columnUid, finalIndex) {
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
    }
  };
}
function planAddCard(model, columnUid, finalIndex, string = "", uid) {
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
        marker: markerOf(string)
      });
      renumber(column.cards);
      return finish(next);
    }
  };
}
function planAddColumn(model, finalIndex, title = "", uid) {
  if (!uid) return null;
  const index = clamp(finalIndex, 0, model.columns.length);
  return {
    writes: [{ op: "create", uid, parent: model.uid, order: index, string: title }],
    apply(current) {
      const next = cloneModel(current);
      next.columns.splice(index, 0, { uid, title, order: index, cards: [] });
      renumber(next.columns);
      return finish(next);
    }
  };
}

// src/source/native-children.js
var native_children_default = {
  kind: "native-children",
  pattern: BOARD_PATTERN,
  read(boardUid, api = globalThis.roamAlphaAPI) {
    return boardFromPull(api.data.pull(BOARD_PATTERN, [":block/uid", boardUid]));
  },
  planMove: planMoveCard,
  planMoveColumn,
  planAdd: planAddCard,
  planAddColumn,
  async execute(write, api = globalThis.roamAlphaAPI) {
    const location = { "parent-uid": write.parent, order: write.order };
    if (write.op === "move") {
      await api.data.block.move({ location, block: { uid: write.uid } });
    } else if (write.op === "create") {
      await api.data.block.create({ location, block: { uid: write.uid, string: write.string ?? "" } });
    } else {
      throw new Error(`Unknown write op: ${write.op}`);
    }
  }
};

// src/write-lock.js
async function withBoardLock(name, fn, nav = globalThis.navigator) {
  const locks = nav?.locks;
  if (!locks || typeof locks.request !== "function") {
    return { acquired: true, fallback: true, value: await fn() };
  }
  return locks.request(name, { ifAvailable: true }, async (lock) => {
    if (!lock) return { acquired: false };
    return { acquired: true, value: await fn() };
  });
}

// src/session.js
var registry = /* @__PURE__ */ new Map();
var keyOf = (model) => model.renderKey ?? model.fingerprint;
var BoardSession = class {
  constructor(uid, { api, source }) {
    this.uid = uid;
    this.api = api;
    this.source = source;
    this.views = /* @__PURE__ */ new Set();
    this.entity = `[:block/uid ${JSON.stringify(uid)}]`;
    this.model = source.read(uid, api);
    this.listeners = /* @__PURE__ */ new Map();
    this.queue = Promise.resolve();
    this.inflight = false;
    this.dirty = false;
    this.expected = null;
    this.stats = { writes: 0, absorbed: 0, reconciled: 0, conflicts: 0, rollbacks: 0, locked: 0 };
    this.testHooks = { beforeWrite: null };
    this.onChange = () => this.refresh();
    this.disposed = false;
    api.data.addPullWatch(source.pattern, this.entity, this.onChange);
  }
  get readonly() {
    return false;
  }
  on(event, fn) {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, set = /* @__PURE__ */ new Set());
    set.add(fn);
    return () => set.delete(fn);
  }
  emit(event, payload) {
    for (const fn of [...this.listeners.get(event) ?? []]) {
      try {
        fn(payload);
      } catch (error) {
        console.warn("[plexus-kanban] Listener failed", event, error);
      }
    }
  }
  paint() {
    for (const view of [...this.views]) view.update(this.model);
    this.emit("change", this.model);
  }
  refresh() {
    if (this.disposed) return;
    if (this.inflight) {
      this.dirty = true;
      return;
    }
    let next;
    try {
      next = this.source.read(this.uid, this.api);
    } catch (error) {
      console.warn("[plexus-kanban] Board re-read failed", this.uid, error);
      return;
    }
    if (!next) return;
    const pending = this.expected != null;
    if (this.model && keyOf(this.model) === keyOf(next)) {
      if (pending && this.expected === keyOf(next)) {
        this.expected = null;
        this.stats.absorbed += 1;
      }
      return;
    }
    if (pending) {
      this.expected = null;
      this.stats.reconciled += 1;
    }
    this.model = next;
    this.paint();
  }
  move(cardUid, toColumnUid, finalIndex) {
    return this.enqueue((model) => this.source.planMove(model, cardUid, toColumnUid, finalIndex));
  }
  moveColumn(columnUid, finalIndex) {
    return this.enqueue((model) => this.source.planMoveColumn(model, columnUid, finalIndex));
  }
  addCard(columnUid, finalIndex, string = "") {
    const uid = this.newUid();
    return this.enqueue((model) => this.source.planAdd(model, columnUid, finalIndex, string, uid), uid);
  }
  addColumn(finalIndex, title = "") {
    const uid = this.newUid();
    return this.enqueue((model) => this.source.planAddColumn(model, finalIndex, title, uid), uid);
  }
  newUid() {
    return this.api.util?.generateUID?.() ?? `pk${Math.random().toString(36).slice(2, 9)}`;
  }
  enqueue(planner, uid) {
    const run = this.queue.then(() => this.run(planner, uid));
    this.queue = run.catch(() => {
    });
    return run;
  }
  async run(planner, uid) {
    if (this.disposed) return { ok: false, reason: "failed" };
    this.inflight = true;
    try {
      return await this.runWrite(planner, uid);
    } finally {
      this.inflight = false;
      if (this.dirty) {
        this.dirty = false;
        setTimeout(() => this.refresh(), 0);
      }
    }
  }
  async runWrite(planner, uid) {
    const plan = planner(this.model);
    if (!plan) return { ok: false, reason: "noop" };
    const before = this.model;
    this.model = plan.apply(before);
    this.expected = this.model.renderKey;
    this.paint();
    const fail = (reason, stat, message) => {
      this.stats[stat] += 1;
      this.expected = null;
      if (message) this.emit("toast", { message });
      return { ok: false, reason };
    };
    let outcome;
    try {
      for (const write of plan.writes) await this.testHooks.beforeWrite?.(write);
      outcome = await withBoardLock(
        `plexus-kanban:${this.api.graph?.name ?? ""}:${this.uid}`,
        async () => {
          const fresh = await this.source.read(this.uid, this.api);
          if (!fresh || fresh.fingerprint !== before.fingerprint) return { conflict: fresh };
          for (const write of plan.writes) await this.source.execute(write, this.api);
          return {};
        },
        globalThis.navigator
      );
    } catch (error) {
      console.warn("[plexus-kanban] Write failed", this.uid, error);
      this.model = before;
      this.paint();
      const result = fail("failed", "rollbacks", "Couldn't save to Roam; reloaded the board.");
      this.inflight = false;
      this.refresh();
      return result;
    }
    if (!outcome.acquired) {
      this.model = before;
      this.paint();
      const result = fail("locked", "locked");
      this.inflight = false;
      this.refresh();
      return result;
    }
    if ("conflict" in outcome.value) {
      const fresh = outcome.value.conflict;
      this.model = fresh ?? before;
      this.paint();
      return fail("conflict", "conflicts", "Board changed elsewhere; reloaded. Try again.");
    }
    this.stats.writes += 1;
    this.dirty = false;
    setTimeout(() => this.refresh(), 0);
    return uid ? { ok: true, uid } : { ok: true };
  }
  addView(view) {
    this.views.add(view);
  }
  removeView(view) {
    this.views.delete(view);
    if (this.views.size === 0) this.dispose();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.api.data.removePullWatch(this.source.pattern, this.entity, this.onChange);
    } finally {
      if (registry.get(this.uid) === this) registry.delete(this.uid);
    }
  }
};
function getSession(uid, { api = globalThis.roamAlphaAPI, source = native_children_default } = {}) {
  let session = registry.get(uid);
  if (!session) {
    session = new BoardSession(uid, { api, source });
    registry.set(uid, session);
  }
  return session;
}
function disposeAllSessions() {
  for (const session of [...registry.values()]) {
    session.views.clear();
    try {
      session.dispose();
    } catch (error) {
      console.warn("[plexus-kanban] Session cleanup failed", session.uid, error);
    }
  }
  registry.clear();
}
function sessionCount() {
  return registry.size;
}
function sessionFor(uid) {
  return registry.get(uid) ?? null;
}

// src/discovery.js
var GUARD_CSS = ".kanban-board:not(.pk-native):not(.pk-claimed){visibility:hidden}.kanban-board.pk-claimed{display:none}";
function installGuard(lifecycle, doc = globalThis.document) {
  const style = doc.createElement("style");
  style.id = "pk-guard";
  style.textContent = GUARD_CSS;
  lifecycle.node(style, doc.head);
  return style;
}
function boardUidOf(el) {
  let node = el?.parentElement ?? null;
  while (node) {
    const data = node.dataset;
    if (data?.uid) return data.uid;
    if (data?.blockUid) return data.blockUid;
    node = node.parentElement ?? null;
  }
  return null;
}
function surfaceOf(el) {
  if (el.closest(".bp3-portal, .bp3-popover, .bp3-tooltip")) return "preview";
  if (el.closest("#right-sidebar")) return "sidebar";
  if (el.closest(".rm-embed-container")) return "embed";
  if (el.closest(".rm-block-ref")) return "ref";
  return "main";
}
function shouldCollapse({ open, surface, flag }) {
  return open === true && surface !== "preview" && (flag === null || flag === void 0);
}
function viewOptions({ nativeBoard, model, surface, api, session }) {
  return { nativeBoard, model, surface, api, session, readOnly: surface === "preview" };
}
function installDiscovery(lifecycle, {
  version = "development",
  doc = globalThis.document,
  api = globalThis.roamAlphaAPI,
  Observer = globalThis.MutationObserver,
  storage
} = {}) {
  const entries = /* @__PURE__ */ new Map();
  const warned = /* @__PURE__ */ new Set();
  const markNative = (el, uid, error) => {
    el.classList.remove("pk-claimed");
    el.classList.add("pk-native");
    const key = uid ?? "?";
    if (error && !warned.has(key)) {
      warned.add(key);
      console.warn("[plexus-kanban] Board left native", key, error);
    }
  };
  const storageOf = () => {
    try {
      return storage ?? globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  };
  const collapseOnce = (uid, model, surface) => {
    const store = storageOf();
    if (!store) return;
    try {
      const key = `plexus-kanban:collapsed:${api.graph.name}:${uid}`;
      if (!shouldCollapse({ open: model.open, surface, flag: store.getItem(key) })) return;
      store.setItem(key, "1");
      api.data.block.update({ block: { uid, open: false } });
    } catch (error) {
      console.warn("[plexus-kanban] Collapse skipped", uid, error);
    }
  };
  const release = (el, entry) => {
    entries.delete(el);
    try {
      entry.view.dispose();
    } finally {
      entry.session.removeView(entry.view);
    }
  };
  const claimBoard = (el) => {
    if (el.classList.contains("pk-native")) return;
    const known = entries.get(el);
    if (el.classList.contains("pk-claimed") && known) {
      if (known.view.root.isConnected) return;
      release(el, known);
    }
    let uid = null;
    let session = null;
    let view = null;
    try {
      uid = boardUidOf(el);
      if (!uid) return markNative(el, uid);
      const pulled = api.data.pull("[:block/string]", [":block/uid", uid]);
      if (!isBoardString(pulled?.[":block/string"])) return markNative(el, uid);
      session = getSession(uid, { api });
      if (!session.model) throw new Error("board model unavailable");
      const surface = surfaceOf(el);
      view = new BoardView(viewOptions({ nativeBoard: el, model: session.model, surface, api, session }));
      session.addView(view);
      el.classList.add("pk-claimed");
      entries.set(el, { view, session, uid });
      collapseOnce(uid, session.model, surface);
    } catch (error) {
      if (view) {
        entries.delete(el);
        try {
          view.dispose();
        } catch {
        }
        session?.views.delete(view);
      }
      if (session && session.views.size === 0) {
        try {
          session.dispose();
        } catch {
        }
      }
      markNative(el, uid, error);
    }
  };
  const sweep = () => {
    for (const [el, entry] of [...entries]) {
      if (entry.view.root.isConnected && el.isConnected) continue;
      try {
        release(el, entry);
      } catch (error) {
        console.warn("[plexus-kanban] View cleanup failed", entry.uid, error);
      }
    }
  };
  const scanAdded = (mutations) => {
    let removed = false;
    for (const mutation of mutations) {
      if (mutation.removedNodes?.length) removed = true;
      for (const node of mutation.addedNodes ?? []) {
        if (node.nodeType !== 1) continue;
        if (node.matches(".kanban-board")) claimBoard(node);
        else for (const board of node.querySelectorAll(".kanban-board")) claimBoard(board);
      }
    }
    if (removed) sweep();
  };
  const releaseAll = () => {
    for (const [el, entry] of [...entries]) {
      try {
        release(el, entry);
      } catch (error) {
        console.warn("[plexus-kanban] View cleanup failed", entry.uid, error);
      }
    }
    disposeAllSessions();
    for (const board of doc.querySelectorAll(".kanban-board")) board.classList.remove("pk-claimed", "pk-native");
    delete globalThis.__PK_DIAG;
    delete globalThis.__PLEXUS_KANBAN_VERSION;
  };
  globalThis.__PLEXUS_KANBAN_VERSION = version;
  globalThis.__PK_DIAG = { version, views: () => entries.size, sessions: () => sessionCount(), session: (uid) => sessionFor(uid) };
  lifecycle.add(releaseAll);
  lifecycle.observer(new Observer(scanAdded), doc.body, { childList: true, subtree: true });
  for (const board of doc.querySelectorAll(".kanban-board")) claimBoard(board);
  return { claimBoard, scanAdded, releaseAll };
}

// src/extension.js
var VERSION = "0.1.0";
var activeLifecycle = null;
async function onload({ extensionAPI, extension }) {
  if (!extensionAPI) throw new TypeError("Roam did not provide extensionAPI");
  if (activeLifecycle) await activeLifecycle.dispose();
  const lifecycle = createLifecycle();
  activeLifecycle = lifecycle;
  try {
    installGuard(lifecycle);
    installDiscovery(lifecycle, { version: extension?.version || VERSION });
    console.info(`[plexus-kanban] Loaded v${extension?.version || VERSION}`);
  } catch (error) {
    if (activeLifecycle === lifecycle) activeLifecycle = null;
    await lifecycle.dispose().catch((cleanupError) => console.error(cleanupError));
    throw error;
  }
  return async () => {
    if (activeLifecycle === lifecycle) activeLifecycle = null;
    await lifecycle.dispose();
  };
}
async function onunload() {
  const lifecycle = activeLifecycle;
  activeLifecycle = null;
  if (lifecycle) await lifecycle.dispose();
  console.info("[plexus-kanban] Unloaded");
}
var extension_default = { onload, onunload };
export {
  extension_default as default,
  onload,
  onunload
};
