/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Concept 1 — the built-in InDesign tool catalog, transcribed from
// a reference screenshot (not published). DATA only here:
// id / title / icon / shortcut / flyout group / section / default.
//
// EVERY entry in this list must be one of exactly two things:
//
//   1. WORKING — it carries a `gesture`, or an app-level consumer
//      routes its id (Selection / Direct Selection / Type via the
//      `legacyKey` bridge, Hand / Zoom via canvas-panel).
//   2. AN HONEST STUB — `status: "planned"`, which the rail renders
//      dimmed and refuses to activate and for which the shell
//      registers no command and no keybinding.
//
// The third state this file used to be full of — a rail entry with
// neither a gesture nor a consumer, which accepts a click and then
// silently does nothing — is a bug, not a placeholder: the user gets
// no signal, so the dead affordance reads as a fault in their own
// input. It is strictly worse than a visible stub.
//
// A `shortcut` on a planned tool is a RESERVATION (INV-REG-1 keeps
// tool keys globally unique across the built-ins and every plugin
// bundle) — the key is held for the real implementation, never bound.
//
// Registration order == toolbox reading order, so the rail's slot
// order (first-seen group order) and section order come out right.
//
// Direct Layout BUD-2 — a `gesture` is `lazyGesture` over a dynamic
// import: a handler's code is fetched when its tool is first armed (or its
// rail slot first hovered or focused), never with the first paint, and a
// press made before it is there lands once it is. What the rail, the bar
// and Settings show without the handler — ids, options, defaults — is
// `./tool-options`.

import {
  lazyGesture,
  type CursorSpec,
  type ToolContribution,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";

import {
  ARTBOARD_OPTION_FIELDS,
  ARTBOARD_TOOL_ID,
  EYEDROPPER_OPTION_FIELDS,
  EYEDROPPER_TOOL_ID,
  FEATHER_OPTION_FIELDS,
  GRADIENT_FEATHER_TOOL_ID,
  GRADIENT_OPTION_FIELDS,
  GRADIENT_SWATCH_TOOL_ID,
  MEASURE_OPTION_FIELDS,
  MEASURE_TOOL_ID,
  MESH_OPTION_FIELDS,
  MESH_TOOL_ID,
  PAGE_OPTION_FIELDS,
  PAGE_TOOL_ID,
  PEN_OPTION_FIELDS,
  PEN_TOOL_ID,
  PENCIL_OPTION_FIELDS,
  PENCIL_TOOL_ID,
  POLYGON_OPTION_FIELDS,
} from "./tool-options";
import { MESH_TOOL, TOOL_FAMILIES } from "./messages";

export const BUILT_IN_TOOLS: ToolContribution[] = [
  // ── A · Selection tools ──────────────────────────────────────
  {
    id: "paged.tool.select",
    title: "Selection",
    description: "Select, move and resize whole objects.",
    icon: "tool-select",
    shortcut: "v",
    group: "select",
    section: "selection",
    cluster: "select",
    isGroupDefault: true,
    legacyKey: "select",
  },
  // Direct Selection edits a path's POINTS. It carries no `gesture` on
  // purpose: it is the Selection tool's pointer path (the `legacyKey`
  // bridge — a click selects what is under it, path or not) plus
  // path-edit mode, which `usePathEditMode` keeps on for as long as this
  // tool is in hand and the selection is a single path-bearing element.
  // So clicking a path with it shows its anchors and edits them, with no
  // Enter / double-click step in between; the dragging, the marquee, the
  // nudge and the delete are the path-edit session's
  // (`path-edit/direct-select-session.ts`, over paged.draw's machine).
  {
    id: "paged.tool.directSelect",
    title: "Direct Selection",
    description: "Select the points of a path and reshape it.",
    icon: "tool-directSelect",
    needs: "item.resize",
    shortcut: "a",
    group: "directSelect",
    section: "selection",
    cluster: "select",
    isGroupDefault: true,
    legacyKey: "select",
  },
  {
    id: "paged.tool.page",
    title: "Page",
    description:
      "Click a page to select it, drag to resize it; Alt-click inserts a page after it.",
    icon: "tool-page",
    needs: "document.pages",
    shortcut: "shift+p",
    group: "page",
    section: "selection",
    cluster: "select",
    isGroupDefault: true,
    // Editor-ops — click arms, Alt+click inserts after, drag resizes,
    // Delete removes the armed page (engine ops landed, protocol v24).
    gesture: lazyGesture(() =>
      import("./handlers/page-tool").then((m) => m.createPageHandler),
    ),
    // Direct Layout 09.04 — the page it acts on, "7 of 96"; the size,
    // master and Insert after are the host's bar controls.
    options: { toolId: PAGE_TOOL_ID, fields: PAGE_OPTION_FIELDS },
  },
  {
    // Engine ADR 1011 — pages as artboards placed freely on the canvas.
    // `shift+o` was the one free key (modules/draw/CLAUDE.md).
    id: "paged.tool.artboard",
    title: "Artboard",
    description:
      "Click an artboard to select it, drag to move it (snapping to the others), drag a handle to resize it; Alt-drag duplicates it.",
    icon: "tool-artboard",
    needs: "document.pages",
    shortcut: "shift+o",
    group: "page",
    section: "selection",
    cluster: "select",
    gesture: lazyGesture(() =>
      import("./handlers/artboard-tool").then((m) => m.createArtboardHandler),
    ),
    // Direct Layout 09.05 — the selected board's name and Snap to boards;
    // X, Y and the size are the host's bar controls.
    options: { toolId: ARTBOARD_TOOL_ID, fields: ARTBOARD_OPTION_FIELDS },
  },
  // STUB — the Gap tool resizes the WHITESPACE between neighbouring
  // frames, which needs a neighbourhood solver on top of `resizeFrame`
  // (the engine op exists; the editor-side geometry does not). `u` is
  // reserved, not bound.
  {
    id: "paged.tool.gap",
    title: "Gap",
    description: "Resize the space between neighboring objects.",
    icon: "tool-gap",
    needs: "item.resize",
    shortcut: "u",
    group: "gap",
    section: "selection",
    cluster: "select",
    isGroupDefault: true,
    status: "planned",
  },
  // STUB — the Content Conveyor collects page items into a holding bin
  // and places COPIES of them elsewhere. There is no element-duplicate
  // arm on the wire at all (`duplicatePage` is page-scoped), so this
  // pair cannot be built editor-side today. `b` is reserved, not bound.
  {
    id: "paged.tool.contentCollector",
    title: "Content Collector",
    description: "Collect objects to place copies of them elsewhere.",
    icon: "tool-contentCollector",
    needs: "item.duplicate",
    shortcut: "b",
    group: "content",
    section: "selection",
    cluster: "select",
    order: 0,
    isGroupDefault: true,
    status: "planned",
  },
  {
    id: "paged.tool.contentPlacer",
    title: "Content Placer",
    description: "Place the objects you collected.",
    icon: "tool-contentPlacer",
    needs: "document.add-item",
    group: "content",
    section: "selection",
    cluster: "select",
    order: 1,
    status: "planned",
  },

  // ── B · Drawing and Type tools ───────────────────────────────
  {
    id: "paged.tool.type",
    title: "Type",
    description: "Click to place a text caret; drag to draw a text frame.",
    icon: "tool-type",
    needs: "text.edit",
    shortcut: "t",
    group: "type",
    section: "drawType",
    cluster: "draw",
    order: 0,
    isGroupDefault: true,
    // `legacyKey` still routes the CLICK: ViewportCanvas sets the
    // hit-test filter to "text" and places a caret. The gesture handles
    // only the DRAG, because the pointer-up dispatch splits the two at
    // CLICK_DRAG_THRESHOLD_PX. Both halves are the tool; neither
    // replaces the other.
    legacyKey: "text",
    gesture: lazyGesture(() =>
      import("./handlers/type-tool").then((m) => m.createTypeHandler),
    ),
  },
  // RETIRED — "Type on a Path" used to sit here as an inert built-in
  // holding `shift+t`. paged.draw ships the working tool
  // (`media.paged.draw.tool.typeOnPath`, over core's v58
  // `attachTextToPath`) in this same `type` slot at order 2; the dead
  // built-in was shadowing it AND forcing it onto `shift+h`. Removing
  // it FREES `shift+t` — paged.draw should claim the canonical key for
  // `typeOnPath` (that assignment lives in the plugin's own repo).
  {
    id: "paged.tool.line",
    title: "Line",
    description: "Drag to draw a straight line.",
    icon: "tool-line",
    needs: "document.add-item",
    shortcut: "\\",
    group: "line",
    section: "drawType",
    cluster: "draw",
    isGroupDefault: true,
    // Editor-ops — drag → `insertLine` (protocol v24).
    gesture: lazyGesture(() =>
      import("./handlers/line-tool").then((m) => m.createLineHandler),
    ),
  },
  // W2.5 — the built-in Pen (group default of the "pen" slot): click =
  // corner anchor, click-drag = smooth anchor, Enter/first-anchor click
  // commits a single `insertPath`, Escape cancels. The Add/Delete/
  // Convert Anchor companions in the same slot are contributed by the
  // paged.draw BUNDLE (`media.paged.draw.tool.*`, registered via
  // `loadBundle(drawBundle)` in apps/canvas/main.tsx) and edit EXISTING
  // paths — orthogonal to authoring a new one here.
  {
    id: "paged.tool.pen",
    title: "Pen",
    description:
      "Click for corner points, drag for curves; Enter finishes the path.",
    icon: "tool-pen",
    needs: "document.add-item",
    shortcut: "p",
    group: "pen",
    section: "drawType",
    cluster: "draw",
    isGroupDefault: true,
    options: { toolId: PEN_TOOL_ID, fields: PEN_OPTION_FIELDS },
    gesture: lazyGesture(() =>
      import("./handlers/pen-tool").then((m) => m.createPenHandler),
    ),
  },
  {
    id: "paged.tool.pencil",
    title: "Pencil",
    description: "Drag to draw a freehand path.",
    icon: "tool-pencil",
    needs: "document.add-item",
    shortcut: "n",
    group: "pencil",
    section: "drawType",
    cluster: "draw",
    order: 0,
    isGroupDefault: true,
    // THE Pencil (paged.draw retired its own into this one, draw ADR
    // 359): freehand → vector-tools' PencilMachine (RDP, close-on-lift) →
    // `insertPath{smooth}`, the engine fitting the curve (v24).
    gesture: lazyGesture(() =>
      import("./handlers/pencil-tool").then((m) => m.createPencilHandler),
    ),
    options: { toolId: PENCIL_TOOL_ID, fields: PENCIL_OPTION_FIELDS },
  },
  {
    id: "paged.tool.smooth",
    title: "Smooth",
    description: "Click a path to smooth it.",
    icon: "tool-smooth",
    needs: "item.resize",
    group: "pencil",
    section: "drawType",
    cluster: "draw",
    order: 1,
    // Click a path → one `simplifyPath` (whole-element; see the
    // handler's honest-scope note). Tolerance is a tool option.
    gesture: lazyGesture(() =>
      import("./handlers/smooth-tool").then((m) => m.createSmoothHandler),
    ),
    options: {
      toolId: "paged.tool.smooth",
      fields: [
        {
          kind: "number",
          key: "tolerance",
          label: "Tolerance",
          min: 0.1,
          max: 20,
          step: 0.1,
          unit: "pt",
        },
      ],
    },
  },
  // RETIRED — "Erase" was an inert built-in with no shortcut. paged.draw
  // ships the working eraser (`media.paged.draw.tool.eraserBrush`,
  // `shift+i`) in the `pen` slot.

  // The three FRAME tools drive the same handlers as their Shape-slot
  // twins. In InDesign a graphic frame differs from a shape only in its
  // paint: the shape tools draw in the graphic default (no fill, a 1 pt
  // black stroke), a frame is a placeholder and stays unpainted, so a
  // photo placed into it is not outlined. In the paged model there is no
  // separate placeholder node kind at all — `insertFrame` / `insertOval`
  // / `insertPath` produce the Rectangle / Oval / Polygon that
  // `placeImage` targets, i.e. the frame. Wiring them to the existing
  // handlers (with `frame: true`) is therefore exactly what the rail
  // promises (and `f` is also a live pill on the Design-mode context
  // toolbar), not a second, parallel implementation.
  {
    id: "paged.tool.rectangleFrame",
    title: "Rectangle Frame",
    description: "Drag to draw a rectangular frame for an image or text.",
    icon: "tool-rectangleFrame",
    needs: "document.add-item",
    shortcut: "f",
    group: "frame",
    section: "drawType",
    cluster: "shapes",
    order: 0,
    isGroupDefault: true,
    gesture: lazyGesture(() =>
      import("./handlers/rectangle-tool").then(
        (m) => () => m.createRectangleHandler({ frame: true }),
      ),
    ),
  },
  {
    id: "paged.tool.ellipseFrame",
    title: "Ellipse Frame",
    description: "Drag to draw an elliptical frame for an image or text.",
    icon: "tool-ellipseFrame",
    needs: "document.add-item",
    group: "frame",
    section: "drawType",
    cluster: "shapes",
    order: 1,
    gesture: lazyGesture(() =>
      import("./handlers/ellipse-tool").then(
        (m) => () => m.createEllipseHandler({ frame: true }),
      ),
    ),
  },
  {
    id: "paged.tool.polygonFrame",
    title: "Polygon Frame",
    description: "Drag to draw a polygonal frame for an image or text.",
    icon: "tool-polygonFrame",
    needs: "document.add-item",
    group: "frame",
    section: "drawType",
    cluster: "shapes",
    order: 2,
    gesture: lazyGesture(() =>
      import("./handlers/polygon-tool").then(
        (m) => () => m.createPolygonHandler({ frame: true }),
      ),
    ),
    // Sides / star inset are read from the `paged.tool.polygon`
    // settings key — InDesign likewise gives the Polygon and Polygon
    // Frame tools ONE shared Polygon Settings dialog.
    options: {
      toolId: "paged.tool.polygon",
      fields: POLYGON_OPTION_FIELDS,
    },
  },
  {
    id: "paged.tool.rectangle",
    title: "Rectangle",
    description: "Drag to draw a rectangle.",
    icon: "tool-rectangle",
    needs: "document.add-item",
    shortcut: "m",
    group: "shape",
    section: "drawType",
    cluster: "shapes",
    order: 0,
    isGroupDefault: true,
    // Phase 2 — the first real gesture handler: drag → insertFrame.
    gesture: lazyGesture(() =>
      import("./handlers/rectangle-tool").then(
        (m) => () => m.createRectangleHandler(),
      ),
    ),
  },
  {
    id: "paged.tool.ellipse",
    title: "Ellipse",
    description: "Drag to draw an ellipse; Shift makes a circle.",
    icon: "tool-ellipse",
    needs: "document.add-item",
    shortcut: "l",
    group: "shape",
    section: "drawType",
    cluster: "shapes",
    order: 1,
    // W2.6 — drag → bounds preview → one `insertOval` (Shift = circle,
    // Alt = from centre; DR-02/DR-03).
    gesture: lazyGesture(() =>
      import("./handlers/ellipse-tool").then(
        (m) => () => m.createEllipseHandler(),
      ),
    ),
  },
  {
    id: "paged.tool.polygon",
    title: "Polygon",
    description:
      "Drag to draw a polygon or star; double-click for its settings.",
    icon: "tool-polygon",
    needs: "document.add-item",
    group: "shape",
    section: "drawType",
    cluster: "shapes",
    order: 2,
    // W2.6 — drag → N-gon/star preview → one `insertPath` (corner
    // anchors). Reads sides/starInset from tool-settings (T8 below).
    gesture: lazyGesture(() =>
      import("./handlers/polygon-tool").then(
        (m) => () => m.createPolygonHandler(),
      ),
    ),
    // T8 — the canonical tool-options example (double-click the slot).
    options: {
      toolId: "paged.tool.polygon",
      fields: POLYGON_OPTION_FIELDS,
    },
  },

  // ── C · Transformation tools ─────────────────────────────────
  {
    id: "paged.tool.scissors",
    title: "Scissors",
    description: "Click a point on a path to cut the path there.",
    icon: "tool-scissors",
    needs: "item.resize",
    shortcut: "c",
    group: "scissors",
    section: "transform",
    cluster: "transform",
    isGroupDefault: true,
    // Editor-ops — anchor click → `pathOpenAt` (protocol v24).
    gesture: lazyGesture(() =>
      import("./handlers/scissors-tool").then((m) => m.createScissorsHandler),
    ),
  },
  // Free Transform (editor ADR 295) — one handle box that moves,
  // scales, rotates and shears (each one engine gesture arm, the same
  // ones the selection chrome and the Rotate / Scale / Shear tools
  // drive) and distorts or puts in perspective (Cmd / Cmd+Alt+Shift on
  // a corner, or the Control bar's modes). The Control bar carries the
  // reference-point grid, the modes and a numeric shear while it is on.
  {
    id: "paged.tool.freeTransform",
    title: "Free Transform",
    description:
      "Move, scale, rotate, shear and distort the selection from one box.",
    icon: "tool-freeTransform",
    needs: "item.resize",
    shortcut: "e",
    group: "transform",
    section: "transform",
    cluster: "transform",
    order: 0,
    isGroupDefault: true,
    // Cmd is the distort / shear modifier here, not Direct Selection.
    cmdIsModifier: true,
    gesture: lazyGesture(() =>
      import("./handlers/free-transform-tool").then(
        (m) => m.createFreeTransformHandler,
      ),
    ),
  },
  // Rotate / Scale drive the engine's `{kind:"rotate"}` / `{kind:"scale"}`
  // gesture arms — the same arms the selection chrome's rotate handle and
  // Cmd+handle-drag already commit, and the same transforms the
  // Object/Transform panel writes numerically. Both pivot on the
  // selection centroid; Shift constrains engine-side.
  {
    id: "paged.tool.rotate",
    title: "Rotate",
    description: "Drag to rotate the selection around its reference point.",
    icon: "tool-rotate",
    needs: "item.rotate",
    shortcut: "r",
    group: "transform",
    section: "transform",
    cluster: "transform",
    order: 1,
    gesture: lazyGesture(() =>
      import("./handlers/transform-tools").then((m) => m.createRotateHandler),
    ),
  },
  {
    id: "paged.tool.scale",
    title: "Scale",
    description: "Drag to scale the selection from its reference point.",
    icon: "tool-scale",
    needs: "item.resize",
    shortcut: "s",
    group: "transform",
    section: "transform",
    cluster: "transform",
    order: 2,
    gesture: lazyGesture(() =>
      import("./handlers/transform-tools").then((m) => m.createScaleHandler),
    ),
  },
  {
    id: "paged.tool.shear",
    title: "Shear",
    description: "Drag to slant the selection.",
    icon: "tool-shear",
    needs: "item.resize",
    shortcut: "o",
    group: "transform",
    section: "transform",
    cluster: "transform",
    order: 3,
    // Editor-ops — worker gesture `{kind:"shear"}` (protocol v24).
    gesture: lazyGesture(() =>
      import("./handlers/shear-tool").then((m) => m.createShearHandler),
    ),
  },
  {
    id: "paged.tool.gradientSwatch",
    title: "Gradient Swatch",
    description:
      "Drag across an object to set its gradient's direction and length.",
    icon: "tool-gradientSwatch",
    needs: "appearance.fill",
    shortcut: "g",
    group: "gradientSwatch",
    section: "transform",
    cluster: "colour",
    isGroupDefault: true,
    order: 0,
    // Editor-ops — drag → batched gradient angle+length (v24). WP7.2 —
    // the `mode` option adds the freeform modes (engine ADR 1048).
    gesture: lazyGesture(() =>
      import("./handlers/gradient-tool").then(
        (m) => m.createGradientSwatchHandler,
      ),
    ),
    options: {
      toolId: GRADIENT_SWATCH_TOOL_ID,
      fields: GRADIENT_OPTION_FIELDS,
    },
  },
  // WP7.2 — the Mesh tool (engine ADR 1048): click a shape to give it a
  // gradient mesh and add mesh points, drag points and handles, colour
  // the selected points in the Color panel. In the Gradient Swatch slot,
  // as Illustrator keeps it beside its Gradient tool. No shortcut: the
  // single keys are all taken or reserved (INV-REG-1); the rail and the
  // palette reach it. Its words follow the editor's locale (getters).
  {
    id: MESH_TOOL_ID,
    get title() {
      return t(MESH_TOOL.title);
    },
    get description() {
      return t(MESH_TOOL.description);
    },
    icon: "tool-mesh",
    needs: "appearance.fill",
    group: "gradientSwatch",
    section: "transform",
    cluster: "colour",
    order: 1,
    gesture: lazyGesture(() =>
      import("./handlers/mesh-tool").then((m) => m.createMeshHandler),
    ),
    // Direct Layout 09.32 — the selected points' colour, on the bar.
    options: { toolId: MESH_TOOL_ID, fields: MESH_OPTION_FIELDS },
  },
  {
    id: "paged.tool.gradientFeather",
    title: "Gradient Feather",
    description: "Drag across an object to fade it to transparent.",
    icon: "tool-gradientFeather",
    needs: "appearance.effects",
    shortcut: "shift+g",
    group: "gradientFeather",
    section: "transform",
    cluster: "colour",
    isGroupDefault: true,
    // Editor-ops — drag → whole-struct `frameGradientFeather` (v24).
    gesture: lazyGesture(() =>
      import("./handlers/gradient-feather-tool").then(
        (m) => m.createGradientFeatherHandler,
      ),
    ),
    // Direct Layout 09.32 — the opacity ramp's two ends.
    options: {
      toolId: GRADIENT_FEATHER_TOOL_ID,
      fields: FEATHER_OPTION_FIELDS,
    },
  },

  // ── D · Modification and Navigation tools ────────────────────
  // STUB — an editorial Note is a story-level annotation. The engine
  // models notes and has the wire ops (`insertNote`, `editNote`,
  // `deleteNote`, `convertNoteToText`; engine ADR 172), so this tool is
  // no longer engine-blocked: it awaits its gesture handler. No shortcut
  // to reserve.
  {
    id: "paged.tool.note",
    title: "Note",
    description: "Add an editorial note to text.",
    icon: "tool-note",
    needs: "text.edit",
    group: "note",
    section: "modNav",
    cluster: "view",
    isGroupDefault: true,
    status: "planned",
  },
  // C-32 — the Eyedropper is BACK in the host, and this time it works.
  //
  // It was retired as an inert built-in because paged.draw shipped a
  // real one; that freed the rail but made the capability unreachable
  // for paged.image, which cannot import from a sibling bundle under
  // the isolation contract. A capability whose vocabulary is HOST
  // vocabulary belongs to the host once a second plugin needs it, and
  // colour is host vocabulary.
  //
  // One Eyedropper (PM-0017). Its `mode` option picks what a click samples:
  // the composited PIXEL (which only the host can see) or the OBJECT's typed
  // properties (fill, stroke, weight, opacity), which paged.draw's tool of
  // the same name used to do.
  {
    id: "paged.tool.eyedropper",
    title: "Eyedropper",
    description:
      "Click the page to pick up a color, or (Sample: Object appearance) click an object to copy its fill, stroke, effects and opacity onto the selection.",
    icon: "tool-eyedropper",
    needs: "appearance.fill",
    shortcut: "i",
    group: "eyedropper",
    section: "modNav",
    cluster: "colour",
    order: 0,
    isGroupDefault: true,
    gesture: lazyGesture(() =>
      import("./handlers/eyedropper-tool").then(
        (m) => m.createEyedropperHandler,
      ),
    ),
    options: {
      toolId: EYEDROPPER_TOOL_ID,
      fields: EYEDROPPER_OPTION_FIELDS,
    },
  },
  // Measure (PM-0017): drag to read a distance and an angle in pt. It was an
  // inert built-in, then paged.draw's; it is the host's again, and draw's is
  // gone.
  {
    id: "paged.tool.measure",
    title: "Measure",
    description:
      "Drag to measure a distance and an angle in pt; Shift snaps to 45 degrees.",
    icon: "tool-measure",
    shortcut: "shift+m",
    group: "measure",
    section: "modNav",
    cluster: "view",
    order: 1,
    gesture: lazyGesture(() =>
      import("./handlers/measure-tool").then((m) => m.createMeasureHandler),
    ),
    // Direct Layout 09.34 — what it reads, on the bar.
    options: { toolId: MEASURE_TOOL_ID, fields: MEASURE_OPTION_FIELDS },
  },
  {
    id: "paged.tool.hand",
    title: "Hand",
    description: "Drag to pan the view. Hold Space for it at any time.",
    icon: "tool-hand",
    shortcut: "h",
    group: "hand",
    section: "modNav",
    cluster: "view",
    isGroupDefault: true,
  },
  {
    id: "paged.tool.zoom",
    title: "Zoom",
    description: "Click to zoom in; Alt-click zooms out.",
    icon: "tool-zoom",
    shortcut: "z",
    group: "zoom",
    section: "modNav",
    cluster: "view",
    isGroupDefault: true,
  },
];

// Concept 1 (Phase 3) — base cursor per tool. Applied to the canvas
// overlay on tool activation; a handler's `cursorAt` may override it
// per pointer position. Injected here so every tool (including hidden
// flyout members) gets one without bloating each literal above.
const TEXT: CursorSpec = { kind: "css", token: "text" };
const CROSS: CursorSpec = { kind: "css", token: "crosshair" };
const TOOL_CURSORS: Record<string, CursorSpec> = {
  "paged.tool.type": TEXT,
  "paged.tool.line": CROSS,
  "paged.tool.pen": CROSS,
  "paged.tool.pencil": CROSS,
  "paged.tool.smooth": CROSS,
  "paged.tool.measure": CROSS,
  "paged.tool.rectangleFrame": CROSS,
  "paged.tool.ellipseFrame": CROSS,
  "paged.tool.polygonFrame": CROSS,
  "paged.tool.rectangle": CROSS,
  "paged.tool.ellipse": CROSS,
  "paged.tool.polygon": CROSS,
  "paged.tool.scissors": CROSS,
  "paged.tool.gradientSwatch": CROSS,
  "paged.tool.gradientFeather": CROSS,
  "paged.tool.mesh": CROSS,
  "paged.tool.hand": { kind: "css", token: "grab" },
  "paged.tool.zoom": { kind: "css", token: "zoom-in" },
};
for (const tool of BUILT_IN_TOOLS) {
  const cursor = TOOL_CURSORS[tool.id];
  if (cursor) tool.cursor = cursor;
}

// Direct Layout ch10 (editor ADR 1255): the core families the rail's
// cards show — a family across its slots, its sub-sections and the note it
// ends with. The words follow the editor's locale, so they are getters.
// Draw's and Image's tools name their own families.
type FamilyEntry = {
  family: () => string;
  subsection?: () => string;
  hint?: () => string;
};
const SELECTION_FAMILY = () => t(TOOL_FAMILIES.selection);
const TYPE_FAMILY = () => t(TOOL_FAMILIES.typeAndPaths);
const FRAMES_FAMILY = () => t(TOOL_FAMILIES.framesAndShapes);
const TRANSFORM_FAMILY = () => t(TOOL_FAMILIES.transformAndCut);
const COLOR_FAMILY = () => t(TOOL_FAMILIES.colorAndView);
const PAGES = () => t(TOOL_FAMILIES.pagesAndArtboards);
const DRAW_ON_PAGE = () => t(TOOL_FAMILIES.drawOnThePage);
const PAINTED = () => t(TOOL_FAMILIES.paintedShapes);
const CUT = () => t(TOOL_FAMILIES.cutAPath);
const INSPECT = () => t(TOOL_FAMILIES.inspectAndNavigate);
const TOOL_FAMILY: Record<string, FamilyEntry> = {
  "paged.tool.select": {
    family: SELECTION_FAMILY,
    hint: () => t(TOOL_FAMILIES.selectionHint),
  },
  "paged.tool.directSelect": { family: SELECTION_FAMILY },
  "paged.tool.page": { family: SELECTION_FAMILY, subsection: PAGES },
  "paged.tool.artboard": { family: SELECTION_FAMILY, subsection: PAGES },
  "paged.tool.type": {
    family: TYPE_FAMILY,
    hint: () => t(TOOL_FAMILIES.typeHint),
  },
  "paged.tool.line": { family: TYPE_FAMILY, subsection: DRAW_ON_PAGE },
  "paged.tool.pen": { family: TYPE_FAMILY, subsection: DRAW_ON_PAGE },
  "paged.tool.pencil": { family: TYPE_FAMILY, subsection: DRAW_ON_PAGE },
  "paged.tool.smooth": { family: TYPE_FAMILY, subsection: DRAW_ON_PAGE },
  "paged.tool.rectangleFrame": {
    family: FRAMES_FAMILY,
    hint: () => t(TOOL_FAMILIES.framesHint),
  },
  "paged.tool.ellipseFrame": { family: FRAMES_FAMILY },
  "paged.tool.polygonFrame": { family: FRAMES_FAMILY },
  "paged.tool.rectangle": { family: FRAMES_FAMILY, subsection: PAINTED },
  "paged.tool.ellipse": { family: FRAMES_FAMILY, subsection: PAINTED },
  "paged.tool.polygon": { family: FRAMES_FAMILY, subsection: PAINTED },
  "paged.tool.freeTransform": {
    family: TRANSFORM_FAMILY,
    hint: () => t(TOOL_FAMILIES.transformHint),
  },
  "paged.tool.rotate": { family: TRANSFORM_FAMILY },
  "paged.tool.scale": { family: TRANSFORM_FAMILY },
  "paged.tool.shear": { family: TRANSFORM_FAMILY },
  "paged.tool.scissors": { family: TRANSFORM_FAMILY, subsection: CUT },
  "paged.tool.gradientSwatch": {
    family: COLOR_FAMILY,
    hint: () => t(TOOL_FAMILIES.colorHint),
  },
  [MESH_TOOL_ID]: { family: COLOR_FAMILY },
  "paged.tool.gradientFeather": { family: COLOR_FAMILY },
  "paged.tool.eyedropper": { family: COLOR_FAMILY },
  "paged.tool.measure": { family: COLOR_FAMILY, subsection: INSPECT },
  "paged.tool.hand": { family: COLOR_FAMILY, subsection: INSPECT },
  "paged.tool.zoom": { family: COLOR_FAMILY, subsection: INSPECT },
};
for (const tool of BUILT_IN_TOOLS) {
  const entry = TOOL_FAMILY[tool.id];
  if (!entry) continue;
  Object.defineProperty(tool, "family", {
    get: entry.family,
    enumerable: true,
  });
  if (entry.subsection)
    Object.defineProperty(tool, "subsection", {
      get: entry.subsection,
      enumerable: true,
    });
  if (entry.hint)
    Object.defineProperty(tool, "familyHint", {
      get: entry.hint,
      enumerable: true,
    });
}
