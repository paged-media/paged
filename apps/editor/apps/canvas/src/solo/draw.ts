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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Draw, as an application (editor ADR 1269): its menus, what stands beside
// the artboards at the start, and what of a publication it leaves out. A
// drawing is artboards with artwork on them: no pages, masters, threads or
// bleed, and the checks of a print job are one submenu of Window.

import type { ApplicationSpec } from "@paged-media/shell";
import { defineMessages } from "@paged-media/strings";

import { effectMenuRows } from "../commands/effect-menu";
import {
  editMenu,
  fileMenu,
  HELP_MENU,
  menu,
  panel,
  windowMenu,
  type Rows,
} from "./menus";

/** The words of these menus, translated where they are shown. */
defineMessages("menu", {
  "New drawing…": "New drawing…",
  "Place picture…": "Place picture…",
  "Place SVG…": "Place SVG…",
  "Export artboards as PDF, SVG, PNG…": "Export artboards as PDF, SVG, PNG…",
  "Export selection as SVG…": "Export selection as SVG…",
  Object: "Object",
  Path: "Path",
  Type: "Type",
  Select: "Select",
  Effect: "Effect",
  Transform: "Transform",
  Arrange: "Arrange",
  Artboards: "Artboards",
  Masks: "Masks",
  "Clipping mask": "Clipping mask",
  "Opacity mask": "Opacity mask",
  "Unlock all": "Unlock all",
  "Show all": "Show all",
  "Edit colors": "Edit colors",
  "Trace image": "Trace image",
  Blend: "Blend",
  Repeat: "Repeat",
  Pattern: "Pattern",
  Symbol: "Symbol",
  "Live paint": "Live paint",
  "Objects on path": "Objects on path",
  "Distort and warp": "Distort and warp",
  "Envelope distort": "Envelope distort",
  "Perspective grid": "Perspective grid",
  "Graphic style": "Graphic style",
  "Compound path": "Compound path",
  Pathfinder: "Pathfinder",
  Corners: "Corners",
  "Draw a shape": "Draw a shape",
  "Type on a path": "Type on a path",
  "Character formatting": "Character formatting",
  Alignment: "Alignment",
  "Select same": "Select same",
  "Fit artboard": "Fit artboard",
  "Fit all artboards": "Fit all artboards",
  "Fit selection": "Fit selection",
  "Snap and grid": "Snap and grid",
  "Print production": "Print production",
  Overprinting: "Overprinting",
});

const DRAW = "media.paged.draw.command";
const PANELS = "media.paged.draw.panel";
const from =
  (family: string) =>
  (...names: string[]): Rows =>
    names.map((name) => `${family}.${name}`);
const draw = from(DRAW);
const object = from("paged.object");
const path = from("paged.core");
const text = from("paged.text");
const view = from("paged.view");
const board = from("paged.artboard");
const named = (command: string, label: string) => ({ command, label });
const sub = (name: string, rows: Rows) => ({ menu: name, rows });

export const DRAW_APPLICATION: ApplicationSpec = {
  id: "draw",
  documentKind: "media.paged.draw.documentKind.drawing",
  library: true,
  recovery: true,
  newObjects: true,
  exports: ["paged.artboard.export", "paged.file.exportSvgSelection"],
  // What a selected object is painted with above the layers it is in.
  docks: {
    right: [
      ["paged.appearance", "paged.properties", "paged.swatches"],
      ["paged.layers", "paged.artboards"],
    ],
  },
  menus: [
    fileMenu({
      make: "New drawing…",
      place: [
        named("paged.insert.placeImage", "Place picture…"),
        named("paged.file.importSvg", "Place SVG…"),
      ],
      deliver: [
        named("paged.artboard.export", "Export artboards as PDF, SVG, PNG…"),
        named("paged.file.exportSvgSelection", "Export selection as SVG…"),
        "paged.file.print",
      ],
    }),
    editMenu([
      sub(
        "Edit colors",
        draw("recolorArtworkOptions", "generativeRecolorOptions"),
      ),
      sub(
        "Graphic style",
        draw(
          "saveGraphicStyle",
          "applyGraphicStyle",
          "redefineGraphicStyle",
          "breakGraphicStyleLink",
          "importGraphicStyles",
          "exportGraphicStyles",
        ),
      ),
    ]),
    menu(
      "Object",
      [
        sub("Transform", [
          "paged.transform.again",
          ...object("transformEachDialog"),
          "paged.transform.rotate90Clockwise",
          "paged.transform.rotate90Counterclockwise",
          "paged.transform.reflectHorizontal",
          "paged.transform.reflectVertical",
          "paged.core.duplicateElements",
        ]),
        sub(
          "Arrange",
          object("bringToFront", "bringForward", "sendBackward", "sendToBack"),
        ),
      ],
      object("group", "ungroup"),
      [
        ...object("lock"),
        named("paged.object.unlockAllOnSpread", "Unlock all"),
        ...object("hide"),
        named("paged.object.showAllOnSpread", "Show all"),
      ],
      [
        sub(
          "Artboards",
          board("add", "duplicate", "delete", "moveEarlier", "moveLater"),
        ),
      ],
      [
        sub("Masks", [
          sub(
            "Clipping mask",
            object(
              "makeClippingMask",
              "releaseClippingMask",
              "editClippingContents",
            ),
          ),
          sub("Opacity mask", path("applyOpacityMask", "releaseOpacityMask")),
        ]),
      ],
      [
        sub(
          "Blend",
          draw(
            "blendSelected",
            "updateBlend",
            "replaceBlendSpine",
            "reverseBlendSpine",
            "reverseBlendFrontToBack",
            "expandBlend",
            "releaseBlend",
          ),
        ),
        sub(
          "Repeat",
          draw(
            "makeRadialRepeat",
            "makeGridRepeat",
            "makeMirrorRepeat",
            "updateRepeat",
            "expandRepeat",
            "releaseRepeat",
          ),
        ),
        sub(
          "Pattern",
          draw(
            "makePatternFromSelection",
            "editPatternField",
            "releasePatternField",
            "savePatternSwatch",
          ),
        ),
        sub(
          "Symbol",
          draw(
            "defineSymbol",
            "placeSymbolInstance",
            "redefineSymbol",
            "breakSymbolLink",
            "resetSymbolTransform",
            "replaceSymbol",
            "symbolOptions",
          ),
        ),
        sub(
          "Live paint",
          draw("makeLivePaintGroup", "regenerateLivePaint", "releaseLivePaint"),
        ),
        sub(
          "Objects on path",
          draw(
            "makeObjectsOnPath",
            "updateObjectsOnPath",
            "expandObjectsOnPath",
            "releaseObjectsOnPath",
          ),
        ),
      ],
      [
        sub("Distort and warp", [
          sub(
            "Envelope distort",
            draw(
              "envelopeMakeWithWarp",
              "envelopeMakeWithMesh",
              "envelopeMakeWithTopObject",
              "envelopeEditContents",
              "envelopeMeshTool",
              "envelopeExpand",
            ),
          ),
          ...draw(
            "puppetWarpTool",
            "attachToPerspective",
            "releaseFromPerspective",
          ),
        ]),
        sub("Trace image", draw("imageTraceOptions", "retraceImage")),
        ...draw("rasterizeOptions", "expandAppearance"),
      ],
      object("delete"),
    ),
    menu(
      "Path",
      [
        ...path("joinPaths", "closePath"),
        ...draw("averageEndpoints", "reversePathDirection"),
      ],
      [
        ...path("outlineStroke"),
        ...draw("offsetPathOptions", "simplifyPathOptions", "widthProfile"),
      ],
      [
        sub("Compound path", draw("makeCompoundPath", "releaseCompoundPath")),
        sub(
          "Pathfinder",
          from("paged.pathfinder")(
            "unite",
            "subtract",
            "minusBack",
            "intersect",
            "exclude",
            "divide",
            "trim",
            "merge",
            "crop",
            "outline",
          ),
        ),
        sub(
          "Corners",
          from("paged.corners")(
            "rounded",
            "inverseRounded",
            "bevel",
            "fancy",
            "none",
          ),
        ),
      ],
      [
        sub("Draw a shape", [
          ...from("paged.insert")("rectangle", "ellipse", "line", "star"),
          ...draw(
            "insertArcOptions",
            "insertSpiralOptions",
            "insertRectGridOptions",
            "insertPolarGridOptions",
            "insertFlareOptions",
          ),
        ]),
      ],
      draw("brushes", "brushOptions", "newBrush", "removeBrush"),
    ),
    menu(
      "Type",
      [
        panel("paged.character"),
        panel("paged.paragraph"),
        panel("paged.glyphs"),
      ],
      [
        sub(
          "Character formatting",
          text(
            "bold",
            "italic",
            "underline",
            "strikethrough",
            "allCaps",
            "smallCaps",
            "superscript",
            "subscript",
            "growFont",
            "shrinkFont",
            "increaseTracking",
            "decreaseTracking",
          ),
        ),
        sub(
          "Alignment",
          text("alignLeft", "alignCenter", "alignRight", "justify"),
        ),
      ],
      [
        sub("Type on a path", path("attachTextToPath", "detachTextFromPath")),
        ...draw("createOutlines"),
      ],
      draw("textToVectorOptions"),
    ),
    menu(
      "Select",
      [
        ...object("selectParentGroup"),
        ...from("paged.edit")("selectAbove", "selectBelow"),
      ],
      [
        sub(
          "Select same",
          draw(
            "selectSameFill",
            "selectSameStroke",
            "selectSameStrokeWeight",
            "selectSameOpacity",
            "selectSameBlendMode",
            "selectSameAppearance",
            "selectSameGraphicStyle",
            "selectSameSymbolInstance",
            "selectSameShapeKind",
          ),
        ),
        ...draw("globalEdit"),
      ],
    ),
    menu(
      "Effect",
      [
        panel("paged.effects"),
        panel("paged.transparency"),
        "paged.effects.globalLight",
      ],
      effectMenuRows(),
    ),
    menu(
      "View",
      [
        ...view("zoomIn", "zoomOut", "zoom100"),
        named("paged.view.fitPage", "Fit artboard"),
        named("paged.view.zoomFit", "Fit all artboards"),
        named("paged.view.fitSelection", "Fit selection"),
      ],
      view("outline", "pixelPreview"),
      [
        sub(
          "Snap and grid",
          view(
            "smartGuides",
            "toggleSnapToPoints",
            "toggleGuides",
            "showGrid",
            "snapToGrid",
            "pixelGrid",
            "snapToPixel",
          ),
        ),
        sub(
          "Perspective grid",
          draw(
            "perspectiveShowGrid",
            "perspectiveHideGrid",
            "perspectiveLockGrid",
            "perspectiveUnlockGrid",
            "perspectiveOnePoint",
            "perspectiveTwoPoint",
            "perspectiveThreePoint",
          ),
        ),
      ],
      view("focusWorkspace"),
    ),
    windowMenu(
      [
        panel("paged.artboards"),
        panel("paged.layers"),
        panel("paged.appearance"),
      ],
      [
        panel("paged.align"),
        panel("paged.pathfinder"),
        panel("paged.object-transform"),
        panel("paged.stroke"),
        panel("paged.swatches"),
        panel("paged.color"),
      ],
      [
        panel(`${PANELS}.graphicStyles`),
        panel(`${PANELS}.symbols`),
        panel(`${PANELS}.brushes`),
        panel(`${PANELS}.pattern`),
      ],
      [panel("paged.properties"), panel("paged.history")],
      [
        panel("paged.object-export"),
        sub("Print production", [
          panel("paged.preflight"),
          panel("paged.separations"),
          panel("paged.export-inspector"),
          named(panel("paged.attributes"), "Overprinting"),
          "paged.view.overprintPreview",
        ]),
      ],
    ),
    HELP_MENU,
  ],
};

/** What a drawing has nothing of: search does not offer it, and the page's
 *  own furniture is not drawn. */
export const DRAW_FEATURES: Readonly<Record<string, boolean>> = {
  "command:paged.page.*": false,
  "command:paged.layout.*": false,
  "command:paged.template.*": false,
  "command:paged.documentMap.*": false,
  "command:paged.table.*": false,
  "command:paged.links.*": false,
  "command:paged.verb.*": false,
  "command:paged.file.newDialog": false,
  "command:paged.file.newFromBrief": false,
  "command:paged.file.openPdf": false,
  "command:paged.file.publicationSetup": false,
  "command:paged.file.package": false,
  "command:paged.file.saveAsIdml": false,
  ...Object.fromEntries(
    [
      "insert.footnote",
      "insert.endnote",
      "insert.bookmark",
      "insert.crossReference",
      "insert.indexEntry",
      "insert.newPage",
      "insert.appendPage",
      "insert.deletePage",
      "insert.facingPages",
      "insert.table",
      "insert.tableDialog",
      "core.createMaster",
      "core.renameMaster",
      "core.deleteMaster",
      "core.deleteSection",
      "core.insertAnchoredFrame",
      "core.movePage",
      "view.toggleTextThreads",
      "view.toggleBaselineGrid",
      "view.toggleMarginsColumns",
      "view.toggleOversetMarkers",
      "view.toggleHeadingAnchors",
      "view.toggleDataMarkers",
      "view.fitSpread",
      "picture.fitImage",
      "picture.fillFrame",
    ].map((id) => [`command:paged.${id}`, false]),
  ),
};

/** What search offers first. */
export const DRAW_SUGGESTIONS: readonly string[] = [
  "paged.file.new",
  "paged.artboard.add",
  "paged.artboard.export",
  "paged.pathfinder.unite",
  "paged.core.outlineStroke",
];
