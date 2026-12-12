import { bareUid } from "./public-api.js";

export const AI_TOOLS_KEY = "plexus-kanban";
const LIST_CAP = 200;

const str = (description) => ({ type: "string", description });
const position = { description: 'Where in the column: "top", "bottom" (default) or a zero-based number.', anyOf: [{ type: "string" }, { type: "number" }] };

export function createAiTools(kanban) {
  const list = {
    name: "kanban_list_boards",
    scope: "read",
    description: "Lists the Kanban boards in this graph with uid, page, column count and card count. Use it first to find a board uid.",
    inputSchema: {
      type: "object",
      properties: { page: str("Only boards whose page title contains this text (case-insensitive), or this page uid.") },
      additionalProperties: false,
    },
    handler(args) {
      const needle = String(args?.page ?? "").trim().toLowerCase();
      const rows = kanban.listBoards().filter((row) => !needle || row.pageUid === bareUid(needle) || String(row.pageTitle ?? "").toLowerCase().includes(needle));
      return { boards: rows.slice(0, LIST_CAP), count: rows.length, truncated: rows.length > LIST_CAP };
    },
  };

  const read = {
    name: "kanban_read_board",
    scope: "read",
    description: "Reads one Kanban board: its columns (uid, title, WIP limit, binding) and each column's cards (uid, text, task marker, status, due date, checklist progress).",
    inputSchema: {
      type: "object",
      properties: { board: str("Board block uid, with or without (( )). Get it from kanban_list_boards.") },
      required: ["board"],
      additionalProperties: false,
    },
    handler(args) {
      const board = kanban.read(args?.board);
      if (!board) throw new Error(`Not a Kanban board: ${args?.board}`);
      return board;
    },
  };

  const move = {
    name: "kanban_move_card",
    scope: "edit",
    description: "Moves a card to a column (uid or exact title) of its board. A column bound to Done or a task status updates the task as well.",
    inputSchema: {
      type: "object",
      properties: { card: str("Card block uid, with or without (( )). "), column: str("Target column uid or exact column title."), position },
      required: ["card", "column"],
      additionalProperties: false,
    },
    async handler(args) {
      const result = await kanban.moveCard({ uid: args?.card, toColumn: args?.column, position: args?.position });
      if (!result.ok) throw new Error(`Card not moved: ${result.reason}`);
      return { moved: true };
    },
  };

  const add = {
    name: "kanban_add_card",
    scope: "edit",
    description: "Adds a card with the given text to a column (uid or exact title) of a board. Returns the new card uid.",
    inputSchema: {
      type: "object",
      properties: { board: str("Board block uid, with or without (( ))."), column: str("Column uid or exact column title."), text: str("Card text."), position },
      required: ["board", "column", "text"],
      additionalProperties: false,
    },
    async handler(args) {
      const result = await kanban.addCard({ boardUid: args?.board, column: args?.column, string: args?.text, position: args?.position });
      if (!result.ok) throw new Error(`Card not added: ${result.reason}`);
      return { uid: result.uid };
    },
  };

  return [list, read, move, add];
}

export const AI_META = Object.freeze({
  name: "Plexus Kanban",
  description: "Kanban boards on native {{[[kanban]]}} blocks: columns are child blocks and cards are their children.",
});

export function installAiTools(lifecycle, extensionAPI, kanban, { win = globalThis.window ?? globalThis } = {}) {
  const tools = createAiTools(kanban);
  const ai = extensionAPI?.ai;
  if (typeof ai?.addTool === "function") {
    const added = [];
    for (const tool of tools) {
      try {
        ai.addTool({ name: tool.name, description: tool.description, scope: tool.scope, inputSchema: tool.inputSchema, handler: tool.handler });
        added.push(tool.name);
      } catch (error) {
        console.warn("[plexus-kanban] AI tool not registered", tool.name, error);
      }
    }
    lifecycle.add(() => {
      for (const name of added.splice(0)) {
        try { ai.removeTool?.({ name }); } catch { /* already removed */ }
      }
    });
  }
  try {
    win.RoamExtensionTools ??= {};
    const entry = { ...AI_META, tools: tools.map((tool) => ({ name: tool.name, description: tool.description, scope: tool.scope, inputSchema: tool.inputSchema, execute: tool.handler })) };
    win.RoamExtensionTools[AI_TOOLS_KEY] = entry;
    lifecycle.add(() => {
      try {
        if (win.RoamExtensionTools?.[AI_TOOLS_KEY] === entry) delete win.RoamExtensionTools[AI_TOOLS_KEY];
      } catch { /* registry gone */ }
    });
  } catch { /* registry unavailable */ }
  return tools;
}
