import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { DONE_COLUMN, todoState, withMarker } from "../src/shared/kanban-helpers.js";

const here = fileURLToPath(new URL("../src/shared/kanban-helpers.js", import.meta.url));
const diagram = fileURLToPath(new URL("../../plexus-Diagram/src/model/kanban.js", import.meta.url));

function declaration(source, name) {
  const pattern = new RegExp(`^(?:export )?const ${name} = .*;$`, "m");
  const hit = pattern.exec(source);
  assert.ok(hit, `const ${name} not found`);
  return hit[0].replace(/^export /, "");
}

function fn(source, name) {
  const start = source.search(new RegExp(`^(?:export )?function ${name}\\(`, "m"));
  assert.ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf("\n}\n", start);
  return source.slice(start, end + 2).replace(/^export /, "");
}

test("vendored helpers match plexus-Diagram", (t) => {
  if (!existsSync(diagram)) return t.skip("plexus-Diagram not checked out");
  const ours = readFileSync(here, "utf8");
  const theirs = readFileSync(diagram, "utf8");
  for (const name of ["TODO_FIELD", "DONE_COLUMN", "MARK"]) {
    assert.equal(declaration(ours, name), declaration(theirs, name), name);
  }
  for (const name of ["todoState", "withMarker"]) {
    assert.equal(fn(ours, name), fn(theirs, name), name);
  }
});

test("vendored helpers behave", () => {
  assert.equal(DONE_COLUMN, "Done");
  assert.equal(todoState("{{[[DONE]]}} x"), "Done");
  assert.equal(todoState("{{[[TODO]]}} x"), "To do");
  assert.equal(todoState("x"), "");
  assert.equal(withMarker("x", "Done"), "{{[[DONE]]}} x");
  assert.equal(withMarker("{{[[DONE]]}} x", "To do"), "{{[[TODO]]}} x");
});
