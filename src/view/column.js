export function wipState(count, limit) {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return { text: String(count), over: false };
  return { text: `${count}/${n}`, over: count > n };
}

export function parseWipInput(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { clear: true };
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1) return null;
  return { value: n };
}

export function bindingLabel(value, available = {}) {
  if (!value) return null;
  if (value === "done") return { text: "→ Done", off: false };
  if (typeof value === "string" && value.startsWith("status:")) {
    if (!available.tst) return { text: "binding off: Task Status Tags not running", off: true };
    return { text: `→ ${value.slice(7)}`, off: false };
  }
  return null;
}

export function withWip(wip, uid, parsed) {
  const next = { ...(wip ?? {}) };
  if (parsed.clear) delete next[uid];
  else next[uid] = parsed.value;
  return next;
}

export function withBind(bind, uid, value) {
  const next = { ...(bind ?? {}) };
  if (value) next[uid] = value;
  else delete next[uid];
  return next;
}

export function withoutCollapsed(collapsed, uid) {
  return (collapsed ?? []).filter((item) => item !== uid);
}

export function withCollapsed(collapsed, uid) {
  const list = collapsed ?? [];
  return list.includes(uid) ? list : [...list, uid];
}
