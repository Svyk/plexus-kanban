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
function boardFromPull(pull) {
  if (!pull) return null;
  const columns = [...pull[":block/children"] ?? []].sort(byOrder).map(columnFrom);
  const model = {
    uid: pull[":block/uid"],
    string: pull[":block/string"] ?? "",
    open: pull[":block/open"] !== false,
    columns,
    fingerprint: ""
  };
  model.fingerprint = fingerprint(model);
  return model;
}

// src/view.js
var STOP_EVENTS = ["mousedown", "mouseup", "click", "pointerdown", "pointerup", "dblclick"];
var BoardView = class {
  constructor({ nativeBoard, model, surface = "main", api = globalThis.roamAlphaAPI }) {
    this.api = api;
    this.nativeBoard = nativeBoard;
    const doc = nativeBoard.ownerDocument;
    this.doc = doc;
    this.columns = /* @__PURE__ */ new Map();
    this.cards = /* @__PURE__ */ new Map();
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
    const liveCards = /* @__PURE__ */ new Set();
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
};

// src/source/native-children.js
var native_children_default = {
  kind: "native-children",
  pattern: BOARD_PATTERN,
  read(boardUid, api = globalThis.roamAlphaAPI) {
    return boardFromPull(api.data.pull(BOARD_PATTERN, [":block/uid", boardUid]));
  }
};

// src/session.js
var registry = /* @__PURE__ */ new Map();
var BoardSession = class {
  constructor(uid, { api, source }) {
    this.uid = uid;
    this.api = api;
    this.source = source;
    this.views = /* @__PURE__ */ new Set();
    this.entity = `[:block/uid ${JSON.stringify(uid)}]`;
    this.model = source.read(uid, api);
    this.onChange = () => this.refresh();
    this.disposed = false;
    api.data.addPullWatch(source.pattern, this.entity, this.onChange);
  }
  refresh() {
    if (this.disposed) return;
    let next;
    try {
      next = this.source.read(this.uid, this.api);
    } catch (error) {
      console.warn("[plexus-kanban] Board re-read failed", this.uid, error);
      return;
    }
    if (!next) return;
    if (this.model && this.model.fingerprint === next.fingerprint) return;
    this.model = next;
    for (const view of [...this.views]) view.update(next);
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
      view = new BoardView({ nativeBoard: el, model: session.model, surface, api });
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
  globalThis.__PK_DIAG = { version, views: () => entries.size, sessions: () => sessionCount() };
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
