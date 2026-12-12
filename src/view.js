const STOP_EVENTS = ["mousedown", "mouseup", "click", "pointerdown", "pointerup", "dblclick"];

export class BoardView {
  constructor({ nativeBoard, model, surface = "main", api = globalThis.roamAlphaAPI }) {
    this.api = api;
    this.nativeBoard = nativeBoard;
    const doc = nativeBoard.ownerDocument;
    this.doc = doc;
    this.columns = new Map();
    this.cards = new Map();
    this.root = doc.createElement("div");
    this.root.className = "pk-root";
    this.root.dataset.surface = surface;
    this.columnsEl = doc.createElement("div");
    this.columnsEl.className = "pk-columns";
    this.root.append(this.columnsEl);
    for (const type of STOP_EVENTS) this.root.addEventListener(type, (event) => event.stopPropagation());
    nativeBoard.after(this.root);
    if (model) this.update(model);
  }

  render(host, string) {
    this.api.ui.components.renderString({ string, el: host });
  }

  unmount(host) {
    this.api.ui.components.unmountNode({ el: host });
  }

  makeColumn(column) {
    const doc = this.doc;
    const el = doc.createElement("div");
    el.className = "pk-column";
    el.dataset.uid = column.uid;
    const header = doc.createElement("div");
    header.className = "pk-column-header";
    const title = doc.createElement("div");
    title.className = "pk-column-title";
    const count = doc.createElement("div");
    count.className = "pk-column-count";
    header.append(title, count);
    const cardsEl = doc.createElement("div");
    cardsEl.className = "pk-cards";
    el.append(header, cardsEl);
    const entry = { el, title, count, cardsEl, string: null };
    this.columns.set(column.uid, entry);
    return entry;
  }

  makeCard(card) {
    const doc = this.doc;
    const el = doc.createElement("div");
    el.className = "pk-card";
    el.dataset.uid = card.uid;
    const body = doc.createElement("div");
    body.className = "pk-card-body";
    el.append(body);
    const entry = { el, body, string: null };
    this.cards.set(card.uid, entry);
    return entry;
  }

  update(model) {
    const liveColumns = new Set(model.columns.map((column) => column.uid));
    const liveCards = new Set();
    for (const column of model.columns) for (const card of column.cards) liveCards.add(card.uid);

    for (const [uid, entry] of [...this.cards]) {
      if (liveCards.has(uid)) continue;
      this.unmount(entry.body);
      entry.el.remove();
      this.cards.delete(uid);
    }
    for (const [uid, entry] of [...this.columns]) {
      if (liveColumns.has(uid)) continue;
      this.unmount(entry.title);
      entry.el.remove();
      this.columns.delete(uid);
    }

    model.columns.forEach((column, columnIndex) => {
      const entry = this.columns.get(column.uid) ?? this.makeColumn(column);
      if (entry.string !== column.title) {
        if (entry.string !== null) this.unmount(entry.title);
        entry.title.textContent = "";
        this.render(entry.title, column.title);
        entry.string = column.title;
      }
      entry.count.textContent = String(column.cards.length);
      if (this.columnsEl.children[columnIndex] !== entry.el) {
        this.columnsEl.insertBefore(entry.el, this.columnsEl.children[columnIndex] ?? null);
      }
      column.cards.forEach((card, cardIndex) => {
        const cardEntry = this.cards.get(card.uid) ?? this.makeCard(card);
        if (cardEntry.string !== card.string) {
          if (cardEntry.string !== null) this.unmount(cardEntry.body);
          cardEntry.body.textContent = "";
          this.render(cardEntry.body, card.string);
          cardEntry.string = card.string;
        }
        if (entry.cardsEl.children[cardIndex] !== cardEntry.el) {
          entry.cardsEl.insertBefore(cardEntry.el, entry.cardsEl.children[cardIndex] ?? null);
        }
      });
    });
  }

  dispose() {
    for (const entry of this.cards.values()) this.unmount(entry.body);
    for (const entry of this.columns.values()) this.unmount(entry.title);
    this.cards.clear();
    this.columns.clear();
    this.root.remove();
  }
}
