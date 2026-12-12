# Plexus Kanban

Plexus Kanban upgrades Roam's native `{{[[kanban]]}}` boards in place. The board stays an ordinary Roam block with columns as children and cards as grandchildren. The extension only draws a better board over it, so turning it off gives you the native board back with nothing to convert.

## What it adds

- **Real Roam editing in cards.** Click a card or press Enter to edit it with Roam's own editor, including `[[`, `((`, `#` and `/` autocomplete. Enter adds a card below. Escape leaves the editor.
- **Moves that Roam can undo.** Moving a card or column by drag or keyboard is a single block move, so Cmd+Z undoes it like any other edit.
- **Keyboard.** Arrows or H J K L select. Shift+arrows move a card. Alt+Shift+Left/Right move a column. N adds a card. Space expands a card's children. `/` filters.
- **Card chips.** Each card shows TODO or DONE, its Task Status Tags status, its Better Tasks due date, child progress (`done/total`) and how many blocks reference it.
- **WIP limits.** A column with a limit shows `count/limit` and turns amber when over. It only warns and never blocks a move.
- **Column bindings.** Bind a column to Done or to a Task Status Tags status. Moving a task into that column completes it through Better Tasks, or sets the status through Task Status Tags. Plexus Kanban never writes those markers itself. When the owning extension is not running, the column says so and the move stays a plain move.
- **Column menu (⋯).** Rename a column, set a WIP limit or binding, collapse the column, or switch the board back to the native view.
- **Empty boards.** An empty board offers a one-click "To do / Doing / Done" starter, which is one undo step.
- **Drag in from Roam.** Drop a block from the outline onto a column to add a `((ref))` card.

## Where settings live

Native blocks are the only store. Card order is block order. Per-board view settings (WIP limits, bindings, collapsed columns, full width, native view) go on the page `roam/plexus-kanban/metadata`. Each board gets one block there, `plexus-kanban/board:: <uid>`, holding a `schema::` and a `view::` child. The page is created only the first time you change a setting.

## For other extensions and AI

- `window.PlexusKanban` (`apiVersion: 1`) offers `listBoards`, `boardOf`, `read`, `moveCard`, `addCard`, `addColumn`, `open` and `on`. It dispatches `plexus-kanban:ready` and `plexus-kanban:unload`.
- AI tools: `kanban_list_boards`, `kanban_read_board`, `kanban_move_card`, `kanban_add_card`. They are registered through `extensionAPI.ai.addTool` and listed on `window.RoamExtensionTools["plexus-kanban"]`.

## Command

**Plexus Kanban: Native view for this board** switches the board you were last in between this view and Roam's native one.

## Install

In Roam, open **Settings → Roam Depot → Developer Extensions → URL** and enter:

```
https://svyk.github.io/plexus-kanban
```

Developer extensions are installed per graph and per client, so repeat this in every graph that should run it.

## Develop

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run check   # build, secret scan, syntax check, tests, generated-artifact drift
npm run dev     # rebuild on change
```

There are no runtime dependencies, and the only build dependency is a pinned `esbuild`. The root `extension.js` and `extension.css` and the `deploy/` copy for GitHub Pages are generated and committed together.

## License

[MIT](LICENSE)
