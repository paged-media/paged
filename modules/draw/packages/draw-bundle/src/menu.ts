/**
 * paged.draw — the menu bar entries.
 *
 * THE GAP THIS CLOSES. This bundle registers 92 commands and, until the
 * contract grew `contribute.menu()` (plugin-api 0.2.33), not one of them
 * could reach the menu bar. Every verb was findable only through Cmd+K,
 * where it appeared as a raw command id. A user who did not already know
 * that "pathfinder unite" existed had no way to discover it — and a
 * drawing tool whose Object menu is empty does not read as a drawing
 * tool.
 *
 * WHY A TOP-LEVEL `Draw` MENU. The host's own menus describe a page:
 * File, Edit, View, Object, Type, Layout. Draw's verbs are about the
 * SHAPE under the cursor, and folding ninety of them into `Object` would
 * bury the host's five insert items under a plugin's tree. A path whose
 * first segment names an existing menu merges into it; a new first
 * segment inserts a new top-level menu — so `Draw/…` is one deliberate
 * top-level entry rather than ninety intrusions.
 *
 * WHY `scope: "document"` AND NOT the vectorGraphic context. Tempting,
 * and wrong: these verbs act on the SELECTION on the page — you select a
 * rectangle and unite it with another — not on the inside of a graphic
 * you have double-clicked into. Scoping them to `vectorGraphic` would
 * hide the entire menu at exactly the moment a user reaches for it. The
 * context-scoped form exists for verbs that are genuinely interior; none
 * of draw's are.
 *
 * WHAT IS DELIBERATELY ABSENT. Rename/delete/select-instances verbs are
 * panel management — they need a row selected in the Symbols or Graphic
 * Styles panel to mean anything, and a menu item that silently no-ops
 * because no row is selected is the dead affordance this project keeps
 * arguing against. They stay in their panels, where the row is.
 */

import type { BundleHost, Disposable } from "@paged-media/plugin-api";
import { defineMessages } from "@paged-media/strings";

/** The menu segments this bundle creates, for the shell's `menuLabel`:
 *  a path is an identity and stays English (the host's Object and Edit
 *  menus among them); the shell shows each segment in the editor's
 *  language. */
defineMessages("menu", {
  Draw: "Draw",
  Path: "Path",
  "Outline stroke": "Outline stroke",
  "Outline stroke options…": "Outline stroke options…",
  "Offset path…": "Offset path…",
  "Simplify…": "Simplify…",
  "Join endpoints": "Join endpoints",
  "Average endpoints": "Average endpoints",
  "Close path": "Close path",
  "Reverse path direction": "Reverse path direction",
  Stroke: "Stroke",
  "Width profile…": "Width profile…",
  "Brushes…": "Brushes…",
  "Brush options…": "Brush options…",
  "Remove brush": "Remove brush",
  "New brush from selection": "New brush from selection",
  "Update linked recipes": "Update linked recipes",
  "Compound path": "Compound path",
  Make: "Make",
  Release: "Release",
  Repeat: "Repeat",
  Radial: "Radial",
  Grid: "Grid",
  Mirror: "Mirror",
  Update: "Update",
  Expand: "Expand",
  Pattern: "Pattern",
  "Make from selection": "Make from selection",
  "Edit tile field": "Edit tile field",
  "Save as pattern swatch": "Save as pattern swatch",
  Appearance: "Appearance",
  Bake: "Bake",
  "Graphic style": "Graphic style",
  "Save from selection": "Save from selection",
  Apply: "Apply",
  Redefine: "Redefine",
  "Break link": "Break link",
  Symbol: "Symbol",
  "Define from selection": "Define from selection",
  "Place instance": "Place instance",
  "Reset transform": "Reset transform",
  "Replace symbol": "Replace symbol",
  "Symbol options…": "Symbol options…",
  "Live paint": "Live paint",
  Regenerate: "Regenerate",
  Blend: "Blend",
  "Make blend": "Make blend",
  "Replace spine": "Replace spine",
  "Reverse spine": "Reverse spine",
  "Reverse front to back": "Reverse front to back",
  "Objects on path": "Objects on path",
  "Type on a path": "Type on a path",
  Attach: "Attach",
  Detach: "Detach",
  Type: "Type",
  "Create outlines": "Create outlines",
  "Insert arc…": "Insert arc…",
  "Insert spiral…": "Insert spiral…",
  "Insert rectangular grid…": "Insert rectangular grid…",
  "Insert flare…": "Insert flare…",
  "Insert polar grid…": "Insert polar grid…",
  "Select same": "Select same",
  Fill: "Fill",
  "Stroke weight": "Stroke weight",
  "Stroke weight within…": "Stroke weight within…",
  Opacity: "Opacity",
  "Blending mode": "Blending mode",
  "Symbol instance": "Symbol instance",
  "Shape kind": "Shape kind",
  "Geometry (Global Edit)": "Geometry (Global Edit)",
  "Image trace…": "Image trace…",
  "Re-trace image": "Re-trace image",
  "Edit colors": "Edit colors",
  "Recolor artwork…": "Recolor artwork…",
  "Generative recolor…": "Generative recolor…",
  "Text to vector…": "Text to vector…",
  "Rasterize…": "Rasterize…",
  "Puppet warp": "Puppet warp",
  Perspective: "Perspective",
  "Attach to active plane": "Attach to active plane",
  "Release with perspective": "Release with perspective",
  "Perspective grid": "Perspective grid",
  "Show grid": "Show grid",
  "Hide grid": "Hide grid",
  "Lock grid": "Lock grid",
  "Unlock grid": "Unlock grid",
  "One-point perspective": "One-point perspective",
  "Two-point perspective": "Two-point perspective",
  "Three-point perspective": "Three-point perspective",
  "Envelope distort": "Envelope distort",
  "Import library": "Import library",
  "Export library": "Export library",
  "Make with warp": "Make with warp",
  "Make with mesh": "Make with mesh",
  "Make with top object": "Make with top object",
  "Edit contents": "Edit contents",
  "Envelope mesh tool": "Envelope mesh tool",
  "Expand appearance": "Expand appearance",
  // The Direct Layout routes (editor ADR 1248): Draw ▸ Distort and warp,
  // Draw ▸ Trace image…, and Insert ▸ More shapes. The former segments
  // above stay: search reads a moved row's old path in the editor's
  // language through them.
  "Distort and warp": "Distort and warp",
  "Trace image…": "Trace image…",
  "More shapes": "More shapes",
  "Arc…": "Arc…",
  "Spiral…": "Spiral…",
  "Rectangular grid…": "Rectangular grid…",
  "Polar grid…": "Polar grid…",
  "Flare…": "Flare…",
});

const C = "media.paged.draw.command";

/** A row: `[path, command suffix, group, formerPaths]`. A row the Direct
 *  Layout menus moved (editor ADR 1248; the design brief's chapter 33)
 *  names the address it had, so a search for the old route and a profile
 *  that names its old `menu:` id still find it. */
type Row = [
  path: string,
  suffix: string,
  group: string,
  formerPaths?: readonly string[],
  /** More words search finds the row by (Direct Layout 24.13: the
   *  Brushes panel is "Vector brushes", apart from the image module's
   *  raster brush presets). */
  aliases?: readonly string[],
];

/** The Draw menu (Plugins ▸ Draw, and the bar's contextual Draw menu while
 *  a path is selected), in the brief's order (§08.11): Path, Compound path,
 *  Stroke, Type on a path, Graphic style, Blend, Repeat, Pattern, Symbol,
 *  Live paint, Objects on path, Distort and warp, Perspective, Expand
 *  appearance, Trace image…, Rasterize…, Text to vector…, Update linked
 *  recipes. POSITION IS ORDER: a row's order is its place in this table,
 *  so every level lists its rows, and its sections, as the table does.
 *
 *  A submenu sits in the section (group) of its first row. The first
 *  group of each submenu is named for the Draw menu's own section — `edit`
 *  (paths and strokes), `build` (the live recipes), `distort`, `convert`,
 *  `recipes` — so the top level divides into five sections, not one per
 *  submenu; the groups after the first divide the submenu itself. */
const DRAW_MENU: Row[] = [
  // ── Path ──
  //    AN ELLIPSIS MEANS PARAMETERS, and since the Path Options panel
  //    it means it truthfully: a "…" row RAISES that panel at its
  //    section (`commands/path-options.ts`) and changes nothing. The
  //    rows used to point at `offsetPath` / `simplifyPath` themselves,
  //    which ran one fixed set of numbers behind a label that promised
  //    a question. Those ids are still commands — run bare (the command
  //    palette, a keybinding) they repeat the values last applied from
  //    the panel — they are just no longer what a "…" row runs.
  // UX audit F-19 (editor ADR 1218): one home per command. Outline stroke
  // and Close path are the host's (Object ▸ Path), as Type on a path is
  // (Object ▸ Type on a path); the draw commands stay for the palette and
  // scripts, without a second menu row under another name.
  ["Draw/Path/Outline stroke options…", "outlineStrokeOptions", "edit"],
  ["Draw/Path/Offset path…", "offsetPathOptions", "edit"],
  ["Draw/Path/Simplify…", "simplifyPathOptions", "edit"],
  ["Draw/Path/Join endpoints", "joinEndpoints", "path-ends"],
  ["Draw/Path/Average endpoints", "averageEndpoints", "path-ends"],
  [
    "Draw/Path/Reverse path direction",
    "reversePathDirection",
    "path-direction",
  ],
  //    Create outlines — the frame's glyphs become compound paths (one
  //    per colour), the frame goes; protocol 66 (RFI C-69). It was
  //    Draw ▸ Type ▸ Create outlines, a submenu of one row.
  [
    "Draw/Path/Create outlines",
    "createOutlines",
    "type-outlines",
    ["Draw/Type/Create outlines"],
  ],

  // ── Compound path ──
  ["Draw/Compound path/Make", "makeCompoundPath", "edit"],
  ["Draw/Compound path/Release", "releaseCompoundPath", "edit"],

  // ── Stroke — (the dash editor is the host's: Object ▸ Stroke ▸ Dashes…).
  //    The width profile (the Width tool's bake, typed): run bare, the
  //    command raises the panel's Width profile section. ──
  ["Draw/Stroke/Width profile…", "widthProfile", "edit"],
  // WP6.4 — brushes as live stroke styles: the Brushes panel (libraries,
  // Brush Options, width profiles), and the two verbs that need no row.
  ["Draw/Stroke/Brushes…", "brushes", "brushes", undefined, ["Vector brushes"]],
  ["Draw/Stroke/Brush options…", "brushOptions", "brushes"],
  ["Draw/Stroke/Remove brush", "removeBrush", "brushes"],
  ["Draw/Stroke/New brush from selection", "newBrush", "brushes"],

  // ── Type on a path ──
  ["Draw/Type on a path/Attach", "attachTextToPath", "edit"],
  ["Draw/Type on a path/Detach", "detachTextFromPath", "edit"],

  // ── Graphic style ──
  ["Draw/Graphic style/Save from selection", "saveGraphicStyle", "build"],
  ["Draw/Graphic style/Apply", "applyGraphicStyle", "build"],
  ["Draw/Graphic style/Redefine", "redefineGraphicStyle", "build"],
  ["Draw/Graphic style/Break link", "breakGraphicStyleLink", "build"],
  //    Draw ADR 367 — the library as a file: import and export (no "…":
  //    they raise no panel; the host's file dialog asks the one question).
  ["Draw/Graphic style/Import library", "importGraphicStyles", "gs-library"],
  ["Draw/Graphic style/Export library", "exportGraphicStyles", "gs-library"],

  // ── Blend ──
  ["Draw/Blend/Make", "blendSelected", "build"],
  ["Draw/Blend/Update", "updateBlend", "build"],
  ["Draw/Blend/Replace spine", "replaceBlendSpine", "blend-spine"],
  ["Draw/Blend/Reverse spine", "reverseBlendSpine", "blend-spine"],
  [
    "Draw/Blend/Reverse front to back",
    "reverseBlendFrontToBack",
    "blend-spine",
  ],
  ["Draw/Blend/Expand", "expandBlend", "blend-end"],
  ["Draw/Blend/Release", "releaseBlend", "blend-end"],

  // ── Repeat ──
  ["Draw/Repeat/Radial", "makeRadialRepeat", "build"],
  ["Draw/Repeat/Grid", "makeGridRepeat", "build"],
  ["Draw/Repeat/Mirror", "makeMirrorRepeat", "build"],
  ["Draw/Repeat/Update", "updateRepeat", "repeat-edit"],
  ["Draw/Repeat/Expand", "expandRepeat", "repeat-edit"],
  ["Draw/Repeat/Release", "releaseRepeat", "repeat-edit"],

  // ── Pattern ──
  ["Draw/Pattern/Make from selection", "makePatternFromSelection", "build"],
  ["Draw/Pattern/Edit tile field", "editPatternField", "build"],
  ["Draw/Pattern/Release", "releasePatternField", "build"],
  ["Draw/Pattern/Save as pattern swatch", "savePatternSwatch", "build"],

  // ── Symbol ──
  ["Draw/Symbol/Define from selection", "defineSymbol", "build"],
  ["Draw/Symbol/Place instance", "placeSymbolInstance", "build"],
  ["Draw/Symbol/Redefine", "redefineSymbol", "build"],
  ["Draw/Symbol/Break link", "breakSymbolLink", "build"],
  ["Draw/Symbol/Reset transform", "resetSymbolTransform", "build"],
  // WP6.8 — engine symbols: Replace symbol (the selected instances draw the
  // chosen symbol) and Symbol options… (raises the panel's options).
  ["Draw/Symbol/Replace symbol", "replaceSymbol", "build"],
  ["Draw/Symbol/Symbol options…", "symbolOptions", "build"],

  // ── Live paint ──
  ["Draw/Live paint/Make", "makeLivePaintGroup", "build"],
  ["Draw/Live paint/Regenerate", "regenerateLivePaint", "build"],
  ["Draw/Live paint/Release", "releaseLivePaint", "build"],

  // ── Objects on path ──
  ["Draw/Objects on path/Make", "makeObjectsOnPath", "build"],
  ["Draw/Objects on path/Update", "updateObjectsOnPath", "build"],
  ["Draw/Objects on path/Expand", "expandObjectsOnPath", "build"],
  ["Draw/Objects on path/Release", "releaseObjectsOnPath", "build"],

  // ── Distort and warp — the brief gathers the envelope and puppet
  //    controls here; they were Object ▸ Puppet warp and Object ▸
  //    Envelope distort. WP6.7: Puppet warp switches to the tool
  //    (Illustrator lists no menu row; this one is for finding it).
  //    WP6.3 (draw ADR 367): Illustrator's Envelope Distort, over the
  //    engine's effect stack. ──
  [
    "Draw/Distort and warp/Puppet warp",
    "puppetWarpTool",
    "distort",
    ["Object/Puppet warp"],
  ],
  [
    "Draw/Distort and warp/Envelope distort/Make with warp",
    "envelopeMakeWithWarp",
    "envelope-make",
    ["Object/Envelope distort/Make with warp"],
  ],
  [
    "Draw/Distort and warp/Envelope distort/Make with mesh",
    "envelopeMakeWithMesh",
    "envelope-make",
    ["Object/Envelope distort/Make with mesh"],
  ],
  [
    "Draw/Distort and warp/Envelope distort/Make with top object",
    "envelopeMakeWithTopObject",
    "envelope-make",
    ["Object/Envelope distort/Make with top object"],
  ],
  [
    "Draw/Distort and warp/Envelope distort/Edit contents",
    "envelopeEditContents",
    "envelope-edit",
    ["Object/Envelope distort/Edit contents"],
  ],
  [
    "Draw/Distort and warp/Envelope distort/Envelope mesh tool",
    "envelopeMeshTool",
    "envelope-edit",
    ["Object/Envelope distort/Envelope mesh tool"],
  ],
  [
    "Draw/Distort and warp/Envelope distort/Expand",
    "envelopeExpand",
    "envelope-expand",
    ["Object/Envelope distort/Expand"],
  ],

  // ── Perspective — Illustrator's Object ▸ Perspective pair, and the
  //    drawing grid (it was View ▸ Perspective grid). Show / Hide and
  //    Lock / Unlock are separate rows: a menu entry carries no checked
  //    state. ──
  [
    "Draw/Perspective/Attach to active plane",
    "attachToPerspective",
    "distort",
    ["Object/Perspective/Attach to active plane"],
  ],
  [
    "Draw/Perspective/Release with perspective",
    "releaseFromPerspective",
    "distort",
    ["Object/Perspective/Release with perspective"],
  ],
  [
    "Draw/Perspective/Perspective grid/Show grid",
    "perspectiveShowGrid",
    "persp-show",
    ["View/Perspective grid/Show grid"],
  ],
  [
    "Draw/Perspective/Perspective grid/Hide grid",
    "perspectiveHideGrid",
    "persp-show",
    ["View/Perspective grid/Hide grid"],
  ],
  [
    "Draw/Perspective/Perspective grid/Lock grid",
    "perspectiveLockGrid",
    "persp-lock",
    ["View/Perspective grid/Lock grid"],
  ],
  [
    "Draw/Perspective/Perspective grid/Unlock grid",
    "perspectiveUnlockGrid",
    "persp-lock",
    ["View/Perspective grid/Unlock grid"],
  ],
  [
    "Draw/Perspective/Perspective grid/One-point perspective",
    "perspectiveOnePoint",
    "persp-preset",
    ["View/Perspective grid/One-point perspective"],
  ],
  [
    "Draw/Perspective/Perspective grid/Two-point perspective",
    "perspectiveTwoPoint",
    "persp-preset",
    ["View/Perspective grid/Two-point perspective"],
  ],
  [
    "Draw/Perspective/Perspective grid/Three-point perspective",
    "perspectiveThreePoint",
    "persp-preset",
    ["View/Perspective grid/Three-point perspective"],
  ],

  // ── Expand appearance (WP6.3, draw ADR 367): the effect stack baked
  //    into paths; it was Object ▸ Expand appearance. ──
  [
    "Draw/Expand appearance",
    "expandAppearance",
    "distort",
    ["Object/Expand appearance"],
  ],

  // ── Trace ── the "…" raises the Image Trace panel (presets, options,
  //    Trace / Re-trace). Re-trace image keeps its own command (the trace
  //    again with the record's previous settings: the panel's Re-trace,
  //    the palette, a script) and no row of its own: the brief's chapter
  //    33 routes it to Trace image…, and its old address is this row's.
  [
    "Draw/Trace image…",
    "imageTraceOptions",
    "convert",
    ["Draw/Image trace…", "Draw/Re-trace image"],
  ],
  // ── Rasterize — the selection becomes one image frame (extensions ADR
  //    338). The "…" raises the Path Options panel's Rasterize section
  //    (resolution, background). It was Object ▸ Rasterize…. ──
  ["Draw/Rasterize…", "rasterizeOptions", "convert", ["Object/Rasterize…"]],
  // WP8.3 — Text to vector: the agent writes an SVG, or a generated picture
  // is traced. The "…" raises the panel where the prompt is typed.
  ["Draw/Text to vector…", "textToVectorOptions", "convert"],

  // ── Every recipe the selection is a source of (pattern, repeat, blend,
  //    objects on a path, live paint), rebuilt in one go. ──
  ["Draw/Update linked recipes", "updateLinkedRecipes", "recipes"],
];

/** A row in one of the host's own menus: `[path, command suffix, group,
 *  order, formerPaths]`, at the group and order of the host's section it
 *  joins (a submenu takes the group and the lowest order of its first
 *  row; another group would draw a separator). */
type HostRow = [
  path: string,
  suffix: string,
  group: string,
  order: number,
  formerPaths?: readonly string[],
];

const HOST_MENU_ROWS: HostRow[] = [
  // ── Insert ▸ More shapes, beside the host's Star…: each mints a new
  //    page item, and raises the Path Options panel at its section (see
  //    "AN ELLIPSIS MEANS PARAMETERS" above); the panel's Insert button
  //    is what mints it. They were Object ▸ Insert arc… and its siblings.
  //    WP6.1 part 2: the Flare tool's dialog, reached from the menu as
  //    well (a click with the tool raises the same section). ──
  [
    "Insert/More shapes/Arc…",
    "insertArcOptions",
    "shapes",
    14,
    ["Object/Insert arc…"],
  ],
  [
    "Insert/More shapes/Spiral…",
    "insertSpiralOptions",
    "shapes",
    15,
    ["Object/Insert spiral…"],
  ],
  [
    "Insert/More shapes/Rectangular grid…",
    "insertRectGridOptions",
    "shapes",
    16,
    ["Object/Insert rectangular grid…"],
  ],
  [
    "Insert/More shapes/Polar grid…",
    "insertPolarGridOptions",
    "shapes",
    17,
    ["Object/Insert polar grid…"],
  ],
  [
    "Insert/More shapes/Flare…",
    "insertFlareOptions",
    "shapes",
    18,
    ["Object/Insert flare…"],
  ],

  // ── Edit ▸ Select same, beside Select all, where selection verbs live. ──
  ["Edit/Select same/Fill", "selectSameFill", "select", 11],
  ["Edit/Select same/Stroke", "selectSameStroke", "select", 12],
  ["Edit/Select same/Stroke weight", "selectSameStrokeWeight", "select", 13],
  //    The tolerance row raises the Path Options panel; the plain row
  //    above stays an exact match (commands/select-same.ts).
  [
    "Edit/Select same/Stroke weight within…",
    "selectSameStrokeWeightOptions",
    "select",
    14,
  ],
  ["Edit/Select same/Opacity", "selectSameOpacity", "select-same-more", 15],
  [
    "Edit/Select same/Blending mode",
    "selectSameBlendMode",
    "select-same-more",
    16,
  ],
  [
    "Edit/Select same/Appearance",
    "selectSameAppearance",
    "select-same-more",
    17,
  ],
  [
    "Edit/Select same/Graphic style",
    "selectSameGraphicStyle",
    "select-same-more",
    18,
  ],
  [
    "Edit/Select same/Symbol instance",
    "selectSameSymbolInstance",
    "select-same-more",
    19,
  ],
  [
    "Edit/Select same/Shape kind",
    "selectSameShapeKind",
    "select-same-more",
    20,
  ],
  //    Global Edit selects by GEOMETRY (commands/global-edit.ts): the
  //    selection half of Illustrator's mode, not the mode.
  [
    "Edit/Select same/Geometry (Global Edit)",
    "globalEdit",
    "select-same-geometry",
    21,
  ],

  // ── Colour — Recolor Artwork in Edit ▸ Edit colors, where Illustrator
  //    keeps it; the "…" raises its panel. ──
  ["Edit/Edit colors/Recolor artwork…", "recolorArtworkOptions", "colors", 30],
  [
    "Edit/Edit colors/Generative recolor…",
    "generativeRecolorOptions",
    "colors",
    31,
  ],
];

/** The objects' context-menu shortcuts: `[path, command suffix, group]`. */
const CONTEXT_ROWS: ReadonlyArray<readonly [string, string, string]> = [
  ["Context/objects/Make blend", "blendSelected", "draw"],
];

/**
 * Register every menu entry. Returns one Disposable that drops them all,
 * so deactivate stays a single call.
 */
export function contributeMenu(host: BundleHost): Disposable {
  const handles: Disposable[] = [];
  let position = 0;
  for (const [path, suffix, group, formerPaths, aliases] of DRAW_MENU) {
    position += 1;
    handles.push(
      host.contribute.menu({
        path,
        command: `${C}.${suffix}`,
        group,
        order: position * 10,
        formerPaths,
        ...(aliases ? { aliases } : {}),
      }),
    );
  }
  for (const [path, suffix, group, order, formerPaths] of HOST_MENU_ROWS) {
    handles.push(
      host.contribute.menu({
        path,
        command: `${C}.${suffix}`,
        group,
        order,
        formerPaths,
      }),
    );
  }
  // Direct Layout 08.11: the objects' context menu offers Make blend as a
  // shortcut where it applies (two paths or two groups selected); the
  // Draw menu keeps its row and says why not (eligibility.ts).
  for (const [path, suffix, group] of CONTEXT_ROWS) {
    handles.push(
      host.contribute.menu({ path, command: `${C}.${suffix}`, group }),
    );
  }
  host.log.info(`contributed ${handles.length} menu entries`);
  return {
    dispose() {
      for (const h of handles) h.dispose();
      handles.length = 0;
    },
  };
}

/** Exported for the bundle's own test — the spec asserts every command
 *  named here is one the manifest actually declares, because the host
 *  REFUSES an entry pointing at nothing and a typo would otherwise
 *  surface as a missing menu item at runtime. Every row, `[path, command
 *  suffix, group, formerPaths]`: the Draw menu's in its order, then the
 *  host menus'. */
export const MENU_ENTRIES: readonly Row[] = [
  ...DRAW_MENU,
  ...HOST_MENU_ROWS.map(([path, suffix, group, , formerPaths]): Row => [
    path,
    suffix,
    group,
    formerPaths,
  ]),
];
export const DRAW_MENU_ENTRIES: readonly Row[] = DRAW_MENU;
export const HOST_MENU_ENTRIES: readonly HostRow[] = HOST_MENU_ROWS;
export const MENU_COMMAND_PREFIX = C;
