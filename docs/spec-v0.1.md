# Plexus Kanban v0.1 — spec (draft for approval, 2026-12-12)

Inputs: `docs/spec-research.md`, live inspection of the native board on Readwisenotes (KB `raw/session-learnings/2026-12-12-native-kanban-dom-and-drag-writes.md`), and Svy's answers of 2026-12-12:

| Question | Answer |
|---|---|
| Native or new component | Enhance native `{{[[kanban]]}}` in place. No new component. |
| Query boards | Not in v0.1. Native-children boards only, but the model reads cards through a `source` so v0.2 can add a query source without a rewrite. |
| Plexus Diagram's kanban view | Both keep a view. Shared pure helpers are vendored with a sync test. |
| Swimlanes, WIP | WIP limits in v0.1 (warn, never block). Swimlanes in v0.2. |
| Test bed | Readwisenotes through CDP :9223, page `Plexus Kanban Probe` (board `HIR3eYhPo`). Never svy. |

## 1. What native does, measured

- DOM: `.kanban-board > .kanban-column-container > .kanban-column > .kanban-title > span`, then `.rm-dnd-separator` and `div.kanban-card[draggable=true]` alternating. Each card holds a normal `.rm-block__input` whose id ends with the card uid. The board lives in the board block's `.rm-block__input > div.dont-focus-block.rm-full-width`.
- A drag or Cmd+Shift+Arrow is one internal move: the uid is kept, both columns are renumbered in one transaction, the card's `:edit/time` is unchanged, one Cmd+Z undoes it. It does not call `roamAlphaAPI.data.block.move`.
- Cmd+Shift+Right/Left appends the card at the bottom of the next/previous column. Cmd+Arrow moves focus (same row index across columns).
- A drag carries an empty `dataTransfer`. A drag starts only from the card's 8px padding.
- Gaps confirmed live: a click on a column title (or anywhere in a column) appends an empty card; titles cannot be edited on the board; no add-card or add-column control; a card with children looks like one without; an open board block also renders every card again as an outline below the board; the board stops short of full width.

## 2. Data model

**Canonical store is the native tree** (battle rule 10). Board block = `{{[[kanban]]}}`. Its children are columns, in `:block/order`. Their children are cards, in `:block/order`. A card's own children are its notes and checklist. Nothing about order or membership is stored anywhere else.

In memory, one `BoardModel` per board uid:

```
BoardModel { uid, string, columns: [Column], fingerprint }
Column     { uid, title (raw string), order, cards: [Card] }
Card       { uid, string, order, open, childCount, childTodo: {done, total},
             marker: "TODO"|"DONE"|null, status (Task Status Tags, read only),
             due (BT_attrDue child, read only), refCount }
```

Every key is a Roam uid; nothing is positional. A uid that disappears on repull is a deletion, not an error.

`source` is an interface with one implementation in v0.1:

```
source.read(boardUid) -> BoardModel
source.planMove(model, cardUid, toColumnUid, index) -> Write[]
source.planAdd / planAddColumn / planRenameColumn / planMoveColumn
```

v0.2's query source implements the same interface, and its moves rewrite a value instead of a parent.

**Write kinds in v0.1**, all through `roamAlphaAPI.data.*`:

| Gesture | Write |
|---|---|
| Move card | `block.move({location:{"parent-uid": col, order: i}, block:{uid}})` — the same effect as native |
| Reorder column | `block.move` of the column block under the board |
| Add card / column | `block.create` with an explicit uid |
| Rename column, edit card | Roam's own editor through `renderBlock` (rule 13); we never write the string ourselves |
| Delete | Roam's own editor (Backspace in an empty card). There is no delete button in v0.1 |

**Task writes never go direct.** v0.1 adds one opt-in, per-column binding stored on the metadata page: a column can be bound to `Done` or to a Task Status Tags status. A move into a bound column does the structural `block.move` first. Then it calls:

- Done: Better Tasks completion (`RoamExtensionTools["better-tasks"]`, using the same calls as `plexus-Diagram/src/host/bt.js`). If the block is a plain TODO and Better Tasks is missing, the marker is flipped through Roam's TODO toggle only.
- A status: Task Status Tags `set_task_status({changes:[{uid, status}]})`.

If the tool is missing, the move still happens, nothing else is written, and the column header shows "binding off: <extension> not running". `BT_attr*` blocks and status tags are never written by Plexus Kanban.

## 3. Metadata page

Page `roam/plexus-kanban/metadata`, created lazily on the first write of view state. Installing writes nothing to the graph.

One block per board that has view state:

```
plexus-kanban/board:: HIR3eYhPo          (plain uid text, not a ((ref)): no backlink noise on the board)
    schema:: 1
    view:: {"fullWidth":true,"native":false,"wip":{"<colUid>":3},"bind":{"<colUid>":"done"},"collapsed":["<colUid>"],"cardChildren":"count"}
```

- Everything is keyed by column uid, so it survives reorder and rename.
- A missing or unreadable `view::`, or a `schema::` above the one we know, means defaults. It is never rewritten blind.
- A uid that no longer exists is dropped at the next write.
- Defaults (no block) are: enhanced, full width off, no WIP, no bindings.
- Read through one `data.q` at boot, cached per graph, and refreshed by a pull watch on the metadata page.

This follows the attribute model: `plexus-kanban/board::` is a scalar with a text tail. The value blocks are prose, not lone refs.

## 4. Discovery and the flash guard (rules 1 and 5)

- Every native board is enhanced unless its metadata says `"native":true`.
- At `onload`, before anything else, insert one style guard: `.kanban-board:not(.pk-native) { visibility: hidden }`. This keeps the layout footprint, so there is no jump. It is a single class selector, so it stays out of Blink's universal bucket.
- A `MutationObserver` on `.roam-app` (plus the body-level portal observer from Roam Grid for previews) scans **added nodes only** and synchronously:
  - claims each `.kanban-board`,
  - reads the board uid from the enclosing `.rm-block__input` id suffix,
  - mounts the view beside it,
  - tags the native board `pk-claimed` (hidden by our CSS) — or `pk-native` when the board opts out, the mount throws, or the extension unloads. Never a debounced scan.
- Acceptance: sample frames over 20 rapid route cycles to the probe page; zero frames show the native board.
- The open-board outline duplicate is handled as in Plexus Diagram 1.1.0: on first mount of a board whose block is open, collapse it once with `block.update({block:{uid, open:false}})`. It is never hidden with CSS. A localStorage flag per graph+uid means it happens once, and never from a preview surface.
- CSS lives under `.pk-root` and `.pk-portal`. Theme colors are sampled from `--kanban-*` when set and fall back to Roam/Blueprint tokens, with dark signals per rule 17.

## 5. View

- **Columns:**
  - The header shows the title, `count` (or `count/limit` with WIP), and a menu (rename, WIP limit, binding, collapse, use native view).
  - The title edits in place through `renderBlock` of the column block.
  - A `+` at the bottom adds a card; `+ Column` sits at the end.
  - Columns are fixed width by default; full width is a per-board toggle.
- **Cards:**
  - The read view is `renderString` of the card string (cheap for 200+ cards; refs, images and Roam Plexus region refs render).
  - Click or Enter mounts `renderBlock` for the real editor with autocomplete (rule 13). The editor unmounts on blur.
  - The footer shows chips: TODO/DONE, status, due, child count `3/5`, and ref count. Chips are read only.
  - Space or the child chip expands the card's children in place, using `renderBlock` of the card.
- **Empty board:** buttons "To do / Doing / Done" or "Add column" create the first columns in one queued transaction.
- **Filter:** `/` opens a text filter over card strings. It is view-only and greys out non-matches instead of hiding them, so drop indices stay honest.
- **Drag:** pointer drag from anywhere on the card (except while editing).
  - Our drag sets `roam/block-uid-list`, so Plexus Diagram, Roam outlines and other drop targets accept a card. This is something native cannot do.
  - Drops from outside (an outline bullet or sidebar block) are accepted as a `((uid))` card. A move of the original block is not done in v0.1.
- **Surfaces:** main, sidebar, linked refs, embeds and block refs all attach to the board's one session. Previews are read only, gated at `claimKeyboard` and `commitMutation` exactly as in Roam Grid.

## 6. Session and write queue (rules 2 and 11)

One `BoardSession` per board uid:

- one model;
- one pull watch on `[:block/uid :block/string :block/order :block/open {:block/children [... {:block/children [...]}]}]` (three levels, plus child TODO counts one level below cards);
- one serialized write queue;
- any number of views.

Per write:
1. Apply the change to the model optimistically and repaint.
2. Before the write runs, pull the board tree fresh and compare its fingerprint (uids, orders, strings and parents at the levels we write) with the model's pre-change fingerprint. If they differ, drop the change, repull and repaint. Never overwrite.
3. Record the exact expected after-state. The pull-watch echo that matches it is absorbed with no repaint. A non-matching event clears the expectation and reconciles.
4. On success, repull. On failure, roll back, repull, and show a toast.

**Undo** is Roam's undo stack. Whether `data.block.move` from the API lands on it as one step, as the native move does, is check M1-c below. If it does not, v0.1 ships without its own undo for moves and says so; it will not invent a private history.

Cross-tab: a structural write takes a Web Lock `plexus-kanban:<graph>:<boardUid>` with `ifAvailable` (rule 4). The loser repulls instead of writing.

## 7. Keyboard map

Native bindings stay as they are while a card's editor is open: Cmd+Arrow focus, Cmd+Shift+Arrow move, Enter split, Tab/Shift-Tab, Cmd+Enter TODO toggle.

**Card selection mode** (no editor open):

| Key | Action |
|---|---|
| Esc (in editor) | Leave the editor and select that card (native has no select mode) |
| Arrows / H J K L | Move the selection; Left/Right keep the row index, like native |
| Enter | Edit the selected card |
| Space | Expand or collapse its children |
| Shift+Arrow Left/Right | Move the card to the previous/next column (bottom, like native) |
| Shift+Arrow Up/Down | Move the card one place |
| Opt+Shift+Up/Down | Move the card to the top/bottom of its column |
| N | New card below the selection, editor open |
| Shift+N | New card at the top of the column |
| C | New column after this one |
| Opt+Shift+Left/Right (on a column header) | Reorder the column |
| / | Filter |
| Esc | Clear the filter, then clear the selection |

Keys are claimed only while focus is inside a `.pk-root` that we own. Capture handlers are scoped to verified focus (GUARDRAILS, the Roam Grid input-leak row).

## 8. One palette command

`Plexus Kanban: Native view for this board` toggles `native` in metadata for the board that holds focus, or the selected card's board. Everything else lives in the column menu and the board header. There are no slash commands, because native `/Kanban` already creates boards.

## 9. `window.PlexusKanban` (apiVersion 1)

The shape follows `window.PlexusDiagram`, so a feature-detect is one line. All writes go through the board session queue.

```
apiVersion: 1, version, capabilities: ["boards","move","add","wip"]
isAvailable()
listBoards({ pageUid? }) -> [{ uid, pageUid, pageTitle, columns: n, cards: n }]
boardOf(uid) -> boardUid | null              // board containing a card or column uid
read(boardUid) -> { uid, columns: [{ uid, title, wip, binding, cards: [{ uid, string, marker, status, due, children: {done,total} }] }] }
moveCard({ uid, toColumn, position })        // toColumn: uid or exact title; position: "top"|"bottom"|index
addCard({ boardUid, column, string, position })
addColumn({ boardUid, title, position })
open(boardUid, { sidebar? })
on("change"|"mount"|"unmount", fn) -> off
events: "plexus-kanban:ready", "plexus-kanban:unload" on window
```

**AI tools** go through `extensionAPI.ai.addTool` and are mirrored on `window.RoamExtensionTools["plexus-kanban"]`. Top-level parameters stay few, as learned from Tool Hub with Roam Caret.

| Tool | Scope | Args |
|---|---|---|
| `kanban_list_boards` | read | `{ page? }` |
| `kanban_read_board` | read | `{ board }` |
| `kanban_move_card` | edit | `{ card, column, position? }` — bindings fire as in §2 |
| `kanban_add_card` | edit | `{ board, column, text, position? }` |

## 10. What the other plugins need to add

- **Plexus Diagram**
  - (a) Vendor a copy of the pure helpers v0.1 uses (`todoState`, `withMarker`, `groupByStatus`) under `src/shared/` here. A test fails if they differ from `plexus-Diagram/src/model/kanban.js`. `attr-lanes.js` waits for v0.2 swimlanes.
  - (b) When a Diagram card is a ref to a `{{[[kanban]]}}` block and `window.PlexusKanban` exists, add a card action "Open board" that calls `PlexusKanban.open`.
  - (c) Nothing is needed for drops: Diagram already reads `roam/block-uid-list`, which our drags set. Check this in M3.
- **Roam Plexus**
  - (a) Confirm its region-ref decoration claims refs rendered by `renderString` inside `.pk-root`. If its observer only watches `.roam-block`, widen the claim to include `.pk-root`.
  - (b) Optional later: `RoamPlexus.thumbnail(uid)` for a card cover, and "New drawing" from a card.
- **Better Tasks / Task Status Tags:** nothing new. We call their existing tools.

## 11. Milestones and gates (all on Readwisenotes)

- **M1 — read view and guard.** Claim and mount, columns and cards render, zero native frames over 20 route cycles, unload restores native (zero `.pk-*` nodes left). Live checks to run first:
  - (a) `renderBlock` editing inside a card;
  - (b) the outline collapse on first mount;
  - (c) whether `data.block.move` is a single Roam undo step.
- **M2 — writes.** Drag and keyboard moves, add card or column, column reorder and rename. The fingerprint conflict test (an edit in another window between plan and write) and echo absorption are tested with trusted input.
- **M3 — chips, children, WIP, bindings, filter, empty state, the API and AI tools,** and the Diagram drop check.
- **Release** after Svy's go-ahead: GitHub repo, Pages, install on Readwisenotes only.

Out of v0.1: query boards, swimlanes, archive, sorting, card cover images, multi-select, mobile layout.
