// Vendored from plexus-Diagram src/model/kanban.js, kept in sync by test/shared-drift.test.js.
// groupByStatus is not vendored here; it lands with the M3 bindings.

export const TODO_FIELD = "To do";
export const DONE_COLUMN = "Done";
const MARK = /\{\{\[\[(TODO|DONE)\]\]\}\}/;

export function todoState(string) {
  const hit = MARK.exec(String(string || ""));
  if (!hit) return "";
  return hit[1] === "DONE" ? DONE_COLUMN : TODO_FIELD;
}

export function withMarker(string, column) {
  const mark = column === DONE_COLUMN ? "{{[[DONE]]}}" : "{{[[TODO]]}}";
  const current = String(string || "");
  if (MARK.test(current)) return current.replace(MARK, mark);
  return current.trim() ? `${mark} ${current}` : mark;
}
