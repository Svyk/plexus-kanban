export function matchesFilter(string, query) {
  const needle = String(query ?? "").trim().toLowerCase();
  if (!needle) return true;
  return String(string ?? "").toLowerCase().includes(needle);
}

export function escapeStep({ filterQuery, hasSelection }) {
  if (filterQuery) return "clear-filter";
  return hasSelection ? "clear-selection" : "none";
}
