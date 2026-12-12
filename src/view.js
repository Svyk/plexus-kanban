import { attachDrag, foreignCardString } from "./view/drag.js";
import { Editor, chainOf, clickOpensEditor } from "./view/editor.js";
import { keyAction } from "./view/keys.js";

const STOP_EVENTS = ["mousedown", "mouseup", "click", "pointerdown", "pointerup", "dblclick"];
const TOAST_MS = 4000;
const PENDING_MS = 3000;

export class BoardView {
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
    this.columns = new Map();
    this.cards = new Map();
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
    const liveCards = new Set();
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
      /* host is already gone */
    }
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    for (const entry of this.cards.values()) this.unmount(entry.body);
    for (const entry of this.columns.values()) this.unmount(entry.title);
    this.cards.clear();
    this.columns.clear();
    this.selectedUid = null;
    this.root.remove();
  }
}
