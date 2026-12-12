import { attachDrag, foreignCardString } from "./view/drag.js";
import { Editor, chainOf, clickOpensEditor } from "./view/editor.js";
import { keyAction } from "./view/keys.js";
import { chipsFor, isDone } from "./view/chips.js";
import { escapeStep, matchesFilter } from "./view/filter.js";
import { bindingLabel, parseWipInput, wipState, withBind, withCollapsed, withoutCollapsed, withWip } from "./view/column.js";

const STOP_EVENTS = ["mousedown", "mouseup", "click", "pointerdown", "pointerup", "dblclick"];
const TOAST_MS = 4000;
const PENDING_MS = 3000;
const NO_BINDINGS = { bt: false, tst: false, statuses: [] };
const READONLY_HINT = "Board metadata is from a newer version";

export class BoardView {
  constructor({ nativeBoard, model, surface = "main", api = globalThis.roamAlphaAPI, session = null, readOnly, meta = null, bindings = null, boardUid = null } = {}) {
    this.api = api;
    this.nativeBoard = nativeBoard;
    this.session = session;
    this.surface = surface;
    this.readOnly = readOnly ?? (surface === "preview" || !session);
    const doc = nativeBoard.ownerDocument;
    this.doc = doc;
    this.meta = meta;
    this.bindings = bindings;
    this.boardUid = boardUid ?? model?.uid ?? session?.uid ?? null;
    this.lastModel = model ?? null;
    this.expanded = new Set();
    this.filterQuery = "";
    this.menu = null;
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
    if (this.boardUid) this.root.dataset.boardUid = this.boardUid;
    this.columnsEl = doc.createElement("div");
    this.columnsEl.className = "pk-columns";
    this.toastEl = doc.createElement("div");
    this.toastEl.className = "pk-toast";
    this.toastEl.hidden = true;
    this.headerEl = null;
    this.filterInput = null;
    this.fullWidthButton = null;
    if (!this.readOnly) this.buildBoardHeader();
    this.emptyEl = this.buildEmpty();
    this.columnsEl.append(this.emptyEl);
    if (this.headerEl) this.root.append(this.headerEl);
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
    if (typeof meta?.on === "function") {
      const offMeta = meta.on("change", () => {
        if (!this.disposed && this.lastModel) this.update(this.session?.model ?? this.lastModel);
      });
      if (typeof offMeta === "function") this.cleanups.push(offMeta);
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

  boardMeta() {
    let value = null;
    try {
      value = this.boardUid && typeof this.meta?.get === "function" ? this.meta.get(this.boardUid) : null;
    } catch {
      value = null;
    }
    return value ?? {};
  }

  available() {
    try {
      return (typeof this.bindings?.available === "function" ? this.bindings.available() : null) ?? NO_BINDINGS;
    } catch {
      return NO_BINDINGS;
    }
  }

  async setMeta(patch) {
    if (this.readOnly || typeof this.meta?.set !== "function" || !this.boardUid) return null;
    const liveColumnUids = this.model().columns.map((column) => column.uid);
    const result = await this.meta.set(this.boardUid, patch, { liveColumnUids });
    if (result && result.ok === false) this.toast(result.reason ? `Could not save: ${result.reason}` : "Could not save board settings");
    return result;
  }

  buildBoardHeader() {
    const doc = this.doc;
    const header = doc.createElement("div");
    header.className = "pk-board-header";
    const input = doc.createElement("input");
    input.className = "pk-filter";
    input.type = "text";
    input.placeholder = "Filter cards";
    input.setAttribute("aria-label", "Filter cards");
    input.hidden = true;
    this.listen(input, "input", () => this.setFilter(input.value));
    this.listen(input, "keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.closeFilter();
    });
    const full = doc.createElement("button");
    full.className = "pk-full-width";
    full.type = "button";
    full.textContent = "Full width";
    full.hidden = typeof this.meta?.set !== "function";
    this.listen(full, "click", () => {
      if (full.disabled) return;
      this.setMeta({ fullWidth: !this.boardMeta().fullWidth });
    });
    header.append(input, full);
    this.headerEl = header;
    this.filterInput = input;
    this.fullWidthButton = full;
  }

  buildEmpty() {
    const doc = this.doc;
    const el = doc.createElement("div");
    el.className = "pk-empty";
    el.hidden = true;
    if (this.readOnly) {
      el.textContent = "Empty board";
      return el;
    }
    const seed = doc.createElement("button");
    seed.type = "button";
    seed.className = "pk-empty-seed";
    seed.textContent = "To do / Doing / Done";
    this.listen(seed, "click", () => {
      if (typeof this.session?.addColumns === "function") this.session.addColumns(["To do", "Doing", "Done"]);
    });
    const add = doc.createElement("button");
    add.type = "button";
    add.className = "pk-empty-add";
    add.textContent = "Add column";
    this.listen(add, "click", () => this.addColumnAt(0));
    el.append(seed, add);
    return el;
  }

  setFilter(query) {
    this.filterQuery = String(query ?? "");
    this.applyFilter();
  }

  applyFilter() {
    const query = this.filterQuery;
    for (const column of this.lastModel?.columns ?? []) {
      for (const card of column.cards) {
        const entry = this.cards.get(card.uid);
        if (entry) entry.el.classList.toggle("pk-dim", Boolean(query) && !matchesFilter(card.string, query));
      }
    }
  }

  openFilter() {
    if (!this.filterInput) return false;
    this.filterInput.hidden = false;
    this.filterInput.focus({ preventScroll: true });
    return true;
  }

  closeFilter() {
    if (!this.filterInput) return;
    this.filterInput.value = "";
    this.filterInput.hidden = true;
    this.setFilter("");
    if (this.selectedUid && this.selectableEl(this.selectedUid)) this.select(this.selectedUid);
  }

  isCollapsed(uid) {
    return Array.isArray(this.boardMeta().collapsed) && this.boardMeta().collapsed.includes(uid);
  }

  toggleChildren(uid) {
    const entry = this.cards.get(uid);
    if (!entry || this.editor.isEditing(uid)) return;
    if (entry.expandedHost) {
      this.collapseCard(uid, entry);
      this.update(this.session?.model ?? this.lastModel);
      return;
    }
    const host = this.doc.createElement("div");
    host.className = "pk-expanded";
    entry.body.after(host);
    entry.body.hidden = true;
    entry.expandedHost = host;
    this.expanded.add(uid);
    this.api.ui.components.renderBlock({ uid, el: host, open: true, "open?": true });
    this.updateChips(entry, this.cardModel(uid));
  }

  collapseCard(uid, entry) {
    const host = entry.expandedHost;
    if (!host) return;
    try {
      this.api.ui.components.unmountNode({ el: host });
    } finally {
      host.remove();
      entry.expandedHost = null;
      entry.body.hidden = false;
      this.expanded.delete(uid);
    }
  }

  cardModel(uid) {
    return this.locateCard(uid)?.card ?? null;
  }

  updateChips(entry, card) {
    if (!card) return;
    const chips = chipsFor(card, new Date());
    const expanded = Boolean(entry.expandedHost);
    const signature = JSON.stringify([chips, expanded]);
    entry.el.classList.toggle("pk-done", isDone(card));
    if (entry.chipsSignature === signature) return;
    entry.chipsSignature = signature;
    entry.chipsEl?.remove();
    entry.chipsEl = null;
    if (!chips.length) return;
    const doc = this.doc;
    const footer = doc.createElement("div");
    footer.className = "pk-card-chips";
    for (const chip of chips) {
      const el = doc.createElement(chip.kind === "children" ? "button" : "span");
      el.className = `pk-chip pk-chip-${chip.kind}`;
      el.textContent = chip.text;
      if (chip.kind === "marker" && chip.done) el.classList.add("pk-chip-done");
      if (chip.kind === "due" && chip.overdue) el.classList.add("pk-overdue");
      if (chip.kind === "children") {
        el.type = "button";
        el.className += " pk-chip-children";
        el.setAttribute("aria-pressed", expanded ? "true" : "false");
        el.setAttribute("aria-label", expanded ? "Collapse children" : "Expand children");
      }
      footer.append(el);
    }
    entry.el.append(footer);
    entry.chipsEl = footer;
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
    const menuButton = doc.createElement("button");
    menuButton.className = "pk-column-menu-button";
    menuButton.type = "button";
    menuButton.textContent = "\u22ef";
    menuButton.setAttribute("aria-label", "Column menu");
    menuButton.setAttribute("aria-haspopup", "menu");
    menuButton.hidden = this.readOnly;
    menuButton.addEventListener("click", () => this.toggleMenu(column.uid));
    header.append(title, count, menuButton);
    const binding = doc.createElement("div");
    binding.className = "pk-binding";
    binding.hidden = true;
    const cardsEl = doc.createElement("div");
    cardsEl.className = "pk-cards";
    el.append(header, binding, cardsEl);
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
    const entry = { el, header, title, count, cardsEl, add, menuButton, binding, string: null };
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
    const entry = { el, body, string: null, expandedHost: null, chips: null, chipsEl: null, chipsSignature: null };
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
    this.lastModel = model;
    if (this.boardUid) this.root.dataset.boardUid = this.boardUid;
    const meta = this.boardMeta();
    const available = this.available();
    this.root.classList.toggle("pk-full", Boolean(meta.fullWidth));
    if (this.fullWidthButton) {
      this.fullWidthButton.classList.toggle("pk-active", Boolean(meta.fullWidth));
      this.fullWidthButton.setAttribute("aria-pressed", meta.fullWidth ? "true" : "false");
      this.fullWidthButton.disabled = Boolean(meta.readonly);
      this.fullWidthButton.title = meta.readonly ? READONLY_HINT : "";
    }
    this.emptyEl.hidden = model.columns.length > 0;
    if (this.addColumnButton) this.addColumnButton.hidden = model.columns.length === 0;
    const liveColumns = new Set(model.columns.map((column) => column.uid));
    const liveCards = new Set();
    for (const column of model.columns) for (const card of column.cards) liveCards.add(card.uid);

    if (this.editor.editingUid && !liveCards.has(this.editor.editingUid) && !liveColumns.has(this.editor.editingUid)) {
      this.editor.abort();
    }
    for (const [uid, entry] of [...this.cards]) {
      if (liveCards.has(uid)) continue;
      this.collapseCard(uid, entry);
      this.unmount(entry.body);
      entry.el.remove();
      this.cards.delete(uid);
      if (this.selectedUid === uid) this.selectedUid = null;
    }
    for (const [uid, entry] of [...this.columns]) {
      if (liveColumns.has(uid)) continue;
      if (this.menu?.uid === uid) this.closeMenu();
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
      const wip = wipState(column.cards.length, meta.wip?.[column.uid]);
      entry.count.textContent = wip.text;
      entry.el.classList.toggle("pk-wip-over", wip.over);
      const collapsed = this.isCollapsed(column.uid);
      entry.el.classList.toggle("pk-collapsed", collapsed);
      if (entry.add) entry.add.hidden = collapsed;
      const label = bindingLabel(meta.bind?.[column.uid], available);
      entry.binding.hidden = !label;
      entry.binding.textContent = label ? label.text : "";
      entry.binding.classList.toggle("pk-binding-off", Boolean(label?.off));
      const cardEls = [];
      for (const card of column.cards) {
        const cardEntry = this.cards.get(card.uid) ?? this.makeCard(card);
        this.updateChips(cardEntry, card);
        if (cardEntry.string !== card.string && !this.editor.isEditing(card.uid) && !cardEntry.expandedHost) {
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

    this.applyFilter();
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
    if (!target?.closest || target.closest(".pk-editor, .pk-expanded, .pk-menu, .pk-board-header, .pk-empty")) return;
    const collapsedColumn = target.closest(".pk-column.pk-collapsed");
    if (collapsedColumn && this.root.contains(collapsedColumn)) {
      this.expandColumn(collapsedColumn.dataset.uid);
      return;
    }
    const chip = target.closest(".pk-chip-children");
    if (chip && this.root.contains(chip)) {
      this.toggleChildren(chip.closest(".pk-card").dataset.uid);
      return;
    }
    const card = target.closest(".pk-card");
    if (card && this.root.contains(card)) {
      if (this.cards.get(card.dataset.uid)?.expandedHost) return;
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
      if (escapeStep({ filterQuery: this.filterQuery, hasSelection: Boolean(this.selectedUid) }) === "clear-filter") this.closeFilter();
      else this.clearSelection();
      return true;
    }
    if (action.type === "filter") return this.openFilter();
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
        const target = this.isCollapsed(adjacent.uid) ? null : adjacent.cards[Math.min(rowIndex, adjacent.cards.length - 1)];
        this.select(target ? target.uid : adjacent.uid);
        return true;
      }
      case "toggle-children":
        this.toggleChildren(uid);
        return true;
      case "edit":
        if (!this.cards.get(uid)?.expandedHost) this.editor.open("card", uid);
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
        if (this.isCollapsed(uid)) this.expandColumn(uid);
        else this.editor.open("title", uid);
        return true;
      case "move-column": {
        const to = columnIndex + action.delta;
        if (to >= 0 && to < model.columns.length && this.session) this.session.moveColumn(uid, to);
        return true;
      }
      case "select-first-card":
        if (column.cards[0] && !this.isCollapsed(uid)) this.select(column.cards[0].uid);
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

  expandColumn(uid) {
    return this.setMeta({ collapsed: withoutCollapsed(this.boardMeta().collapsed, uid) });
  }

  toggleMenu(uid) {
    if (this.menu?.uid === uid) {
      this.closeMenu();
      return;
    }
    this.openMenu(uid);
  }

  closeMenu() {
    const menu = this.menu;
    if (!menu) return;
    this.menu = null;
    menu.cleanup();
    menu.el.remove();
    menu.button?.setAttribute("aria-expanded", "false");
  }

  openMenu(uid) {
    this.closeMenu();
    const entry = this.columns.get(uid);
    if (!entry || this.readOnly) return;
    const doc = this.doc;
    const meta = this.boardMeta();
    const locked = Boolean(meta.readonly) || typeof this.meta?.set !== "function";
    const el = doc.createElement("div");
    el.className = "pk-menu";
    el.setAttribute("role", "menu");
    const item = (text, onClick, { disabled = false, checked = null, className = "" } = {}) => {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = `pk-menu-item ${className}`.trim();
      button.setAttribute("role", checked === null ? "menuitem" : "menuitemradio");
      if (checked !== null) button.setAttribute("aria-checked", checked ? "true" : "false");
      button.textContent = (checked === null ? "" : checked ? "\u25cf " : "\u25cb ") + text;
      if (disabled) {
        button.disabled = true;
        if (meta.readonly) button.title = READONLY_HINT;
      }
      button.addEventListener("click", () => onClick(button));
      el.append(button);
      return button;
    };
    const heading = (text) => {
      const div = doc.createElement("div");
      div.className = "pk-menu-heading";
      div.textContent = text;
      el.append(div);
    };
    item("Rename", () => {
      this.closeMenu();
      this.editor.open("title", uid);
    });
    const wipButton = item("WIP limit\u2026", () => {
      const row = doc.createElement("input");
      row.type = "number";
      row.min = "1";
      row.step = "1";
      row.className = "pk-wip-input";
      row.placeholder = "No limit";
      row.value = meta.wip?.[uid] ? String(meta.wip[uid]) : "";
      row.setAttribute("aria-label", "WIP limit");
      row.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        const parsed = parseWipInput(row.value);
        if (!parsed) return;
        this.closeMenu();
        this.setMeta({ wip: withWip(this.boardMeta().wip, uid, parsed) });
      });
      wipButton.replaceWith(row);
      row.focus();
    }, { disabled: locked });
    heading("Binding");
    const available = this.available();
    const current = meta.bind?.[uid] ?? null;
    const choose = (value) => {
      this.closeMenu();
      this.setMeta({ bind: withBind(this.boardMeta().bind, uid, value) });
    };
    item("None", () => choose(null), { disabled: locked, checked: !current });
    item(available.bt ? "Done" : "Done (Better Tasks off)", () => choose("done"), { disabled: locked, checked: current === "done" });
    if (available.tst) {
      for (const name of available.statuses ?? []) {
        item(name, () => choose(`status:${name}`), { disabled: locked, checked: current === `status:${name}` });
      }
    }
    item("Collapse column", () => {
      this.closeMenu();
      this.setMeta({ collapsed: withCollapsed(this.boardMeta().collapsed, uid) });
    }, { disabled: locked });
    item("Use native view for this board", () => {
      this.closeMenu();
      this.setMeta({ native: true });
    }, { disabled: locked });
    entry.el.append(el);
    entry.menuButton.setAttribute("aria-expanded", "true");
    const onOutside = (event) => {
      if (el.contains(event.target) || entry.menuButton.contains(event.target)) return;
      this.closeMenu();
    };
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.closeMenu();
      entry.menuButton.focus({ preventScroll: true });
    };
    doc.addEventListener("mousedown", onOutside, true);
    doc.addEventListener("keydown", onKey, true);
    this.menu = {
      uid,
      el,
      button: entry.menuButton,
      cleanup: () => {
        doc.removeEventListener("mousedown", onOutside, true);
        doc.removeEventListener("keydown", onKey, true);
      },
    };
  }

  dispose() {
    this.disposed = true;
    this.closeMenu();
    this.pending = null;
    clearTimeout(this.toastTimer);
    this.toastTimer = null;
    try {
      this.editor.abort();
    } catch {
      /* host is already gone */
    }
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    for (const [uid, entry] of this.cards) {
      this.collapseCard(uid, entry);
      this.unmount(entry.body);
    }
    for (const entry of this.columns.values()) this.unmount(entry.title);
    this.cards.clear();
    this.columns.clear();
    this.selectedUid = null;
    this.root.remove();
  }
}
