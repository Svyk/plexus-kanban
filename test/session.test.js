import assert from "node:assert/strict";
import test from "node:test";

import { disposeAllSessions, getSession, sessionCount } from "../src/session.js";

function setup() {
  const watches = [];
  const api = {
    data: {
      addPullWatch: (pattern, entity, cb) => watches.push({ pattern, entity, cb }),
      removePullWatch: (pattern, entity, cb) => {
        const i = watches.findIndex((w) => w.cb === cb);
        assert.ok(i >= 0);
        assert.equal(watches[i].pattern, pattern);
        assert.equal(watches[i].entity, entity);
        watches.splice(i, 1);
      },
    },
  };
  let fp = "a";
  const source = {
    pattern: "[:block/uid]",
    read: (uid) => ({ uid, columns: [], fingerprint: fp }),
  };
  const view = () => ({ updates: [], update(m) { this.updates.push(m); } });
  return { api, source, watches, view, setFp: (v) => { fp = v; } };
}

test("one watch per uid regardless of view count", () => {
  disposeAllSessions();
  const { api, source, watches } = setup();
  const a = getSession("u1", { api, source });
  const b = getSession("u1", { api, source });
  assert.equal(a, b);
  assert.equal(watches.length, 1);
  assert.equal(sessionCount(), 1);
  disposeAllSessions();
  assert.equal(watches.length, 0);
  assert.equal(sessionCount(), 0);
});

test("unchanged fingerprint skips update, change updates every view", () => {
  disposeAllSessions();
  const { api, source, watches, view, setFp } = setup();
  const session = getSession("u1", { api, source });
  const v1 = view();
  const v2 = view();
  session.addView(v1);
  session.addView(v2);
  watches[0].cb();
  assert.equal(v1.updates.length, 0);
  setFp("b");
  watches[0].cb();
  assert.equal(v1.updates.length, 1);
  assert.equal(v2.updates.length, 1);
  assert.equal(session.model.fingerprint, "b");
  disposeAllSessions();
});

test("last view leaving removes the watch and the session", () => {
  disposeAllSessions();
  const { api, source, watches, view } = setup();
  const session = getSession("u1", { api, source });
  const cb = watches[0].cb;
  const v1 = view();
  const v2 = view();
  session.addView(v1);
  session.addView(v2);
  session.removeView(v1);
  assert.equal(watches.length, 1);
  session.removeView(v2);
  assert.equal(watches.length, 0);
  assert.equal(sessionCount(), 0);
  assert.equal(typeof cb, "function");
});
