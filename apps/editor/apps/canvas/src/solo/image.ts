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

// Paged Image as a program of its own (editor ADR 1265, 1266; image ADR
// 498): a picture in its own file, its pixels being edited from the moment it
// is open. What the picture editor offers for a picture on a page (going back
// to its frame, committing to the document, placing) has no place here.

import type { ApplicationSpec } from "@paged-media/shell";
import { defineMessages } from "@paged-media/strings";

import { NO_PAGE_OBJECTS } from "./features";
import {
  fileMenu,
  HELP_MENU,
  menu,
  panel,
  SETTINGS,
  windowMenu,
  type Rows,
} from "./menus";

/** The words of these menus, translated where they are shown. */
defineMessages("menu", {
  "New picture…": "New picture…",
  Layer: "Layer",
  Select: "Select",
  Filter: "Filter",
  Transform: "Transform",
  Fill: "Fill",
  Presets: "Presets",
  Mode: "Mode",
  "Rotate picture": "Rotate picture",
  "Color adjustments": "Color adjustments",
  Crop: "Crop",
  Proof: "Proof",
  "New adjustment layer": "New adjustment layer",
  "New fill layer": "New fill layer",
  "Layer mask": "Layer mask",
  "Vector mask": "Vector mask",
  "Layer style": "Layer style",
  "Smart object": "Smart object",
  Merge: "Merge",
  Distribute: "Distribute",
  Align: "Align",
  Type: "Type",
  Path: "Path",
  Blur: "Blur",
  "Blur gallery": "Blur gallery",
  Distort: "Distort",
  "Filter gallery": "Filter gallery",
  Artistic: "Artistic",
  "Brush strokes": "Brush strokes",
  Sketch: "Sketch",
  Texture: "Texture",
  Noise: "Noise",
  Pixelate: "Pixelate",
  Render: "Render",
  Sharpen: "Sharpen",
  Stylize: "Stylize",
  Other: "Other",
  "Neural filters": "Neural filters",
  Generate: "Generate",
  Guides: "Guides",
  "Ruler units": "Ruler units",
  "Slices, notes and counts": "Slices, notes and counts",
  "Image adjustments": "Image adjustments",
  "Fit picture in window": "Fit picture in window",
});

const IMAGE = "media.paged.image.command";
const PANELS = "media.paged.image.panel";
const image = (...names: string[]): Rows =>
  names.map((name) => `${IMAGE}.${name}`);
const sub = (name: string, ...names: string[]) => ({
  menu: name,
  rows: image(...names),
});
/** `filter("Blur", "GaussianBlur")`: a submenu of filters by their names. */
const filters = (name: string, ids: string[], ...more: string[]) =>
  sub(name, ...ids.map((id) => `filter${id}`), ...more);

export const IMAGE_APPLICATION: ApplicationSpec = {
  id: "image",
  documentKind: "media.paged.image.documentKind.picture",
  library: true,
  recovery: true,
  exports: [`${IMAGE}.exportAs`, `${IMAGE}.exportSlices`],
  // The picture to the left, what is done to it above its layers.
  docks: {
    right: [
      [`${PANELS}.adjustments`, "paged.color", "paged.history"],
      ["paged.layers"],
    ],
  },
  menus: [
    fileMenu({
      make: "New picture…",
      deliver: image("exportAs", "exportSlices"),
    }),
    menu(
      "Edit",
      ["paged.editor.undo", "paged.editor.redo"],
      [
        sub(
          "Transform",
          "freeTransform",
          "transformDistort",
          "transformPerspective",
          "transformWarp",
          "puppetWarp",
          "contentAwareScale",
        ),
        sub(
          "Fill",
          "fillForeground",
          "fillSelection",
          "fillPattern",
          "fillNoise",
          "contentAwareFill",
          "contentAwareFillWorkspace",
        ),
      ],
      [
        sub(
          "Presets",
          "definePattern",
          "defineBrushPreset",
          "importBrushPresets",
          "loadBrushLibrary",
          "exportBrushPresetsAbr",
          "exportBrushPresetsJson",
          "presetManager",
        ),
      ],
      image("newSnapshot", "historyOptions"),
      SETTINGS,
    ),
    menu(
      "Image",
      [
        sub(
          "Mode",
          "modeGray",
          "modeRgb",
          "modeCmyk",
          "modeLab",
          "modeIndexed",
          "modeMultichannel",
          "modeBits8",
          "modeBits16",
          "modeBits32",
        ),
        sub(
          "Color adjustments",
          "filterShadowsHighlights",
          "filterHdrToning",
          "filterMatchColor",
          "filterReplaceColor",
          "filterGradientMap",
          "filterSelectiveColour",
          "filterDevelop",
          "desaturate",
          "equalize",
        ),
        ...image("autoEnhance"),
      ],
      [
        ...image("imageSize", "trim"),
        sub("Crop", "commitCrop", "commitPerspectiveCrop"),
        sub(
          "Rotate picture",
          "rotateCw",
          "rotateCcw",
          "rotate180",
          "rotateArbitrary",
          "straightenToRuler",
          "flipHorizontal",
          "flipVertical",
        ),
      ],
      [
        sub(
          "Generate",
          "generateImage",
          "generativeFill",
          "generativeExpand",
          "skyReplacement",
          "colorize",
          "skinSmoothing",
          "removeHq",
          "removeBackground",
        ),
      ],
    ),
    menu(
      "Layer",
      [
        ...image("addLayer", "layerViaCopy", "layerViaCut"),
        sub(
          "New adjustment layer",
          "newAdjustmentBrightnessContrast",
          "newAdjustmentLevels",
          "newAdjustmentCurves",
          "newAdjustmentExposure",
          "newAdjustmentVibrance",
          "newAdjustmentHueSaturation",
          "newAdjustmentColorBalance",
          "newAdjustmentBlackWhite",
          "newAdjustmentPhotoFilter",
          "newAdjustmentChannelMixer",
          "newAdjustmentColorLookup",
          "newAdjustmentInvert",
          "newAdjustmentPosterize",
          "newAdjustmentThreshold",
          "newAdjustmentGradientMap",
          "newAdjustmentSelectiveColor",
          "newAdjustmentDevelop",
        ),
        sub(
          "New fill layer",
          "newFillSolid",
          "newFillGradient",
          "newFillPattern",
        ),
      ],
      [
        sub(
          "Layer style",
          "blendingOptions",
          "layerStyleBevel",
          "layerStyleStroke",
          "layerStyleInnerShadow",
          "layerStyleInnerGlow",
          "layerStyleSatin",
          "layerStyleColorOverlay",
          "layerStyleGradientOverlay",
          "layerStylePatternOverlay",
          "layerStyleOuterGlow",
          "layerStyleDropShadow",
          "copyLayerStyle",
          "pasteLayerStyle",
          "clearLayerStyle",
          "globalLight",
          "toggleEffects",
          "scaleEffects",
        ),
        sub("Layer mask", "addLayerMask", "addLayerMaskHideAll"),
        sub(
          "Vector mask",
          "vectorMaskRevealAll",
          "vectorMaskHideAll",
          "vectorMaskCurrentPath",
          "vectorMaskDelete",
          "vectorMaskToggle",
          "vectorMaskInvert",
          "vectorMaskRasterize",
        ),
        sub(
          "Smart object",
          "convertLayerToSmart",
          "smartEditContents",
          "smartSaveContents",
          "smartCloseContents",
          "smartTransform",
          "smartReplaceContents",
          "smartRelink",
          "smartUpdateLinked",
          "smartEmbed",
          "smartExportContents",
        ),
        sub(
          "Type",
          "setType",
          "warpText",
          "paintTextIntoLayer",
          "rasterizeType",
        ),
      ],
      [
        sub(
          "Align",
          "alignLeft",
          "alignHCenter",
          "alignRight",
          "alignTop",
          "alignVCenter",
          "alignBottom",
        ),
        sub("Distribute", "distributeHorizontal", "distributeVertical"),
        ...image("linkLayers", "unlinkLayer", "newLayerComp"),
      ],
      [
        ...image("bakeAdjustToLayer", "rasterizeLayer"),
        sub("Merge", "mergeDown", "mergeGroup", "mergeVisible", "stampVisible"),
        ...image("flattenImage"),
      ],
    ),
    menu(
      "Select",
      image("selectAll", "deselect", "invertSelection"),
      image("selectSubject", "selectSky", "colorRange", "focusArea"),
      image(
        "featherSelection",
        "grow",
        "similar",
        "selectAndMask",
        "quickMask",
        "channelToSelection",
      ),
      image("saveSelection", "loadSelection"),
      [
        sub(
          "Path",
          "makeWorkPath",
          "saveWorkPath",
          "selectionToPath",
          "pathToSelection",
          "fillPath",
          "strokePath",
        ),
      ],
    ),
    menu(
      "Filter",
      image("convertForSmartFilters"),
      [
        ...image("filterGallery"),
        ...image("filterLiquify"),
        sub("Neural filters", "superZoom", "jpegArtifacts"),
      ],
      [
        filters(
          "Blur",
          [
            "GaussianBlur",
            "BoxBlur",
            "SurfaceBlur",
            "MotionBlur",
            "RadialBlur",
            "LensBlur",
          ],
          "average",
          "shapeBlur",
        ),
        filters("Blur gallery", [
          "FieldBlur",
          "IrisBlur",
          "TiltShift",
          "PathBlur",
          "SpinBlur",
        ]),
        filters("Distort", [
          "Displace",
          "PolarCoordinates",
          "Ripple",
          "Shear",
          "Zigzag",
          "DiffuseGlow",
          "Glass",
          "OceanRipple",
        ]),
        filters("Noise", [
          "AddNoise",
          "Despeckle",
          "DustScratches",
          "Median",
          "ReduceNoise",
        ]),
        filters(
          "Pixelate",
          [
            "Mosaic",
            "Crystallize",
            "Pointillize",
            "Mezzotint",
            "ColorHalftone",
          ],
          "facet",
        ),
        filters("Render", [
          "Clouds",
          "DifferenceClouds",
          "Fibers",
          "LensFlare",
          "LightingEffects",
        ]),
        filters("Sharpen", ["SmartSharpen"]),
        filters(
          "Stylize",
          [
            "Emboss",
            "FindEdges",
            "GlowingEdges",
            "Wind",
            "Extrude",
            "Tiles",
            "TraceContour",
          ],
          "solarize",
        ),
        filters("Other", ["HighPass", "Maximum", "Minimum", "Offset"]),
      ],
      [
        filters("Artistic", [
          "ColoredPencil",
          "Cutout",
          "DryBrush",
          "FilmGrain",
          "Fresco",
          "NeonGlow",
          "PaintDaubs",
          "PaletteKnife",
          "PlasticWrap",
          "PosterEdges",
          "RoughPastels",
          "SmudgeStick",
          "Sponge",
          "Underpainting",
          "Watercolor",
        ]),
        filters("Brush strokes", [
          "AccentedEdges",
          "AngledStrokes",
          "Crosshatch",
          "DarkStrokes",
          "InkOutlines",
          "Spatter",
          "SprayedStrokes",
          "SumiE",
        ]),
        filters("Sketch", [
          "BasRelief",
          "ChalkCharcoal",
          "Charcoal",
          "Chrome",
          "ConteCrayon",
          "GraphicPen",
          "Halftone",
          "NotePaper",
          "Photocopy",
          "Plaster",
          "Reticulation",
          "Stamp",
          "TornEdges",
          "WaterPaper",
        ]),
        filters("Texture", [
          "Craquelure",
          "Grain",
          "MosaicTiles",
          "Patchwork",
          "StainedGlass",
          "Texturizer",
        ]),
      ],
    ),
    menu(
      "View",
      [
        "paged.view.zoomIn",
        "paged.view.zoomOut",
        "paged.view.zoom100",
        { command: "paged.view.fitPage", label: "Fit picture in window" },
        "paged.view.calibratedSize",
      ],
      [
        sub(
          "Proof",
          "proofColors",
          "gamutWarning",
          "proofSetupCmyk",
          "proofSetupGray",
        ),
      ],
      [
        sub(
          "Guides",
          "newGuide",
          "toggleGuides",
          "toggleLockGuides",
          "toggleSnapGuides",
          "clearGuides",
        ),
        "paged.view.pixelGrid",
        sub(
          "Ruler units",
          "rulerUnitPx",
          "rulerUnitIn",
          "rulerUnitCm",
          "rulerUnitMm",
        ),
        sub(
          "Slices, notes and counts",
          "slicesFromGuides",
          "clearSlices",
          "clearNotes",
          "newCountGroup",
          "clearCount",
          "clearRuler",
        ),
      ],
      ["paged.view.focusWorkspace"],
    ),
    windowMenu(
      [
        panel("paged.layers"),
        {
          command: panel(`${PANELS}.adjustments`),
          label: "Image adjustments",
        },
        panel(`${PANELS}.properties`),
      ],
      [
        ...image("openBrushSettings", "openBrushPresets", "openCloneSource"),
        panel("paged.color"),
      ],
      [panel("paged.history"), panel("paged.info")],
    ),
    HELP_MENU,
  ],
};

/** What the picture editor offers for a picture on a page, and the editor's
 *  commands for pages and their objects: off here, by name, by key and in
 *  search. */
export const IMAGE_FEATURES: Readonly<Record<string, boolean>> = {
  [`command:${IMAGE}.newImage`]: false,
  [`command:${IMAGE}.openImage`]: false,
  [`command:${IMAGE}.adjustSelected`]: false,
  [`command:${IMAGE}.backToFrame`]: false,
  [`command:${IMAGE}.commitImage`]: false,
  [`command:${IMAGE}.applyToFile`]: false,
  [`command:${IMAGE}.saveToFile`]: false,
  [`command:${IMAGE}.placeLayersAsFrames`]: false,
  [`command:${IMAGE}.smartPlacePageItems`]: false,
  ...NO_PAGE_OBJECTS,
  "command:paged.file.print": false,
  "command:paged.file.exportPdf": false,
  // There is no container beside its text: the wells are the picture's.
  "command:paged.fillStroke.toggleAffects": false,
  "overlay:media.paged.image.*": true,
};

/** What search offers first. */
export const IMAGE_SUGGESTIONS: readonly string[] = [
  "paged.file.new",
  "paged.file.openIdml",
  `${IMAGE}.newAdjustmentCurves`,
  `${IMAGE}.imageSize`,
  `${IMAGE}.exportAs`,
];
