# ADR 281 — The canvas mounts a bundle's frame surface over the active frame

- **Status:** Accepted 2026-10-22.
- **Scope:** `apps/canvas/src/ui/FrameSurfaceHost.tsx`, `ViewportCanvas.tsx`, `main.tsx` and
  `plugin-host-options.ts` (`exitEditContext`); `packages/shell` (`registries/frame-surface.ts`,
  `ShellRegistries.frameSurfaces`, `focus/key-ownership.ts`, `state/edit-context-stack.tsx`).
  The contract is extensions ADR 334.

## Context

Extensions ADR 334 lets a bundle contribute a live DOM surface for one of its edit contexts. The
editor has to place it over the frame, keep it there, decide which events are the surface's,
and end the context when the surface asks.

## Decision

- **Where.** `FrameSurfaceHost` renders inside the viewport's host element, above the canvas and
  the overlay SVG and below the HUD, when the active edit context has a registered surface and
  its frame has geometry on a laid-out page. Its transform is computed from the same camera,
  page rectangles and element geometry the selection chrome and the content-point mapping use.
- **Events.** Pointer, double-click and context-menu events stop at the surface's root, so the
  canvas's tools and the click-outside commit do not see them. A press outside the surface still
  reaches the canvas and commits the context as before. A wheel is the surface's to stop: one it
  uses stops there, one it declines (the grid is at that edge, or Cmd/Ctrl-wheel) bubbles on and
  the canvas pans or zooms as ever.
- **Keys.** The root carries `data-paged-frame-surface`; `canvasKeyYields` treats focus inside
  it as owning the key, as it does for a dialog.
- **Exit.** The surface's `exit` and `host.shell.exitEditContext` commit or cancel the stack's
  top frame when it is of the bundle's type.
- **Selection moved.** When the selection moves to another element while a context is active,
  the stack now commits each frame before exiting (`exitAll({ commit: true })`), matching a click
  outside. Clearing the stack on document close still only exits.

## Consequences

- One viewport mounts the interactive surface; a second viewport shows page content, which
  updates when the context ends.
- The surface follows the current camera. If a fast pan shows the surface ahead of the canvas,
  the host will position it with the camera of the last presented frame instead.
- Full-screen presentation is a later decision (it builds on the shell's chrome regions).

## Amendment 2026-11-13

[ADR 1214](1214-one-way-out-of-a-context.md): a press outside the surface leaves the context
through the exit resolver (`leave("click-outside")`), not a plain commit; the selection moving
away leaves it the same way (`leaveAll("selection-change")`), and only when the selection lies
outside the context's scope. A dirty context whose module asks to be asked puts up the resolve
prompt instead.

## Amendment 2026-12-30: a surface that throws

The surface and its bar each stand inside an error net (`ContributionErrorBoundary`, amendment of
the same date to [ADR 208](208-tools-are-data-plus-gesture-handler.md)). A surface that throws is
gone with the box the host gave it, so presses reach the canvas and the frame again; full screen
ends with it. The context stays entered, the bar stays, and the notice's "Try again" draws the
surface anew.
