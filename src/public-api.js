import { indexOfCard, indexOfColumn, isBoardString } from "./model/board.js";

export const API_VERSION = 1;
export const API_EVENTS = Object.freeze(["change", "mount", "unmount"]);
export const CAPABILITIES = Object.freeze(["boards", "move", "add", "wip"]);

const EVENTS = new Set(API_EVENTS);
const LIST_QUERY = `[:find ?uid ?s ?pu ?pt :where [?b :block/string ?s] [(re-pattern "(?i)kanban") ?re] [(re-find ?re ?s)] [?b :block/uid ?uid] [?b :block/page ?p] [?p :block/uid ?pu] [?p :node/title ?pt]]`;
const COUNT_PATTERN = "[{:block/children [:block/uid {:block/children [:block/uid]}]}]";
const PARENTS_PATTERN = "[:block/uid :block/string {:block/parents [:block/uid :block/string]}]";
const DEPTH_PATTERN = "[:block/uid {:block/parents [:block/uid]}]";

export const bareUid = (raw) => String(raw ?? "").trim().replace(/^\(\(/, "").replace(/\)\)$/, "");

export function positionToIndex(position) {
  if (position === undefined || position === null || position === "bottom") return Infinity;
  if (position === "top") return 0;
  const number = Number(position);
  return Number.isFinite(number) ? number : Infinity;
}

function fire(win, type, detail) {
  try {
    const Ctor = win.CustomEvent ?? globalThis.CustomEvent;
    if (typeof win.dispatchEvent !== "function" || typeof Ctor !== "function") return;
    win.dispatchEvent(new Ctor(type, { detail }));
  } catch {
    // A missing CustomEvent must not block install or unload.
  }
}

export function createPublicApi({ api = globalThis.roamAlphaAPI, version = "development", openSession, peekSession, meta, events }) {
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
    return boards.reduce((best, parent) => (depth(parent) > depth(best) ? parent : best))[":block/uid"];
  };

  const withSession = async (boardUid, fn) => {
    const existed = peekSession(boardUid);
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
          children: { done: card.childTodo.done, total: card.childTodo.total },
        })),
      })),
    };
  };

  const listeners = new Map();
  const on = (event, fn) => {
    if (!EVENTS.has(event) || typeof fn !== "function") return () => {};
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  };
  const offs = API_EVENTS.map((event) => events?.on?.(event, (payload) => {
    for (const fn of [...(listeners.get(event) ?? [])]) {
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
        if (!isBoardString(string) || (pageUid && pUid !== bareUid(pageUid))) continue;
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
      const existed = peekSession(uid);
      const session = openSession(uid);
      try {
        return readBoard(session, uid);
      } finally {
        if (!existed && session.views.size === 0) session.dispose();
      }
    },

    async moveCard({ uid, toColumn, position } = {}) {
      const cardUid = bareUid(uid);
      const boardUid = boardOf(cardUid);
      if (!boardUid || boardUid === cardUid) return { ok: false, reason: "no-card" };
      return withSession(boardUid, async (session) => {
        if (!indexOfCard(session.model, cardUid)) return { ok: false, reason: "no-card" };
        const column = findColumn(session.model, toColumn);
        if (!column) return { ok: false, reason: "no-column" };
        return session.move(cardUid, column.uid, positionToIndex(position));
      });
    },

    async addCard({ boardUid, column, string = "", position } = {}) {
      const uid = bareUid(boardUid);
      if (!isBoardString(stringOf(uid))) return { ok: false, reason: "no-board" };
      return withSession(uid, async (session) => {
        const target = findColumn(session.model, column);
        if (!target) return { ok: false, reason: "no-column" };
        return session.addCard(target.uid, positionToIndex(position), String(string ?? ""));
      });
    },

    async addColumn({ boardUid, title = "", position } = {}) {
      const uid = bareUid(boardUid);
      if (!isBoardString(stringOf(uid))) return { ok: false, reason: "no-board" };
      return withSession(uid, (session) => session.addColumn(positionToIndex(position), String(title ?? "")));
    },

    async open(boardUid, { sidebar = false } = {}) {
      const uid = bareUid(boardUid);
      const ui = api.ui;
      if (sidebar) await ui.rightSidebar.addWindow({ window: { type: "block", "block-uid": uid } });
      else await ui.mainWindow.openBlock({ block: { uid } });
      return { ok: true };
    },

    on,
  };

  Object.defineProperty(publicApi, "dispose", { value: () => offs.forEach((off) => off?.()), enumerable: false });
  return Object.freeze(publicApi);
}

export function installPublicApi(lifecycle, deps, { win = globalThis.window ?? globalThis } = {}) {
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
