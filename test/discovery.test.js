import assert from "node:assert/strict";
import test from "node:test";

import { GUARD_CSS, boardUidOf, shouldCollapse, surfaceOf, viewOptions } from "../src/discovery.js";

function chain(...datasets) {
  let parent = null;
  for (const dataset of [...datasets].reverse()) parent = { dataset, parentElement: parent };
  return { dataset: {}, parentElement: parent };
}

test("boardUidOf picks the nearest ancestor with a uid", () => {
  assert.equal(boardUidOf(chain({ uid: "REF" }, { blockUid: "CONT" })), "REF");
  assert.equal(boardUidOf(chain({}, { blockUid: "CONT" }, { uid: "FAR" })), "CONT");
  assert.equal(boardUidOf(chain({ blockUid: "-yXJ0-zGp" })), "-yXJ0-zGp");
  assert.equal(boardUidOf(chain({ uid: "vX-vz0p-p" })), "vX-vz0p-p");
  assert.equal(boardUidOf(chain({}, {})), null);
});

test("surfaceOf", () => {
  const el = (hit) => ({ closest: (sel) => (hit && sel.includes(hit) ? {} : null) });
  assert.equal(surfaceOf(el(".bp3-popover")), "preview");
  assert.equal(surfaceOf(el("#right-sidebar")), "sidebar");
  assert.equal(surfaceOf(el(".rm-embed-container")), "embed");
  assert.equal(surfaceOf(el(".rm-block-ref")), "ref");
  assert.equal(surfaceOf(el(null)), "main");
});

test("shouldCollapse", () => {
  assert.equal(shouldCollapse({ open: true, surface: "main", flag: null }), true);
  assert.equal(shouldCollapse({ open: true, surface: "sidebar", flag: undefined }), true);
  assert.equal(shouldCollapse({ open: true, surface: "preview", flag: null }), false);
  assert.equal(shouldCollapse({ open: false, surface: "main", flag: null }), false);
  assert.equal(shouldCollapse({ open: true, surface: "main", flag: "1" }), false);
});

test("guard css", () => {
  assert.equal(
    GUARD_CSS,
    ".kanban-board:not(.pk-native):not(.pk-claimed){visibility:hidden}.kanban-board.pk-claimed{display:none}",
  );
});

test("viewOptions passes the session and makes previews read only", () => {
  const session = { uid: "B1" };
  const base = { nativeBoard: {}, model: {}, api: {}, session };
  const main = viewOptions({ ...base, surface: "main" });
  assert.equal(main.session, session);
  assert.equal(main.readOnly, false);
  for (const surface of ["sidebar", "embed", "ref"]) assert.equal(viewOptions({ ...base, surface }).readOnly, false);
  const preview = viewOptions({ ...base, surface: "preview" });
  assert.equal(preview.session, session);
  assert.equal(preview.readOnly, true);
});
