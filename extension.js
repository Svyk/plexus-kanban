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
function withMarker(string, column) {
  const mark = column === DONE_COLUMN ? "{{[[DONE]]}}" : "{{[[TODO]]}}";
  const current = String(string || "");
  if (MARK.test(current)) return current.replace(MARK, mark);
  return current.trim() ? `${mark} ${current}` : mark;
}

// src/bindings.js
var REGISTRY = "RoamExtensionTools";
var ENTRY = "better-tasks";
var STATUS_PREFIX = "status:";
function createBindings({ win = globalThis.window ?? globalThis, api = globalThis.roamAlphaAPI } = {}) {
  const btTool = (name) => {
    let list = null;
    try {
      list = win?.[REGISTRY]?.[ENTRY]?.tools;
    } catch {
      list = null;
    }
    let found = null;
    if (Array.isArray(list)) found = list.find((tool) => tool?.name === name) ?? null;
    else if (list && typeof list === "object") found = list[name] ?? null;
    return found && typeof found.execute === "function" ? found : null;
  };
  const tst = () => {
    try {
      return win?.RoamTaskStatusTags ?? null;
    } catch {
      return null;
    }
  };
  const statusNames = () => {
    try {
      return (tst()?.statuses?.() ?? []).map((status) => status?.name).filter(Boolean);
    } catch {
      return [];
    }
  };
  return {
    available() {
      return { bt: Boolean(btTool("bt_modify")), tst: Boolean(tst()), statuses: statusNames() };
    },
    async apply(binding, card) {
      if (!binding || !card) return { ok: false, reason: "no-binding" };
      if (binding === "done") {
        const tool = btTool("bt_modify");
        if (tool) {
          try {
            const result = await tool.execute({ uid: card.uid, status: "DONE" });
            if (result && typeof result === "object" && result.error) return { ok: false, reason: String(result.error) };
            return { ok: true };
          } catch (error) {
            return { ok: false, reason: String(error?.message || error) };
          }
        }
        if (card.marker === "DONE") return { ok: true };
        if (card.marker !== "TODO") return { ok: false, reason: "not-a-task" };
        try {
          await api.data.block.update({ block: { uid: card.uid, string: withMarker(card.string, DONE_COLUMN) } });
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: String(error?.message || error) };
        }
      }
      if (typeof binding === "string" && binding.startsWith(STATUS_PREFIX)) {
        if (!card.marker) return { ok: false, reason: "not-a-task" };
        const tags = tst();
        if (typeof tags?.setStatus !== "function") return { ok: false, reason: "unavailable" };
        try {
          const result = await tags.setStatus(card.uid, binding.slice(STATUS_PREFIX.length));
          const status = result?.status;
          if (status === "updated" || status === "unchanged") return { ok: true };
          return { ok: false, reason: result?.reason || status || "failed" };
        } catch (error) {
          return { ok: false, reason: String(error?.message || error) };
        }
      }
      return { ok: false, reason: "unknown-binding" };
    }
  };
}

// src/metadata.js
var METADATA_TITLE = "roam/plexus-kanban/metadata";
var SCHEMA = 1;
var BOARD_KEY = "plexus-kanban/board::";
var WATCH_PATTERN = "[:block/uid {:block/children [:block/uid :block/string {:block/children [:block/uid :block/string]}]}]";
var WATCH_ENTITY = `[:node/title ${JSON.stringify(METADATA_TITLE)}]`;
var BOOT_QUERY = `[:find (pull ?b [:block/uid :block/string {:block/children [:block/uid :block/string]}]) :where [?p :node/title ${JSON.stringify(METADATA_TITLE)}] [?b :block/page ?p] [?b :block/string ?s] [(clojure.string/starts-with? ?s "${BOARD_KEY}")]]`;
var defaults = () => ({ fullWidth: false, native: false, wip: {}, bind: {}, collapsed: [], cardChildren: "count" });
var isPlainObject = (value) => value != null && typeof value === "object" && !Array.isArray(value);
function mergeView(stored) {
  const view = defaults();
  if (!isPlainObject(stored)) return view;
  if (typeof stored.fullWidth === "boolean") view.fullWidth = stored.fullWidth;
  if (typeof stored.native === "boolean") view.native = stored.native;
  if (isPlainObject(stored.wip)) view.wip = { ...stored.wip };
  if (isPlainObject(stored.bind)) view.bind = { ...stored.bind };
  if (Array.isArray(stored.collapsed)) view.collapsed = stored.collapsed.filter((uid) => typeof uid === "string");
  if (typeof stored.cardChildren === "string") view.cardChildren = stored.cardChildren;
  return view;
}
var field = (raw, name) => raw?.[`:block/${name}`] ?? raw?.[name];
function parseRecord(raw) {
  const head = String(field(raw, "string") ?? "");
  const boardUid = head.slice(BOARD_KEY.length).trim();
  if (!boardUid) return null;
  const record = { boardUid, blockUid: field(raw, "uid"), schemaUid: null, viewUid: null, view: defaults(), readonly: false };
  let schema = SCHEMA;
  let viewText = null;
  for (const child of field(raw, "children") ?? []) {
    const string = String(field(child, "string") ?? "");
    if (string.startsWith("schema::")) {
      record.schemaUid = field(child, "uid");
      schema = Number(string.slice(8).trim());
    } else if (string.startsWith("view::")) {
      record.viewUid = field(child, "uid");
      viewText = string.slice(6).trim();
    }
  }
  if (!Number.isFinite(schema) || schema > SCHEMA) record.readonly = true;
  if (viewText != null) {
    try {
      const parsed = JSON.parse(viewText);
      if (!isPlainObject(parsed)) throw new TypeError("view is not an object");
      record.view = mergeView(parsed);
    } catch {
      record.readonly = true;
    }
  }
  return record;
}
var serialize = (view) => JSON.stringify(view);
function prune(view, live) {
  if (!Array.isArray(live)) return view;
  const keep = new Set(live);
  const only = (map) => Object.fromEntries(Object.entries(map).filter(([uid]) => keep.has(uid)));
  return { ...view, wip: only(view.wip), bind: only(view.bind), collapsed: view.collapsed.filter((uid) => keep.has(uid)) };
}
function createMetadata({ api = globalThis.roamAlphaAPI } = {}) {
  const records = /* @__PURE__ */ new Map();
  const listeners = /* @__PURE__ */ new Set();
  const chains = /* @__PURE__ */ new Map();
  let watching = false;
  let disposed = false;
  let pending = 0;
  let pagePromise = null;
  const emit = (payload) => {
    for (const fn of [...listeners]) {
      try {
        fn(payload);
      } catch (error) {
        console.warn("[plexus-kanban] Metadata listener failed", error);
      }
    }
  };
  const snapshot = () => JSON.stringify([...records.values()].map((r) => [r.boardUid, r.readonly, serialize(r.view)]).sort());
  const readAll = () => {
    const rows = api.data.q(BOOT_QUERY) ?? [];
    const next = /* @__PURE__ */ new Map();
    for (const row of rows) {
      const raw = Array.isArray(row) ? row[0] : row;
      const record = raw ? parseRecord(raw) : null;
      if (record && !next.has(record.boardUid)) next.set(record.boardUid, record);
    }
    return next;
  };
  const onWatch = () => {
    if (disposed || pending > 0) return;
    const before = snapshot();
    let next;
    try {
      next = readAll();
    } catch (error) {
      console.warn("[plexus-kanban] Metadata re-read failed", error);
      return;
    }
    records.clear();
    for (const [uid, record] of next) records.set(uid, record);
    if (snapshot() !== before) emit({ reason: "external" });
  };
  const startWatch = () => {
    if (watching || disposed) return;
    try {
      api.data.addPullWatch(WATCH_PATTERN, WATCH_ENTITY, onWatch);
      watching = true;
    } catch (error) {
      console.warn("[plexus-kanban] Metadata watch failed", error);
    }
  };
  try {
    for (const [uid, record] of readAll()) records.set(uid, record);
    if (api.data.pull("[:block/uid]", [":node/title", METADATA_TITLE])) startWatch();
  } catch (error) {
    console.warn("[plexus-kanban] Metadata boot read failed", error);
  }
  const newUid = () => api.util?.generateUID?.() ?? `pk${Math.random().toString(36).slice(2, 9)}`;
  const ensurePage = () => {
    pagePromise ?? (pagePromise = (async () => {
      let page = api.data.pull("[:block/uid]", [":node/title", METADATA_TITLE]);
      if (!page) {
        await api.data.page.create({ page: { title: METADATA_TITLE } });
        page = api.data.pull("[:block/uid]", [":node/title", METADATA_TITLE]);
      }
      if (!page) throw new Error("metadata page unavailable");
      return page[":block/uid"];
    })());
    pagePromise.catch(() => {
      pagePromise = null;
    });
    return pagePromise;
  };
  const persist = async (boardUid) => {
    const record = records.get(boardUid);
    if (!record) return;
    const text = `view:: ${serialize(record.view)}`;
    if (record.viewUid) {
      await api.data.block.update({ block: { uid: record.viewUid, string: text } });
      return;
    }
    const pageUid = await ensurePage();
    const blockUid = newUid();
    const schemaUid = newUid();
    const viewUid = newUid();
    await api.data.block.create({ location: { "parent-uid": pageUid, order: "last" }, block: { uid: blockUid, string: `${BOARD_KEY} ${boardUid}` } });
    await api.data.block.create({ location: { "parent-uid": blockUid, order: 0 }, block: { uid: schemaUid, string: `schema:: ${SCHEMA}` } });
    await api.data.block.create({ location: { "parent-uid": blockUid, order: 1 }, block: { uid: viewUid, string: text } });
    Object.assign(record, { blockUid, schemaUid, viewUid });
    startWatch();
  };
  return {
    get(boardUid) {
      const record = records.get(boardUid);
      if (!record) return { ...defaults(), readonly: false };
      return { ...mergeView(record.view), readonly: record.readonly };
    },
    async set(boardUid, patch, { liveColumnUids } = {}) {
      if (disposed) return { ok: false, reason: "disposed" };
      let record = records.get(boardUid);
      if (record?.readonly) return { ok: false, reason: "schema" };
      const current = record ? record.view : defaults();
      const next = prune({ ...current, ...patch }, liveColumnUids);
      const changed = serialize(next) !== serialize(current);
      if (!record) {
        record = { boardUid, blockUid: null, schemaUid: null, viewUid: null, view: next, readonly: false };
        records.set(boardUid, record);
      } else {
        record.view = next;
      }
      if (!changed && record.viewUid) return { ok: true };
      if (changed) emit({ boardUid, reason: "set" });
      pending += 1;
      const run = (chains.get(boardUid) ?? Promise.resolve()).then(() => persist(boardUid));
      chains.set(boardUid, run.catch(() => {
      }));
      try {
        await run;
        return { ok: true };
      } catch (error) {
        console.warn("[plexus-kanban] Metadata write failed", boardUid, error);
        return { ok: false, reason: "failed" };
      } finally {
        pending -= 1;
      }
    },
    on(event, fn) {
      if (event !== "change") return () => {
      };
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    boards() {
      return [...records.keys()];
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      if (watching) {
        try {
          api.data.removePullWatch(WATCH_PATTERN, WATCH_ENTITY, onWatch);
        } catch (error) {
          console.warn("[plexus-kanban] Metadata watch cleanup failed", error);
        }
        watching = false;
      }
    }
  };
}

// src/model/board.js
var BOARD_PATTERN = "[:block/uid :block/string :block/open {:block/children [:block/uid :block/string :block/order {:block/children [:block/uid :block/string :block/order :block/open {:block/_refs [:block/uid]} {:block/children [:block/uid :block/string]}]}]}]";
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
var DUE_CHILD = /^BT_attrDue::\s*(.+)$/;
var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
var DATE_TITLE = new RegExp(`^(${MONTHS.join("|")}) (\\d{1,2})(?:st|nd|rd|th), (\\d{4})$`);
var STATUS_BRACKET = /#\[\[task-status\/([^\]]+)\]\]/;
var STATUS_PLAIN = /#task-status\/(\S+)/;
function dueLabel(raw) {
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
    if (hooked !== void 0) return hooked ?? null;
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
    refCount: (raw[":block/_refs"] ?? []).length
  };
}
function columnFrom(raw, statusOf) {
  const cards = [...raw[":block/children"] ?? []].sort(byOrder).map((card) => cardFrom(card, statusOf));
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
      card.open,
      card.status,
      card.due?.raw ?? null,
      card.refCount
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
function boardFromPull(pull, { statusOf } = {}) {
  if (!pull) return null;
  const columns = [...pull[":block/children"] ?? []].sort(byOrder).map((column) => columnFrom(column, statusOf));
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
function dropIndex(midpoints, position2) {
  let index = 0;
  for (const midpoint of midpoints) {
    if (position2 > midpoint) index += 1;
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
  if ((event.code === "Slash" || event.key === "/") && !shift && !alt) return { type: "filter" };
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
  if (event.code === "Space" && !shift && !alt) return { type: "toggle-children" };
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

// src/view/chips.js
var MONTHS2 = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
var DATE_RE = /([A-Z][a-z]+) (\d{1,2})(?:st|nd|rd|th), (\d{4})/;
function parseRoamDate(raw) {
  const match = DATE_RE.exec(String(raw ?? ""));
  if (!match) return null;
  const month = MONTHS2.indexOf(match[1]);
  if (month < 0) return null;
  return new Date(Number(match[3]), month, Number(match[2]));
}
function isOverdue(due, today) {
  const date = parseRoamDate(due?.raw);
  if (!date) return false;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return date < start;
}
function isDone(card) {
  return card?.marker === "DONE";
}
function chipsFor(card, today = /* @__PURE__ */ new Date()) {
  const chips = [];
  if (card.marker === "TODO" || card.marker === "DONE") {
    chips.push({ kind: "marker", text: card.marker, done: card.marker === "DONE" });
  }
  if (card.status) chips.push({ kind: "status", text: String(card.status) });
  if (card.due?.label) {
    chips.push({ kind: "due", text: card.due.label, overdue: !isDone(card) && isOverdue(card.due, today) });
  }
  if (card.childTodo?.total > 0) {
    chips.push({ kind: "children", text: `${card.childTodo.done}/${card.childTodo.total}` });
  } else if (card.childCount > 0) {
    chips.push({ kind: "children", text: String(card.childCount) });
  }
  if (card.refCount > 0) chips.push({ kind: "refs", text: `↗ ${card.refCount}` });
  return chips;
}

// src/view/filter.js
function matchesFilter(string, query) {
  const needle = String(query ?? "").trim().toLowerCase();
  if (!needle) return true;
  return String(string ?? "").toLowerCase().includes(needle);
}
function escapeStep({ filterQuery, hasSelection }) {
  if (filterQuery) return "clear-filter";
  return hasSelection ? "clear-selection" : "none";
}

// src/view/column.js
function wipState(count, limit) {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return { text: String(count), over: false };
  return { text: `${count}/${n}`, over: count > n };
}
function parseWipInput(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { clear: true };
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1) return null;
  return { value: n };
}
function bindingLabel(value, available = {}) {
  if (!value) return null;
  if (value === "done") return { text: "→ Done", off: false };
  if (typeof value === "string" && value.startsWith("status:")) {
    if (!available.tst) return { text: "binding off: Task Status Tags not running", off: true };
    return { text: `→ ${value.slice(7)}`, off: false };
  }
  return null;
}
function withWip(wip, uid, parsed) {
  const next = { ...wip ?? {} };
  if (parsed.clear) delete next[uid];
  else next[uid] = parsed.value;
  return next;
}
function withBind(bind, uid, value) {
  const next = { ...bind ?? {} };
  if (value) next[uid] = value;
  else delete next[uid];
  return next;
}
function withoutCollapsed(collapsed, uid) {
  return (collapsed ?? []).filter((item) => item !== uid);
}
function withCollapsed(collapsed, uid) {
  const list = collapsed ?? [];
  return list.includes(uid) ? list : [...list, uid];
}

// src/view.js
var STOP_EVENTS = ["mousedown", "mouseup", "click", "pointerdown", "pointerup", "dblclick"];
var TOAST_MS = 4e3;
var PENDING_MS = 3e3;
var NO_BINDINGS = { bt: false, tst: false, statuses: [] };
var READONLY_HINT = "Board metadata is from a newer version";
var BoardView = class {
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
    this.expanded = /* @__PURE__ */ new Set();
    this.filterQuery = "";
    this.menu = null;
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
    const chips = chipsFor(card, /* @__PURE__ */ new Date());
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
    menuButton.textContent = "⋯";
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
    const liveCards = /* @__PURE__ */ new Set();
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
      button.textContent = (checked === null ? "" : checked ? "● " : "○ ") + text;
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
    const wipButton = item("WIP limit…", () => {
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
      }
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
        marker: markerOf(string),
        status: null,
        due: null,
        refCount: 0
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
function planAddColumns(model, titles, uids) {
  const clean = (titles ?? []).map((title) => String(title ?? "").replace(/\s*[\r\n]+\s*/g, " ").trim());
  if (!clean.length || !Array.isArray(uids) || uids.length !== clean.length || uids.some((uid) => !uid)) return null;
  return {
    writes: [{ op: "markdown", parent: model.uid, order: "last", markdown: clean.map((title) => `- ${title}`).join("\n"), uids }],
    apply(current) {
      const next = cloneModel(current);
      clean.forEach((title, i) => next.columns.push({ uid: uids[i], title, order: next.columns.length, cards: [] }));
      return finish(next);
    }
  };
}

// src/source/native-children.js
var native_children_default = {
  kind: "native-children",
  pattern: BOARD_PATTERN,
  read(boardUid, api = globalThis.roamAlphaAPI, options) {
    return boardFromPull(api.data.pull(BOARD_PATTERN, [":block/uid", boardUid]), options);
  },
  planMove: planMoveCard,
  planMoveColumn,
  planAdd: planAddCard,
  planAddColumn,
  planAddColumns,
  async execute(write, api = globalThis.roamAlphaAPI) {
    const location = { "parent-uid": write.parent, order: write.order };
    if (write.op === "move") {
      await api.data.block.move({ location, block: { uid: write.uid } });
    } else if (write.op === "create") {
      await api.data.block.create({ location, block: { uid: write.uid, string: write.string ?? "" } });
    } else if (write.op === "markdown") {
      await api.data.block.fromMarkdown({ location, "markdown-string": write.markdown });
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
  constructor(uid, { api, source, statusOf = null, afterMove = null }) {
    this.uid = uid;
    this.statusOf = statusOf;
    this.afterMove = afterMove;
    this.api = api;
    this.source = source;
    this.views = /* @__PURE__ */ new Set();
    this.entity = `[:block/uid ${JSON.stringify(uid)}]`;
    this.model = source.read(uid, api, { statusOf });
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
      next = this.source.read(this.uid, this.api, { statusOf: this.statusOf });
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
  async move(cardUid, toColumnUid, finalIndex) {
    let fromColumnUid = null;
    const result = await this.enqueue((model) => {
      fromColumnUid = indexOfCard(model, cardUid)?.column.uid ?? null;
      return this.source.planMove(model, cardUid, toColumnUid, finalIndex);
    });
    if (result.ok && this.afterMove && fromColumnUid && fromColumnUid !== toColumnUid) {
      try {
        await this.afterMove(cardUid, toColumnUid);
      } catch (error) {
        console.warn("[plexus-kanban] After-move hook failed", this.uid, error);
        this.emit("toast", { message: `binding off: ${error?.message || error}` });
      }
    }
    return result;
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
  async addColumns(titles) {
    const list = Array.isArray(titles) ? titles : [];
    const uids = list.map(() => this.newUid());
    const result = await this.enqueue((model) => this.source.planAddColumns(model, list, uids));
    return result.ok ? { ok: true, uids } : result;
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
          const fresh = await this.source.read(this.uid, this.api, { statusOf: this.statusOf });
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
function getSession(uid, { api = globalThis.roamAlphaAPI, source = native_children_default, statusOf, afterMove } = {}) {
  let session = registry.get(uid);
  if (!session) {
    session = new BoardSession(uid, { api, source, statusOf, afterMove });
    registry.set(uid, session);
  } else if (afterMove) {
    session.afterMove = afterMove;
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
function peekSession(uid) {
  return registry.get(uid) ?? null;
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
function bindingToast(binding, reason) {
  if (reason === "unavailable") {
    return `binding off: ${binding === "done" ? "Better Tasks" : "Task Status Tags"} not running`;
  }
  return `binding off: ${reason}`;
}
function installDiscovery(lifecycle, {
  version = "development",
  doc = globalThis.document,
  api = globalThis.roamAlphaAPI,
  win = globalThis.window ?? globalThis,
  Observer = globalThis.MutationObserver,
  storage,
  meta = createMetadata({ api }),
  bindings = createBindings({ win, api })
} = {}) {
  const entries = /* @__PURE__ */ new Map();
  const warned = /* @__PURE__ */ new Set();
  const reasons = /* @__PURE__ */ new WeakMap();
  const listeners = /* @__PURE__ */ new Map();
  const on = (event, fn) => {
    let set = listeners.get(event);
    if (!set) listeners.set(event, set = /* @__PURE__ */ new Set());
    set.add(fn);
    return () => set.delete(fn);
  };
  const emit = (event, payload) => {
    for (const fn of [...listeners.get(event) ?? []]) {
      try {
        fn(payload);
      } catch (error) {
        console.warn("[plexus-kanban] Listener failed", event, error);
      }
    }
  };
  const statusOf = (text) => {
    const tags = win?.RoamTaskStatusTags;
    if (typeof tags?.statusOf !== "function") return void 0;
    return tags.statusOf(text) ?? null;
  };
  const openSession = (uid) => getSession(uid, {
    api,
    statusOf,
    afterMove: async (cardUid, toColumnUid) => {
      const binding = meta.get(uid).bind?.[toColumnUid];
      if (!binding) return;
      const session = sessionFor(uid);
      const found = session?.model ? indexOfCard(session.model, cardUid) : null;
      if (!found) return;
      const result = await bindings.apply(binding, found.card);
      if (!result.ok) session.emit("toast", { message: bindingToast(binding, result.reason) });
    }
  });
  const markNative = (el, uid, error, reason = "failed") => {
    el.classList.remove("pk-claimed");
    el.classList.add("pk-native");
    reasons.set(el, reason);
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
      entry.off?.();
      entry.view.dispose();
    } finally {
      entry.session.removeView(entry.view);
      emit("unmount", { boardUid: entry.uid });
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
      if (meta.get(uid).native === true) return markNative(el, uid, null, "meta");
      session = openSession(uid);
      if (!session.model) throw new Error("board model unavailable");
      const surface = surfaceOf(el);
      view = new BoardView({ ...viewOptions({ nativeBoard: el, model: session.model, surface, api, session }), meta, bindings, boardUid: uid });
      session.addView(view);
      el.classList.add("pk-claimed");
      const off = session.on("change", () => emit("change", { boardUid: uid }));
      entries.set(el, { view, session, uid, off });
      emit("mount", { boardUid: uid, surface });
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
  const onMetaChange = () => {
    for (const [el, entry] of [...entries]) {
      if (meta.get(entry.uid).native !== true) continue;
      try {
        release(el, entry);
      } catch (error) {
        console.warn("[plexus-kanban] View cleanup failed", entry.uid, error);
      }
      markNative(el, entry.uid, null, "meta");
    }
    for (const el of [...doc.querySelectorAll(".kanban-board.pk-native")]) {
      if (reasons.get(el) !== "meta") continue;
      const uid = boardUidOf(el);
      if (!uid || meta.get(uid).native === true) continue;
      el.classList.remove("pk-native");
      reasons.delete(el);
      claimBoard(el);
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
    offMeta();
    meta.dispose();
    disposeAllSessions();
    listeners.clear();
    for (const board of doc.querySelectorAll(".kanban-board")) board.classList.remove("pk-claimed", "pk-native");
    delete globalThis.__PK_DIAG;
    delete globalThis.__PLEXUS_KANBAN_VERSION;
  };
  const offMeta = meta.on("change", onMetaChange);
  globalThis.__PLEXUS_KANBAN_VERSION = version;
  globalThis.__PK_DIAG = { version, views: () => entries.size, sessions: () => sessionCount(), session: (uid) => sessionFor(uid) };
  lifecycle.add(releaseAll);
  lifecycle.observer(new Observer(scanAdded), doc.body, { childList: true, subtree: true });
  for (const board of doc.querySelectorAll(".kanban-board")) claimBoard(board);
  return { claimBoard, scanAdded, releaseAll, meta, bindings, on, session: openSession };
}

// src/public-api.js
var API_VERSION = 1;
var API_EVENTS = Object.freeze(["change", "mount", "unmount"]);
var CAPABILITIES = Object.freeze(["boards", "move", "add", "wip"]);
var EVENTS = new Set(API_EVENTS);
var LIST_QUERY = `[:find ?uid ?s ?pu ?pt :where [?b :block/string ?s] [(re-pattern "(?i)kanban") ?re] [(re-find ?re ?s)] [?b :block/uid ?uid] [?b :block/page ?p] [?p :block/uid ?pu] [?p :node/title ?pt]]`;
var COUNT_PATTERN = "[{:block/children [:block/uid {:block/children [:block/uid]}]}]";
var PARENTS_PATTERN = "[:block/uid :block/string {:block/parents [:block/uid :block/string]}]";
var DEPTH_PATTERN = "[:block/uid {:block/parents [:block/uid]}]";
var bareUid = (raw) => String(raw ?? "").trim().replace(/^\(\(/, "").replace(/\)\)$/, "");
function positionToIndex(position2) {
  if (position2 === void 0 || position2 === null || position2 === "bottom") return Infinity;
  if (position2 === "top") return 0;
  const number = Number(position2);
  return Number.isFinite(number) ? number : Infinity;
}
function fire(win, type, detail) {
  try {
    const Ctor = win.CustomEvent ?? globalThis.CustomEvent;
    if (typeof win.dispatchEvent !== "function" || typeof Ctor !== "function") return;
    win.dispatchEvent(new Ctor(type, { detail }));
  } catch {
  }
}
function createPublicApi({ api = globalThis.roamAlphaAPI, version = "development", openSession, peekSession: peekSession2, meta, events }) {
  const pull = (pattern, uid) => api.data.pull(pattern, [":block/uid", uid]);
  const stringOf = (uid) => pull("[:block/string]", uid)?.[":block/string"];
  const boardOf = (raw) => {
    const uid = bareUid(raw);
    if (!uid) return null;
    const hit = pull(PARENTS_PATTERN, uid);
    if (!hit) return null;
    if (isBoardString(hit[":block/string"])) return uid;
    const boards = (hit[":block/parents"] ?? []).filter((parent) => isBoardString(parent[":block/string"]));
    if (boards.length <= 1) return boards[0]?.[":block/uid"] ?? null;
    const depth = (parent) => (pull(DEPTH_PATTERN, parent[":block/uid"])?.[":block/parents"] ?? []).length;
    return boards.reduce((best, parent) => depth(parent) > depth(best) ? parent : best)[":block/uid"];
  };
  const withSession = async (boardUid, fn) => {
    const existed = peekSession2(boardUid);
    const session = openSession(boardUid);
    try {
      return await fn(session);
    } finally {
      if (!existed && session.views.size === 0) session.dispose();
    }
  };
  const findColumn = (model, ref) => {
    const wanted = String(ref ?? "");
    const bare = bareUid(wanted);
    return indexOfColumn(model, bare)?.column ?? model.columns.find((column) => column.title === wanted) ?? null;
  };
  const readBoard = (session, boardUid) => {
    const model = session.model;
    if (!model) return null;
    const view = meta.get(boardUid);
    return {
      uid: model.uid,
      columns: model.columns.map((column) => ({
        uid: column.uid,
        title: column.title,
        wip: view.wip?.[column.uid] ?? null,
        binding: view.bind?.[column.uid] ?? null,
        cards: column.cards.map((card) => ({
          uid: card.uid,
          string: card.string,
          marker: card.marker,
          status: card.status ?? null,
          due: card.due ?? null,
          children: { done: card.childTodo.done, total: card.childTodo.total }
        }))
      }))
    };
  };
  const listeners = /* @__PURE__ */ new Map();
  const on = (event, fn) => {
    if (!EVENTS.has(event) || typeof fn !== "function") return () => {
    };
    let set = listeners.get(event);
    if (!set) listeners.set(event, set = /* @__PURE__ */ new Set());
    set.add(fn);
    return () => set.delete(fn);
  };
  const offs = API_EVENTS.map((event) => events?.on?.(event, (payload) => {
    for (const fn of [...listeners.get(event) ?? []]) {
      try {
        fn(payload);
      } catch (error) {
        console.warn("[plexus-kanban] Listener failed", event, error);
      }
    }
  }));
  const publicApi = {
    apiVersion: API_VERSION,
    version,
    capabilities: [...CAPABILITIES],
    isAvailable: () => true,
    listBoards({ pageUid } = {}) {
      const rows = api.data.q(LIST_QUERY) ?? [];
      const out = [];
      for (const [uid, string, pUid, pageTitle] of rows) {
        if (!isBoardString(string) || pageUid && pUid !== bareUid(pageUid)) continue;
        const tree = pull(COUNT_PATTERN, uid);
        const columns = tree?.[":block/children"] ?? [];
        const cards = columns.reduce((sum, column) => sum + (column[":block/children"]?.length ?? 0), 0);
        out.push({ uid, pageUid: pUid, pageTitle, columns: columns.length, cards });
      }
      return out;
    },
    boardOf,
    read(boardUid) {
      const uid = bareUid(boardUid);
      if (!isBoardString(stringOf(uid))) return null;
      const existed = peekSession2(uid);
      const session = openSession(uid);
      try {
        return readBoard(session, uid);
      } finally {
        if (!existed && session.views.size === 0) session.dispose();
      }
    },
    async moveCard({ uid, toColumn, position: position2 } = {}) {
      const cardUid = bareUid(uid);
      const boardUid = boardOf(cardUid);
      if (!boardUid || boardUid === cardUid) return { ok: false, reason: "no-card" };
      return withSession(boardUid, async (session) => {
        if (!indexOfCard(session.model, cardUid)) return { ok: false, reason: "no-card" };
        const column = findColumn(session.model, toColumn);
        if (!column) return { ok: false, reason: "no-column" };
        return session.move(cardUid, column.uid, positionToIndex(position2));
      });
    },
    async addCard({ boardUid, column, string = "", position: position2 } = {}) {
      const uid = bareUid(boardUid);
      if (!isBoardString(stringOf(uid))) return { ok: false, reason: "no-board" };
      return withSession(uid, async (session) => {
        const target = findColumn(session.model, column);
        if (!target) return { ok: false, reason: "no-column" };
        return session.addCard(target.uid, positionToIndex(position2), String(string ?? ""));
      });
    },
    async addColumn({ boardUid, title = "", position: position2 } = {}) {
      const uid = bareUid(boardUid);
      if (!isBoardString(stringOf(uid))) return { ok: false, reason: "no-board" };
      return withSession(uid, (session) => session.addColumn(positionToIndex(position2), String(title ?? "")));
    },
    async open(boardUid, { sidebar = false } = {}) {
      const uid = bareUid(boardUid);
      const ui = api.ui;
      if (sidebar) await ui.rightSidebar.addWindow({ window: { type: "block", "block-uid": uid } });
      else await ui.mainWindow.openBlock({ block: { uid } });
      return { ok: true };
    },
    on
  };
  Object.defineProperty(publicApi, "dispose", { value: () => offs.forEach((off) => off?.()), enumerable: false });
  return Object.freeze(publicApi);
}
function installPublicApi(lifecycle, deps, { win = globalThis.window ?? globalThis } = {}) {
  const api = createPublicApi(deps);
  win.PlexusKanban = api;
  fire(win, "plexus-kanban:ready", { apiVersion: API_VERSION });
  lifecycle.add(() => {
    api.dispose();
    if (win.PlexusKanban !== api) return;
    delete win.PlexusKanban;
    fire(win, "plexus-kanban:unload", { apiVersion: API_VERSION });
  });
  return api;
}

// src/ai-tools.js
var AI_TOOLS_KEY = "plexus-kanban";
var LIST_CAP = 200;
var str = (description) => ({ type: "string", description });
var position = { description: 'Where in the column: "top", "bottom" (default) or a zero-based number.', anyOf: [{ type: "string" }, { type: "number" }] };
function createAiTools(kanban) {
  const list = {
    name: "kanban_list_boards",
    scope: "read",
    description: "Lists the Kanban boards in this graph with uid, page, column count and card count. Use it first to find a board uid.",
    inputSchema: {
      type: "object",
      properties: { page: str("Only boards whose page title contains this text (case-insensitive), or this page uid.") },
      additionalProperties: false
    },
    handler(args) {
      const needle = String(args?.page ?? "").trim().toLowerCase();
      const rows = kanban.listBoards().filter((row) => !needle || row.pageUid === bareUid(needle) || String(row.pageTitle ?? "").toLowerCase().includes(needle));
      return { boards: rows.slice(0, LIST_CAP), count: rows.length, truncated: rows.length > LIST_CAP };
    }
  };
  const read = {
    name: "kanban_read_board",
    scope: "read",
    description: "Reads one Kanban board: its columns (uid, title, WIP limit, binding) and each column's cards (uid, text, task marker, status, due date, checklist progress).",
    inputSchema: {
      type: "object",
      properties: { board: str("Board block uid, with or without (( )). Get it from kanban_list_boards.") },
      required: ["board"],
      additionalProperties: false
    },
    handler(args) {
      const board = kanban.read(args?.board);
      if (!board) throw new Error(`Not a Kanban board: ${args?.board}`);
      return board;
    }
  };
  const move = {
    name: "kanban_move_card",
    scope: "edit",
    description: "Moves a card to a column (uid or exact title) of its board. A column bound to Done or a task status updates the task as well.",
    inputSchema: {
      type: "object",
      properties: { card: str("Card block uid, with or without (( )). "), column: str("Target column uid or exact column title."), position },
      required: ["card", "column"],
      additionalProperties: false
    },
    async handler(args) {
      const result = await kanban.moveCard({ uid: args?.card, toColumn: args?.column, position: args?.position });
      if (!result.ok) throw new Error(`Card not moved: ${result.reason}`);
      return { moved: true };
    }
  };
  const add = {
    name: "kanban_add_card",
    scope: "edit",
    description: "Adds a card with the given text to a column (uid or exact title) of a board. Returns the new card uid.",
    inputSchema: {
      type: "object",
      properties: { board: str("Board block uid, with or without (( ))."), column: str("Column uid or exact column title."), text: str("Card text."), position },
      required: ["board", "column", "text"],
      additionalProperties: false
    },
    async handler(args) {
      const result = await kanban.addCard({ boardUid: args?.board, column: args?.column, string: args?.text, position: args?.position });
      if (!result.ok) throw new Error(`Card not added: ${result.reason}`);
      return { uid: result.uid };
    }
  };
  return [list, read, move, add];
}
var AI_META = Object.freeze({
  name: "Plexus Kanban",
  description: "Kanban boards on native {{[[kanban]]}} blocks: columns are child blocks and cards are their children."
});
function installAiTools(lifecycle, extensionAPI, kanban, { win = globalThis.window ?? globalThis } = {}) {
  const tools = createAiTools(kanban);
  const ai = extensionAPI?.ai;
  if (typeof ai?.addTool === "function") {
    const added = [];
    for (const tool of tools) {
      try {
        ai.addTool({ name: tool.name, description: tool.description, scope: tool.scope, inputSchema: tool.inputSchema, handler: tool.handler });
        added.push(tool.name);
      } catch (error) {
        console.warn("[plexus-kanban] AI tool not registered", tool.name, error);
      }
    }
    lifecycle.add(() => {
      for (const name of added.splice(0)) {
        try {
          ai.removeTool?.({ name });
        } catch {
        }
      }
    });
  }
  try {
    win.RoamExtensionTools ?? (win.RoamExtensionTools = {});
    const entry = { ...AI_META, tools: tools.map((tool) => ({ name: tool.name, description: tool.description, scope: tool.scope, inputSchema: tool.inputSchema, execute: tool.handler })) };
    win.RoamExtensionTools[AI_TOOLS_KEY] = entry;
    lifecycle.add(() => {
      try {
        if (win.RoamExtensionTools?.[AI_TOOLS_KEY] === entry) delete win.RoamExtensionTools[AI_TOOLS_KEY];
      } catch {
      }
    });
  } catch {
  }
  return tools;
}

// src/extension.js
var VERSION = "0.1.0";
var COMMAND_LABEL = "Plexus Kanban: Native view for this board";
var activeLifecycle = null;
function boardOfFocusTarget(target) {
  const root = target?.closest?.(".pk-root");
  if (root) return { board: root.dataset?.boardUid ?? null };
  const native = target?.closest?.(".kanban-board");
  if (native) return { board: boardUidOf(native) };
  if (target?.closest?.(".bp3-portal, .bp3-overlay, .rm-command-palette")) return null;
  return { board: null };
}
async function toggleNative({ api, doc, kanban, meta, lastBoard = null }) {
  let boardUid = null;
  try {
    const focused = api.ui?.getFocusedBlock?.()?.["block-uid"];
    if (focused) boardUid = kanban.boardOf(focused);
  } catch (error) {
    console.warn("[plexus-kanban] Focused block lookup failed", error);
  }
  if (!boardUid) boardUid = doc?.activeElement?.closest?.(".pk-root")?.dataset?.boardUid ?? null;
  if (!boardUid) boardUid = lastBoard;
  if (!boardUid) {
    console.info("[plexus-kanban] No board has focus");
    return { ok: false, reason: "no-board" };
  }
  return meta.set(boardUid, { native: !meta.get(boardUid).native });
}
async function onload({ extensionAPI, extension }) {
  if (!extensionAPI) throw new TypeError("Roam did not provide extensionAPI");
  if (activeLifecycle) await activeLifecycle.dispose();
  const lifecycle = createLifecycle();
  activeLifecycle = lifecycle;
  try {
    installGuard(lifecycle);
    const version = extension?.version || VERSION;
    const api = globalThis.roamAlphaAPI;
    const discovery = installDiscovery(lifecycle, { version });
    const kanban = installPublicApi(lifecycle, {
      api,
      version,
      openSession: discovery.session,
      peekSession,
      meta: discovery.meta,
      events: { on: discovery.on }
    });
    installAiTools(lifecycle, extensionAPI, kanban);
    let lastBoard = null;
    if (typeof globalThis.document?.addEventListener === "function") {
      lifecycle.event(globalThis.document, "focusin", (event) => {
        const hit = boardOfFocusTarget(event.target);
        if (hit) lastBoard = hit.board;
      }, true);
    }
    if (extensionAPI.ui?.commandPalette) {
      await lifecycle.command(extensionAPI.ui.commandPalette, {
        label: COMMAND_LABEL,
        callback: () => toggleNative({ api, doc: globalThis.document, kanban, meta: discovery.meta, lastBoard })
      });
    }
    console.info(`[plexus-kanban] Loaded v${version}`);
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
  boardOfFocusTarget,
  extension_default as default,
  onload,
  onunload,
  toggleNative
};
