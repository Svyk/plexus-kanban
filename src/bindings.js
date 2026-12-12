import { DONE_COLUMN, withMarker } from "./shared/kanban-helpers.js";

const REGISTRY = "RoamExtensionTools";
const ENTRY = "better-tasks";
const STATUS_PREFIX = "status:";

export function createBindings({ win = globalThis.window ?? globalThis, api = globalThis.roamAlphaAPI } = {}) {
  const btTool = (name) => {
    let list = null;
    try { list = win?.[REGISTRY]?.[ENTRY]?.tools; } catch { list = null; }
    let found = null;
    if (Array.isArray(list)) found = list.find((tool) => tool?.name === name) ?? null;
    else if (list && typeof list === "object") found = list[name] ?? null;
    return found && typeof found.execute === "function" ? found : null;
  };

  const tst = () => {
    try { return win?.RoamTaskStatusTags ?? null; } catch { return null; }
  };

  const statusNames = () => {
    try {
      return (tst()?.statuses?.() ?? []).map((status) => status?.name).filter(Boolean);
    } catch {
      return [];
    }
  };

  return {
    available() {
      return { bt: Boolean(btTool("bt_modify")), tst: Boolean(tst()), statuses: statusNames() };
    },

    async apply(binding, card) {
      if (!binding || !card) return { ok: false, reason: "no-binding" };
      if (binding === "done") {
        const tool = btTool("bt_modify");
        if (tool) {
          try {
            const result = await tool.execute({ uid: card.uid, status: "DONE" });
            if (result && typeof result === "object" && result.error) return { ok: false, reason: String(result.error) };
            return { ok: true };
          } catch (error) {
            return { ok: false, reason: String(error?.message || error) };
          }
        }
        if (card.marker === "DONE") return { ok: true };
        if (card.marker !== "TODO") return { ok: false, reason: "not-a-task" };
        try {
          await api.data.block.update({ block: { uid: card.uid, string: withMarker(card.string, DONE_COLUMN) } });
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: String(error?.message || error) };
        }
      }
      if (typeof binding === "string" && binding.startsWith(STATUS_PREFIX)) {
        if (!card.marker) return { ok: false, reason: "not-a-task" };
        const tags = tst();
        if (typeof tags?.setStatus !== "function") return { ok: false, reason: "unavailable" };
        try {
          const result = await tags.setStatus(card.uid, binding.slice(STATUS_PREFIX.length));
          const status = result?.status;
          if (status === "updated" || status === "unchanged") return { ok: true };
          return { ok: false, reason: result?.reason || status || "failed" };
        } catch (error) {
          return { ok: false, reason: String(error?.message || error) };
        }
      }
      return { ok: false, reason: "unknown-binding" };
    },
  };
}
