import { indexOfCard } from "./model/board.js";
import nativeChildren from "./source/native-children.js";
import { withBoardLock } from "./write-lock.js";

const registry = new Map();

const keyOf = (model) => model.renderKey ?? model.fingerprint;

class BoardSession {
  constructor(uid, { api, source, statusOf = null, afterMove = null }) {
    this.uid = uid;
    this.statusOf = statusOf;
    this.afterMove = afterMove;
    this.api = api;
    this.source = source;
    this.views = new Set();
    this.entity = `[:block/uid ${JSON.stringify(uid)}]`;
    this.model = source.read(uid, api, { statusOf });
    this.listeners = new Map();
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
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  emit(event, payload) {
    for (const fn of [...(this.listeners.get(event) ?? [])]) {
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
    this.queue = run.catch(() => {});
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
        globalThis.navigator,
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
}

export function getSession(uid, { api = globalThis.roamAlphaAPI, source = nativeChildren, statusOf, afterMove } = {}) {
  let session = registry.get(uid);
  if (!session) {
    session = new BoardSession(uid, { api, source, statusOf, afterMove });
    registry.set(uid, session);
  } else if (afterMove) {
    session.afterMove = afterMove;
  }
  return session;
}

export function disposeAllSessions() {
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

export function sessionCount() {
  return registry.size;
}

export function peekSession(uid) {
  return registry.get(uid) ?? null;
}

export function sessionFor(uid) {
  return registry.get(uid) ?? null;
}
