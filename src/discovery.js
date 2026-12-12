import { createBindings } from "./bindings.js";
import { createMetadata } from "./metadata.js";
import { indexOfCard, isBoardString } from "./model/board.js";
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

export function bindingToast(binding, reason) {
  if (reason === "unavailable") {
    return `binding off: ${binding === "done" ? "Better Tasks" : "Task Status Tags"} not running`;
  }
  return `binding off: ${reason}`;
}

export function installDiscovery(lifecycle, {
  version = "development",
  doc = globalThis.document,
  api = globalThis.roamAlphaAPI,
  win = globalThis.window ?? globalThis,
  Observer = globalThis.MutationObserver,
  storage,
  meta = createMetadata({ api }),
  bindings = createBindings({ win, api }),
} = {}) {
  const entries = new Map();
  const warned = new Set();
  const reasons = new WeakMap();
  const listeners = new Map();

  const on = (event, fn) => {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  };
  const emit = (event, payload) => {
    for (const fn of [...(listeners.get(event) ?? [])]) {
      try {
        fn(payload);
      } catch (error) {
        console.warn("[plexus-kanban] Listener failed", event, error);
      }
    }
  };

  const statusOf = (text) => {
    const tags = win?.RoamTaskStatusTags;
    if (typeof tags?.statusOf !== "function") return undefined;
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
    },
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
        try { view.dispose(); } catch { /* already failing */ }
        session?.views.delete(view);
      }
      if (session && session.views.size === 0) {
        try { session.dispose(); } catch { /* already failing */ }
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
