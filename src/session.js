import nativeChildren from "./source/native-children.js";

const registry = new Map();

class BoardSession {
  constructor(uid, { api, source }) {
    this.uid = uid;
    this.api = api;
    this.source = source;
    this.views = new Set();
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
}

export function getSession(uid, { api = globalThis.roamAlphaAPI, source = nativeChildren } = {}) {
  let session = registry.get(uid);
  if (!session) {
    session = new BoardSession(uid, { api, source });
    registry.set(uid, session);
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
