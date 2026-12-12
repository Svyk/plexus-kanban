export const METADATA_TITLE = "roam/plexus-kanban/metadata";
export const SCHEMA = 1;

const BOARD_KEY = "plexus-kanban/board::";
const WATCH_PATTERN = "[:block/uid {:block/children [:block/uid :block/string {:block/children [:block/uid :block/string]}]}]";
const WATCH_ENTITY = `[:node/title ${JSON.stringify(METADATA_TITLE)}]`;
const BOOT_QUERY = `[:find (pull ?b [:block/uid :block/string {:block/children [:block/uid :block/string]}]) :where [?p :node/title ${JSON.stringify(METADATA_TITLE)}] [?b :block/page ?p] [?b :block/string ?s] [(clojure.string/starts-with? ?s "${BOARD_KEY}")]]`;

const defaults = () => ({ fullWidth: false, native: false, wip: {}, bind: {}, collapsed: [], cardChildren: "count" });

const isPlainObject = (value) => value != null && typeof value === "object" && !Array.isArray(value);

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

// data.q pulls come back with bare keys (string, uid, children); data.pull keeps :block/ keys.
const field = (raw, name) => raw?.[`:block/${name}`] ?? raw?.[name];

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

const serialize = (view) => JSON.stringify(view);

function prune(view, live) {
  if (!Array.isArray(live)) return view;
  const keep = new Set(live);
  const only = (map) => Object.fromEntries(Object.entries(map).filter(([uid]) => keep.has(uid)));
  return { ...view, wip: only(view.wip), bind: only(view.bind), collapsed: view.collapsed.filter((uid) => keep.has(uid)) };
}

export function createMetadata({ api = globalThis.roamAlphaAPI } = {}) {
  const records = new Map();
  const listeners = new Set();
  const chains = new Map();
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
    const next = new Map();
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
    pagePromise ??= (async () => {
      let page = api.data.pull("[:block/uid]", [":node/title", METADATA_TITLE]);
      if (!page) {
        await api.data.page.create({ page: { title: METADATA_TITLE } });
        page = api.data.pull("[:block/uid]", [":node/title", METADATA_TITLE]);
      }
      if (!page) throw new Error("metadata page unavailable");
      return page[":block/uid"];
    })();
    pagePromise.catch(() => { pagePromise = null; });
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
      chains.set(boardUid, run.catch(() => {}));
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
      if (event !== "change") return () => {};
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
    },
  };
}
