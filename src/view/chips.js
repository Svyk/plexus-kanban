const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DATE_RE = /([A-Z][a-z]+) (\d{1,2})(?:st|nd|rd|th), (\d{4})/;

export function parseRoamDate(raw) {
  const match = DATE_RE.exec(String(raw ?? ""));
  if (!match) return null;
  const month = MONTHS.indexOf(match[1]);
  if (month < 0) return null;
  return new Date(Number(match[3]), month, Number(match[2]));
}

export function isOverdue(due, today) {
  const date = parseRoamDate(due?.raw);
  if (!date) return false;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return date < start;
}

export function isDone(card) {
  return card?.marker === "DONE";
}

export function chipsFor(card, today = new Date()) {
  const chips = [];
  if (card.marker === "TODO" || card.marker === "DONE") {
    chips.push({ kind: "marker", text: card.marker, done: card.marker === "DONE" });
  }
  if (card.status) chips.push({ kind: "status", text: String(card.status) });
  if (card.due?.label) {
    chips.push({ kind: "due", text: card.due.label, overdue: !isDone(card) && isOverdue(card.due, today) });
  }
  if (card.childTodo?.total > 0) {
    chips.push({ kind: "children", text: `${card.childTodo.done}/${card.childTodo.total}` });
  } else if (card.childCount > 0) {
    chips.push({ kind: "children", text: String(card.childCount) });
  }
  if (card.refCount > 0) chips.push({ kind: "refs", text: `↗ ${card.refCount}` });
  return chips;
}
