# Plexus Kanban — research brief (2026-12-12)

Starting point for the build thread. Facts only, with sources. The design questions at the end are for Svy and the planner.

## 1. Roam's native `{{[[kanban]]}}`

**Data model.** The board is one block holding `{{[[kanban]]}}`. Its children are the columns and their children are the cards (`raw/official-docs/help/kanban.md:8-26` in `~/openkb-roam-plugin`). Card order is the children order. The docs do not describe what drag-and-drop writes. It is presumably a `block.move` with `order`, which is a live check to make.

**What it does** (changelog):
- 2021-04-06: cards edit in place, Cmd+Arrow moves focus, Cmd+Shift+Arrow moves a card, drag reorder, Enter adds a card, click in a column adds one (`help/change-log.md:7343-7348`).
- 2021-04-23: loads collapsed children, Enter splits a card, delete and join work like normal blocks, images no longer overflow (`change-log.md:7236-7239`).
- It opens in the sidebar (`help/right-sidebar.md:26`).
- 2020-07: it respects page filters (Roam issue #394). 2020-05: block refs expand on cards (#171).

**Theme hooks** (`help/themes.md`): variables `--kanban-board-bg`, `--kanban-card-bg`, `--kanban-card-font-color`, `--kanban-column-bg`, `--kanban-column-font-color` (169-173). Classes `.kanban-board`, `.kanban-column`, `.kanban-card`, `.kanban-title` (845-870). These are the claim targets for an enhancer. Read the live DOM before relying on them.

**Gaps.** From an ex-Roam employee's 2026-06 roadmap post (notes.maskys.com/roam-research-roadmap) and forum threads:
- Blocks nested under a card are invisible on the board.
- The board is not full width.
- Keyboard navigation is partial: no jump to the next column, no select card with Esc, no selecting a whole column.
- No sorting, no column reorder, no filter or search on the board.
- Agents have no board-level API, only raw blocks.
- No "fractal" boards (a card that opens as a board) and no composing boards with queries or tables.
- An empty board is hard to start (tables got an empty state, kanban did not).
- No grouping by attribute or status, no query-sourced board, no WIP limits, no swimlanes, no card metadata (due date, tags, counts), no archive.

## 2. Existing boards in the Roam ecosystem

- **RoamJS Query Builder** has a Kanban layout over query results (github.com/RoamJS/query-builder, `src/components/Kanban.tsx`). It groups by one result column, defaulting to the column with the fewest values, and caps at 25 columns. Each card shows one display column, as link, embed or plain text, plus the other columns as chips. Order within a column is a base64 JSON `{uid: priority}` blob kept in a `results/layout` child block. Dropping a card in another column updates that column's value on the block. Paging is per column. It is a view over a query, not over a native board. Its private order store is what Battle rule 10 forbids for us.
- **Plexus Diagram already has a Kanban view** (`plexus-Diagram/src/model/kanban.js`, `attr-lanes.js`, `bucket.js`). It groups by the TODO/DONE marker, the highlight colour, one `Name::` attribute, or Task Status Tags status (`Lanes: Status`, with `[` `]` moving a focused card). A drop plans one write. `BT_attr*` stays with Better Tasks, and a Done drop asks Better Tasks to complete the task. Attribute lanes have a 16-band cap and a "none" band. **This is the closest prior art, and it is Svy's own code: reuse the pure model helpers instead of rewriting them.**
- Older items: Murf's attribute-table filter scripts and a SmartBlock that sends a block to a "Kanban Agenda". Both predate Depot.

## 3. Best-in-class board features elsewhere

| Product | Worth taking |
|---|---|
| Obsidian Kanban (community-archive.github.io/obsidian-kanban) | Markdown-backed (the same idea as native blocks). WIP limit per lane. Archive with a date stamp and a max size. `@` date trigger, relative dates, links to daily notes. Hide tags and dates from the title and show them as card footer chips. Lane width. Global settings that a board can override. Prepend or append new cards. Search the board. Create a note from a card. A fork adds sub-swimlanes and priority badges with auto-sort. |
| Tana views (outliner.tana.inc/learn/features/views) | The same children as Outline, Table, Cards or Pivot without changing the data. A toolbar of Filter, Sort, Group, Display. Cards view grouped by a field, where dragging a card changes the field. Pivot: group by two fields, where a drop sets both values, `+Add` in a cell pre-fills both, and folded rows show counts. Limits of 2,000 nodes and 200 groups per axis. A card shows the node's banner image. |
| Linear (linear.app/docs/board-layout) | Cmd+B switches list and board. Group by any property, with sub-grouping as swimlanes (T collapses one). Hidden columns still take drops. Opt+Shift+Up/Down moves a card to the top or bottom. Opt+Left/Right moves it between columns. J/K/arrow navigation. X selects, Shift+X multi-selects. Group count or estimate total in the header. Display properties are separate from filters. |
| GitHub Projects (docs.github.com, board layout) | Any single-select field as the column field. A column limit shown as a count/limit badge that warns but does not block. Slice-by side panel. A sorted board disables manual reorder within a column but still allows moves across columns. Group-by rows, where a new item in a group gets that group's value. Multi-card drag. |
| Logseq (benjypng/logseq-kanban-plugin, hdansou/logseq-planner) | Board modes: children as columns, a query per column, tasks grouped by marker, or a task query. Planner: tag-sourced board, a column per choice-property value or by When (Today, This week), optional swimlanes, an Unplaced list. The Logseq forum asks for "turn any query table into a kanban like Airtable", with an "uncategorized" column for empty values and new values created by adding a column. |

## 4. What an outliner board can do that Trello cannot

- **The card is a real block.** It carries the uid, backlinks, `((refs))` from anywhere, and embeds. A card shown on two boards (via ref or query) is one object.
- **Depth is free.** A card's children are its checklist or notes. They can show as a progress count (3/5 child TODOs done) or expand in place. A card can open as its own board, giving fractal boards.
- **The column is a value, not a container.** Group the same blocks by status tag, `Name::` attribute, page ref, due date, or which page they live on. Dragging a card rewrites the value. Native-children boards and query boards are the same view with different sources.
- **Linked references as a board.** Every TODO that mentions `[[Project X]]`, grouped by status, with no copying.
- **Daily notes as an axis.** Columns by due date bucket (Overdue, Today, This week) built from `BT_attrDue` and daily-page refs.
- **Agents.** A board-level API and AI tools (`window.RoamExtensionTools`) let Claude move cards, read a board, or file captures into columns without block surgery.

## 5. Svy's own building blocks to reuse

- **Roam Grid** is the pattern to copy for enhancing a native renderer (`roam-grid/docs/ARCHITECTURE.md:3-110`): native blocks stay canonical, and view state lives in versioned blocks on a `roam/<ext>/metadata` page created lazily. A per-graph uid cache plus a startup style guard hide only known native renderers before first paint. A MutationObserver watches added nodes only, with no debounced scans. Each canonical uid gets one session (adapter, model, pull watch, write queue, undo), and views in main, refs, sidebar and embeds attach to it. Preview portals are read-only, gated at `claimKeyboard` and `commitMutation`. Writes compare a tree fingerprint, reload on success, and roll back and repull on failure.
- **Plexus Diagram** has `window.PlexusDiagram` apiVersion 1 (`src/model/public-api.js:197-401`) with `boardsWith`, `cardsOf`, `listBoards`, `addCards`, `addSection`, `connect`, `open`, plus events `plexus-diagram:ready`/`:unload` and listeners change/mount/unmount. Its interop table pattern is in `docs/interop.md`. It already feature-detects Roam Compass and Roam Plexus.
- **Roam Plexus** has `window.RoamPlexus` apiVersion 10 (`src/api.js`), region blocks `{{[[plexus-region]]}}`, and a `{{[[plexus-cards]]}}` component (`src/host/roam.js:21`). A region shows as a cropped image wherever it is referenced, so a region ref on a card already renders.
- **Better Tasks** owns `BT_attr*` and is reached through `RoamExtensionTools["better-tasks"]` (see `plexus-Diagram/src/host/bt.js`). **Task Status Tags** owns status tags. Plexus Kanban must never write either itself.

## 6. Integration (what the other plugins need to add)

- Plexus Diagram: a "Open as Kanban" card/section action, and a kanban card that can be dropped onto a board as a ref card. Ideally both views share `kanban.js`/`attr-lanes.js` (extract to a shared module or vendor a copy with a sync test).
- Roam Plexus: region and drawing refs render as thumbnails on cards (likely free through `renderBlock`). Optionally "New drawing" from a card.
- Plexus Kanban publishes `window.PlexusKanban` (apiVersion 1, `:ready`/`:unload` events, `listBoards`, `cardsOf`, `moveCard`, `addCard`) and the AI tools, following the PlexusDiagram shape so a Compass or Diagram feature-detect is one line.

## 7. Open questions for Svy (answer before the spec)

1. Enhance native `{{[[kanban]]}}` in place, like Roam Grid does for tables, so existing boards upgrade? Or add a new `{{[[plexus-kanban]]}}` component? Or both?
2. Are query-sourced boards in v1 (group the TODOs that ref this page by status), or only native-children boards?
3. Should the kanban view in Plexus Diagram move to Plexus Kanban, or should both keep a view backed by shared code?
4. Are swimlanes (a second group-by) and WIP limits in v1 or later?
5. Which graph is the test bed? Notes (Readwisenotes) through CDP :9223, never svy, as with Strata.
