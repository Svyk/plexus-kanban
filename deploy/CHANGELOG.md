# Changelog

All notable changes to this project follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-12

### Added

- M1: read view over native boards, flash guard, outline collapse once, clean unload.
- M2: edit cards and column titles with Roam's own editor; Enter adds a card below, Escape selects the card.
- M2: drag cards and columns; drags carry `roam/block-uid-list`, and outside block drops become `((uid))` cards.
- M2: keyboard selection and moves (arrows, H J K L, Shift/Alt+Shift moves, N, Shift+N, C).
- M2: add-card and add-column buttons; serialized writes with a conflict check, echo absorption and a cross-tab lock. Every move is one Roam undo step.
- M3: card chips for TODO/DONE, status, due date, child progress and reference count; Space expands a card's children with Roam's own outline.
- M3: WIP limits that warn and never block; column bindings to Done (Better Tasks) or a Task Status Tags status, written through those extensions only.
- M3: column menu (rename, WIP limit, binding, collapse, native view), full-width toggle, `/` filter, and a one-step "To do / Doing / Done" starter for empty boards.
- M3: per-board view settings on `roam/plexus-kanban/metadata`, `window.PlexusKanban` (apiVersion 1), four AI tools, and one palette command to switch a board to the native view.

## [0.0.1] - 2026-12-12 — scaffold

### Added

- Modular source and deterministic browser-ESM build with exactly pinned esbuild.
- Root Depot artifacts and matching GitHub Pages output.
- Idempotent lifecycle helpers for commands, watches, DOM, events, observers, and timers.
- Verified Roam settings panel example.
- Node test suite, CI, and GitHub Pages deployment workflow.
- Node.js 20-compatible build paths and browser-platform dependency enforcement.
- Build-time rejection of unresolved packages, Node built-ins, and remote imports.
- Generated-artifact drift enforcement and an automated secret scanner.
- Immutable GitHub Actions revisions and exact Developer Extension installation guidance.
