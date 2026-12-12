import { isBoardString } from "./model/board.js";
import { BoardView } from "./view.js";
import { disposeAllSessions, getSession, sessionCount, sessionFor } from "./session.js";

export const GUARD_CSS = ".kanban-board:not(.pk-native):not(.pk-claimed){visibility:hidden}.kanban-board.pk-claimed{display:none}";

export function installGuard(lifecycle, doc = globalThis.document) {
  const style = doc.createElement("style");
  style.id = "pk-guard";
  style.textContent = GUARD_CSS;
  lifecycle.node(style, doc.head);
  return style;
}

export function boardUidOf(el) {
  let node = el?.parentElement ?? null;
  while (node) {
    const data = node.dataset;
    if (data?.uid) return data.uid;
    if (data?.blockUid) return data.blockUid;
    node = node.parentElement ?? null;
  }
  return null;
}

export function surfaceOf(el) {
  if (el.closest(".bp3-portal, .bp3-popover, .bp3-tooltip")) return "preview";
  if (el.closest("#right-sidebar")) return "sidebar";
  if (el.closest(".rm-embed-container")) return "embed";
  if (el.closest(".rm-block-ref")) return "ref";
  return "main";
}

export function shouldCollapse({ open, surface, flag }) {
  return open === true && surface !== "preview" && (flag === null || flag === undefined);
}

export function viewOptions({ nativeBoard, model, surface, api, session }) {
  return { nativeBoard, model, surface, api, session, readOnly: surface === "preview" };
}

export function installDiscovery(lifecycle, {
  version = "development",
  doc = globalThis.document,
  api = globalThis.roamAlphaAPI,
  Observer = globalThis.MutationObserver,
  storage,
} = {}) {
  const entries = new Map();
  const warned = new Set();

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
        try { view.dispose(); } catch { /* already failing */ }
        session?.views.delete(view);
      }
      if (session && session.views.size === 0) {
        try { session.dispose(); } catch { /* already failing */ }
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
