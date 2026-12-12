import { createLifecycle } from "./lifecycle.js";
import { boardUidOf, installDiscovery, installGuard } from "./discovery.js";
import { installPublicApi } from "./public-api.js";
import { installAiTools } from "./ai-tools.js";
import { peekSession } from "./session.js";

const VERSION = "0.1.0";

const COMMAND_LABEL = "Plexus Kanban: Native view for this board";

let activeLifecycle = null;

// The palette takes focus before its command runs, so remember the last board that held focus.
export function boardOfFocusTarget(target) {
  const root = target?.closest?.(".pk-root");
  if (root) return { board: root.dataset?.boardUid ?? null };
  const native = target?.closest?.(".kanban-board");
  if (native) return { board: boardUidOf(native) };
  if (target?.closest?.(".bp3-portal, .bp3-overlay, .rm-command-palette")) return null;
  return { board: null };
}

export async function toggleNative({ api, doc, kanban, meta, lastBoard = null }) {
  let boardUid = null;
  try {
    const focused = api.ui?.getFocusedBlock?.()?.["block-uid"];
    if (focused) boardUid = kanban.boardOf(focused);
  } catch (error) {
    console.warn("[plexus-kanban] Focused block lookup failed", error);
  }
  if (!boardUid) boardUid = doc?.activeElement?.closest?.(".pk-root")?.dataset?.boardUid ?? null;
  if (!boardUid) boardUid = lastBoard;
  if (!boardUid) {
    console.info("[plexus-kanban] No board has focus");
    return { ok: false, reason: "no-board" };
  }
  return meta.set(boardUid, { native: !meta.get(boardUid).native });
}

export async function onload({ extensionAPI, extension }) {
  if (!extensionAPI) throw new TypeError("Roam did not provide extensionAPI");
  if (activeLifecycle) await activeLifecycle.dispose();

  const lifecycle = createLifecycle();
  activeLifecycle = lifecycle;
  try {
    installGuard(lifecycle);
    const version = extension?.version || VERSION;
    const api = globalThis.roamAlphaAPI;
    const discovery = installDiscovery(lifecycle, { version });
    const kanban = installPublicApi(lifecycle, {
      api,
      version,
      openSession: discovery.session,
      peekSession,
      meta: discovery.meta,
      events: { on: discovery.on },
    });
    installAiTools(lifecycle, extensionAPI, kanban);
    let lastBoard = null;
    if (typeof globalThis.document?.addEventListener === "function") {
      lifecycle.event(globalThis.document, "focusin", (event) => {
        const hit = boardOfFocusTarget(event.target);
        if (hit) lastBoard = hit.board;
      }, true);
    }
    if (extensionAPI.ui?.commandPalette) {
      await lifecycle.command(extensionAPI.ui.commandPalette, {
        label: COMMAND_LABEL,
        callback: () => toggleNative({ api, doc: globalThis.document, kanban, meta: discovery.meta, lastBoard }),
      });
    }
    console.info(`[plexus-kanban] Loaded v${version}`);
  } catch (error) {
    if (activeLifecycle === lifecycle) activeLifecycle = null;
    await lifecycle.dispose().catch((cleanupError) => console.error(cleanupError));
    throw error;
  }

  // Roam invokes this cleanup immediately before onunload.
  return async () => {
    if (activeLifecycle === lifecycle) activeLifecycle = null;
    await lifecycle.dispose();
  };
}

export async function onunload() {
  const lifecycle = activeLifecycle;
  activeLifecycle = null;
  if (lifecycle) await lifecycle.dispose();
  console.info("[plexus-kanban] Unloaded");
}

export default { onload, onunload };
