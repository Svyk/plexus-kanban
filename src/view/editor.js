const NO_EDITOR_SELECTOR = "a, .rm-page-ref, .rm-block-ref, .rm-tag, input, button, .rm-xparser-default-alias, [data-link-uid]";
const MENU_SELECTOR = ".rm-autocomplete__results";

export function shouldInterceptEnter({ key, shift, alt, meta, ctrl, composing, menuOpen }) {
  return key === "Enter" && !shift && !alt && !meta && !ctrl && !composing && !menuOpen;
}

export function clickOpensEditor(targetChain) {
  for (const el of targetChain ?? []) {
    if (typeof el?.matches === "function" && el.matches(NO_EDITOR_SELECTOR)) return false;
  }
  return true;
}

export function adjacentRowIndex(rowIndex, count) {
  if (count <= 0) return -1;
  return Math.min(Math.max(rowIndex, 0), count - 1);
}

export function isTitleKeyBlocked({ key, shift, alt, meta, ctrl, menuOpen }) {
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

export { chainOf };

const frame = (win) => new Promise((resolve) => (win.requestAnimationFrame ? win.requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

export class Editor {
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
      menuOpen,
    };
    // Roam does not reliably leave a renderBlock editor on Escape; with no menu open, Escape is ours.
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
      this.close().then(() => (spot ? view.addCardAt(spot.column.uid, spot.rowIndex + 1) : null));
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
}
