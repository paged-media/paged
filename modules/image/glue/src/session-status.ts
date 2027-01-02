/*
 * This file is part of paged (https://paged.media).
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

// The image session's status-line sentences (and the notes they carry):
// every outcome and refusal a session action reports, in the editor's
// language when the action runs (read through `t` in session.ts).

import { defineMessages } from "@paged-media/strings";

export const S = defineMessages("image.status", {
  lookupUnreadable:
    "“{name}” could not be read as a color lookup table (.cube).",
  brushLibraryUnreadable:
    "“{name}” could not be read as a brush library (.abr).",
  noLayerStyleToCopy: "The active layer has no layer style",
  layerStyleCopied: "Layer style copied",
  noLayerStyleToPaste: "No layer style copied yet: use Copy layer style",
  noLayerStyleToClear: "The active layer has no layer style to clear",
  noSuchStylePreset: 'No style called "{name}"',
  nothingIngestedIngestAPlacedImage:
    "Nothing ingested — ingest a placed image first.",
  frameDeselectedInFramePreviewCleared:
    "Frame deselected — in-frame preview cleared.",
  selectExactlyOnePlacedImageFrame: "Select exactly one placed image frame.",
  selectionCarriesNoElementId: "Selection carries no element id.",
  readingPlacedBytes: "Reading placed bytes…",
  noPlacedImageOnThisFrame:
    "No placed image on this frame (or the link is unresolved).",
  patchNeedsASelectionSelectThe:
    "Patch needs a selection — select the area to replace, then drag it onto the source.",
  webgpuUnavailableTheAdjustedSaveBack:
    "WebGPU unavailable — the adjusted save-back needs a device.",
  compositingTheFullResolutionResult: "Compositing the full-resolution result…",
  psdSaveBackUnavailableTheStructural:
    "PSD save-back unavailable — the structural parse failed on this file (the adjusted PNG lane is still available via Export).",
  thisEditorVersionCannotSaveFiles:
    "This editor version cannot save files from a panel — use the Export Center.",
  webgpuUnavailableTheAdjustedExportNeeds:
    "WebGPU unavailable — the adjusted export needs a device.",
  commitNeedsAnImageIngestedFrom:
    "Commit needs an image ingested from a frame in the document.",
  committedInRgb:
    "The file has no CMYK profile, so the frame holds the picture in RGB.",
  nothingToCommit: "Nothing has changed since the last commit.",
  committingTheImageToTheDocument: "Committing the image to the document…",
  noPatternDefinedUseDefinePattern:
    "No pattern defined — use Define pattern first.",
  shapeBlurUsesTheDefinedPattern:
    "Shape blur uses the defined pattern as its shape — define one first.",
  webgpuUnavailableTheGeneratorsAreGpu:
    "WebGPU unavailable — the generators are GPU-only kernels.",
  selectTheAreaToFillFirst:
    "Select the area to fill first — content-aware fill synthesizes the SELECTION from the rest of the image.",
  autoEnhanceSetLevelsWhiteBalance:
    "Auto-enhance set levels + white balance — click Apply to composite (document unchanged).",
  selectedAllAdjustmentsApplyToThe:
    "Selected all — adjustments apply to the whole image.",
  deselectedAdjustmentsApplyToTheWhole:
    "Deselected — adjustments apply to the whole image.",
  selectionInverted: "Selection inverted.",
  nothingToResizeIngestAnImage: "Nothing to resize — ingest an image first.",
  nothingSelectedSelectARegionFirst:
    "Nothing selected — select a region first.",
  theFrameSGeometryCouldNot:
    "The frame's geometry could not be read, so the path would land in the wrong place. Nothing was inserted.",
  selectExactlyOneVectorElementOther:
    "Select exactly ONE vector element (other than the image frame) to load its path as the selection.",
  thatElementExposesNoPathWith:
    "That element exposes no path with at least three anchors (a plain rectangle often carries none).",
  theImageFrameSGeometryCould: "The image frame's geometry could not be read.",
  thisHostServesNoFontsAssets: "This host serves no fonts (assets.fonts@1).",
  theImageEngineCouldNotStart: "The image engine could not start.",
  thisHostWiresNoFilePicker:
    "This host wires no file picker (shell.pickFile@1).",
  noSuchBrushPreset: "No such brush preset.",
  nothingToPaintOnIngestA: "Nothing to paint on — ingest a placed image first.",
  webgpuUnavailablePaintingIsGpuOnly:
    "WebGPU unavailable — painting is GPU-only.",
  altClickToSetTheClone:
    "Alt-click to set the clone source first — a clone with no source has nothing to copy.",
  paintingIntoTheEngineImageSelect:
    "Painting into the engine image — select the target frame to see the stroke in-frame.",
  adjustmentLayerAddedItTransformsEverything:
    "Adjustment layer added — it transforms everything beneath it, and deleting it restores the original exactly.",
  strokeCancelledTheEnginePixelsAre:
    "Stroke canceled — the engine pixels are exactly as they were.",
  nothingToCropIngestAPlaced: "Nothing to crop — ingest a placed image first.",
  nothingIngestedSelectAnImageFrame:
    "Nothing ingested — select an image frame and ingest first.",
  selectTheTargetFrameToComposite:
    "Select the target frame to composite the import into.",
  noSceneChannelRenderingScenelayer1:
    "No scene channel (rendering.sceneLayer@1 is false).",
  webgpuUnavailableOnlyTheIdentityComposite:
    "WebGPU unavailable — only the identity composite works.",
  adjusting: "Adjusting…",
  selectTheFrameToClaimTiles: "Select the frame to claim tiles for.",
  hostServesNoTileResourceRendering:
    "Host serves no tile resource (rendering.resourceProvider@1 is false).",
  resetInFramePreviewCleared: "Reset — in-frame preview cleared.",
  adjustmentEditFailed: "Adjustment edit failed: {error}",
  compositeFailed: "Composite failed: {error}",
  groupEditFailed: "Group edit failed: {error}",
  decodeFailed: "Decode failed: {error}",
  modifyFailed: "Modify failed: {error}",
  psdEditFailed: "PSD edit failed: {error}",
  psdRenameFailed: "PSD rename failed: {error}",
  psdRemoveFailed: "PSD remove failed: {error}",
  psdSaveFailed: "PSD save failed: {error}",
  saveBackFailed: "Save-back failed: {error}",
  exportFailed: "Export failed: {error}",
  commitFailed: "Commit failed: {error}",
  definePatternFailed: "Define pattern failed: {error}",
  fillFailed: "Fill failed: {error}",
  autoEnhanceFailed: "Auto-enhance failed: {error}",
  selectAllFailed: "Select all failed: {error}",
  invertSelectionFailed: "Invert selection failed: {error}",
  featherFailed: "Feather failed: {error}",
  resizeFailed: "Resize failed: {error}",
  channelSelectionFailed: "Channel selection failed: {error}",
  pathReadFailed: "Path read failed: {error}",
  pathSelectionFailed: "Path selection failed: {error}",
  typeFailed: "Type failed: {error}",
  paintFailed: "Paint failed: {error}",
  paintCommitFailed: "Paint commit failed: {error}",
  selectLayerFailed: "Select layer failed: {error}",
  layerMaskFailed: "Layer mask failed: {error}",
  layerMaskToggleFailed: "Layer mask toggle failed: {error}",
  clipFailed: "Clip failed: {error}",
  groupFailed: "Group failed: {error}",
  ungroupFailed: "Ungroup failed: {error}",
  convertToSmartObjectFailed: "Convert to smart object failed: {error}",
  smartReRenderFailed: "Smart re-render failed: {error}",
  addLayerMaskFailed: "Add layer mask failed: {error}",
  editTargetFailed: "Edit target failed: {error}",
  layerMaskClearFailed: "Layer mask clear failed: {error}",
  layerLockFailed: "Layer lock failed: {error}",
  renameFailed: "Rename failed: {error}",
  adjustmentLayerFailed: "Adjustment layer failed: {error}",
  bakeFailed: "Bake failed: {error}",
  cropFailed: "Crop failed: {error}",
  adjustFailed: "Adjust failed: {error}",
  initial: "Select a placed image on the page, then choose Use selected frame.",
  changedOutside:
    "This frame's image was changed outside paged.image since its layers were stored, so it opens as one layer.",
  storedUnreadable:
    "Stored layers could not be read ({reason}" + "); opened as one layer.",
  storedUnrestorable:
    "Stored layers could not be restored ({error}" + "); opened as one layer.",
  reopenedPending:
    "Reopened {count, plural, one {# stored layer} other {# stored layers}} (revision {rev}; its composite is new and will be committed).",
  reopened:
    "Reopened {count, plural, one {# stored layer} other {# stored layers}} (revision {rev}" +
    ").",
  noGpuDetail:
    "WebGPU unavailable — adjustments disabled (kernels are GPU-only; identity composite still works)",
  whatFailed: "{what} failed: {error}",
  undoFailed: "Undo failed: {error}",
  redoFailed: "Redo failed: {error}",
  nothingToUndo: "Nothing to undo.",
  nothingToRedo: "Nothing to redo.",
  droppedPermanent:
    "{count, plural, one {# older edit is past the undo budget and permanent.} other {# older edits are past the undo budget and permanent.}}",
  undid: "Undid “{label}”.",
  redid: "Redid “{label}”.",
  psdLayersOpened:
    "Opened the PSD's own {count, plural, one {# layer} other {# layers}}.",
  psdLayersDeclined: "Layered PSD import declined — {why}",
  decodedOffThread: "{name} — {width}×{height} decoded (off-thread).",
  decoded: "{name} — {width}×{height} decoded.",
  engineUnavailable: "Engine unavailable: {detail}",
  unknown: "unknown",
  importedUnbound:
    "{name} — {width}×{height} decoded. Select an image frame and Apply to composite.",
  importedPlaced:
    "{name} — {width}×{height} decoded and placed in the selected frame, {count, plural, one {# layer} other {# layers}} stored with it (revision {rev}" +
    "). Double-click the frame to edit the layers; undo in the document removes it.",
  importedNotPlaced:
    "{name} — {width}×{height} decoded into the selected frame, but not placed in it: {reason}",
  importedPreview:
    "{name} — {width}×{height} decoded into the selected frame. Apply to composite, or paint on it.",
  canvasSized: "Canvas size → {width}×{height}. One undo step.",
  canvasChanged: "Canvas → {width}×{height}. One undo step.",
  modeBitsSet: "Mode → {bits} bits per channel. One undo step.",
  modeBitsAlready: "The image already has {bits} bits per channel.",
  modeColorSet: "Mode → {mode}. One undo step.",
  modeColorAlready: "The image is already in {mode}.",
  modeCmykNoProfile:
    "CMYK Color without a CMYK profile: the plain ink formula changes no color. Choose a CMYK profile in Export as… to convert through a press.",
  proofOn: "Proof view on (the document is unchanged).",
  proofOff: "Proof view off.",
  proofFailed: "Proof view failed: {error}",
  modeNameGray: "Grayscale",
  modeNameRgb: "RGB color",
  modeNameCmyk: "CMYK color",
  modeNameLab: "Lab color",
  modeNameIndexed: "Indexed color",
  modeNameMultichannel: "Multichannel",
  modeNameDuotone: "Duotone",
  modeIndexedSet:
    "Mode → Indexed color, {count} colors. The image was flattened. One undo step.",
  psdSaveBack: "PSD save-back — {shape}.",
  jpegSaveBack:
    "JPEG save-back — re-encoded at the fixed v0 quality (the source was a JPEG).",
  pngSaveBack: "PNG save-back — lossless re-encode of the adjusted pixels.",
  tiffSaveBack:
    "TIFF save-back — LZW re-encode of the adjusted pixels, metadata kept.",
  webpSaveBack:
    "WebP save-back — lossless re-encode of the adjusted pixels, metadata kept.",
  exported: "Exported {file}, {bytes} bytes.",
  exportStaged: "{file}, {bytes} bytes — ready for the exporters.",
  exportNoteWebpLossless: "WebP is written lossless (no lossy encoder).",
  exportNoteCmykProfile: "Converted to CMYK through the profile.",
  exportNoteCmykNaive:
    "Converted to CMYK without a profile (naive formula); no profile embedded.",
  exportNoteWidened: "8-bit pixels written as 16 bits (no added precision).",
  exportNoteNarrowed: "This format holds 8 bits; the pixels were narrowed.",
  exportNoteAlphaDropped: "JPEG has no transparency; it was dropped.",
  exportNoteGrayUntagged: "Grayscale is written without a profile.",
  exportNoteGifPalette:
    "GIF holds 256 colors and one bit of transparency: the colors were reduced.",
  exportNoteJxlLossless: "JPEG XL is written lossless.",
  exportNoteNoMetadata:
    "This format carries no metadata or color profile; none was written.",
  layeredTiffExported:
    "{file} — a TIFF with the image's layers (Photoshop reopens them).",
  exportProfileSet: "CMYK profile: {name}.",
  noProfileChosen: "No profile chosen.",
  saveBackReady: "{note} {file}, {bytes} bytes — ready.",
  saveFromPanel:
    "Save it from the panel, or deliver it from the Export Center.",
  noPanelSave:
    "This editor version cannot save files from a panel — deliver it from the Export Center.",
  savedHandedOver:
    "{file} handed to the host's save path (a browser download cannot report a cancel, so this is delivery, not proof of a file on disk).",
  saveDeclined: "The host declined to save {file}.",
  psdExport: "PSD export — {note}.",
  psdExportPending:
    "The PSD was not exported: the panel's adjustments are in no layer yet. Add them as an adjustment layer, or use Apply to file for one flattened layer.",
  psdExportRefused:
    "The PSD was not exported: its layers cannot be written ({reason}).",
  gpuOnlyKernel: "WebGPU unavailable — {label} is a GPU-only kernel.",
  applied: "{label} applied.",
  sampledAverage: "Sampled {colour} at {x}, {y} ({size}×{size} average).",
  sampled: "Sampled {colour} at {x}, {y}.",
  sampledNothing:
    "The current layer has no pixels there (an adjustment layer, or transparent) — nothing sampled.",
  samplersFull:
    "{max} color samplers are placed already — Alt-click one to remove it.",
  bakedTooLarge:
    "The baked image is {size} MB; the host takes at most 8 MB per image until it accepts binary transfers. Nothing was committed.",
  committed:
    "Committed revision {rev}: {count, plural, one {# layer} other {# layers}} stored in the document ({pieces} of layer data), the composite placed in the frame. Undo in the document reverts it.",
  pieces: "{count, plural, one {# new piece} other {# new pieces}}",
  patternFromSelection:
    "Pattern defined — {w}×{h} px from the selection's bounds.",
  patternFromImage: "Pattern defined — {w}×{h} px from the whole image.",
  filledSelection:
    "Filled the selection with {what}{how} Document unchanged; Apply to recomposite.",
  filledImage:
    "Filled the whole image with {what}{how} Document unchanged; Apply to recomposite.",
  aGradient: "a {kind} gradient",
  noise: "noise",
  onLayerUndoable: " on layer “{layer}” — undoable.",
  destructive: " (destructive, no layer stack bound).",
  feathered: "Selection feathered (σ {sigma}px).",
  resampled:
    "Resampled to {width}×{height} ({filter}" +
    ") — document unchanged; Apply to recomposite.",
  fromChannel:
    "Selection loaded from the {channel} channel — its values ARE the coverage, so mid-tones select partially.",
  nothingTraced:
    "Nothing traced at coverage ≥ {threshold} — the selection is empty at that cut.",
  hostRefusedInsert: "the host refused the insert",
  pathInsertRefusedBecause: "The host refused the path insert: {error}",
  pathInsertRefused: "The host refused the path insert.",
  traced:
    "Traced {count, plural, one {# path} other {# paths}} from the selection",
  tracedHoles:
    "({count, plural, one {# of them hole} other {# of them holes}}, inserted separately — this engine emits one polygon per contour)",
  fromPath:
    "Selection loaded from a {anchors}-anchor path ({points} points after flattening).",
  noFontBytes:
    "The document carries no bytes for “{face}” — type renders the faces the document already embeds, never a web fetch.",
  typeMissingGlyphs:
    "Type set in {family} — {count, plural, one {# character has no glyph in this font and was not drawn.} other {# characters have no glyph in this font and were not drawn.}}",
  typeStyleDrift:
    "Type set in {family} — the document embeds no “{style}” face, so “{used}” was used.",
  typeSet: "Type set in {face}.",
  cloneSourceSet: "Clone source set at {x}, {y} — paint to copy from there.",
  brushLibrary:
    "{name}: {count, plural, one {# brush preset} other {# brush presets}}",
  sampledTips:
    ", {count, plural, one {# sampled tip} other {# sampled tips}} (bitmap tips are not painted — the engine's tip is parametric)",
  readerWarnings:
    ", {count, plural, one {# reader warning} other {# reader warnings}}",
  diameterIn: "diameter in {unit}",
  unknownUnit: "an unknown unit",
  noHardness: "hardness (the file carries none for this tip kind)",
  spacingDisabled: "spacing (disabled in the preset)",
  roundnessCircular: "roundness — the tip is circular",
  angleCircular: "angle — the tip is circular",
  brushPresetPartial: "Brush: {name} — not applied: {list}",
  brushPreset: "Brush: {name}",
  intoLayer: "layer “{layer}”",
  intoEngineImage: "the engine image",
  painted: "Painted {count, plural, one {# dab} other {# dabs}} into {where}",
  paintedUndoable:
    " — undoable (the stroke's tiles are journaled). The document and the source file are unchanged.",
  paintedDestructive:
    " (destructive, no layer stack bound — re-ingest to restore).",
  historyWindow:
    "History window: {steps}, {dropped} past the undo budget and now permanent.",
  steps: "{count, plural, one {# step} other {# steps}}",
  olderEdits: "{count, plural, one {# older edit} other {# older edits}}",
  layerAdded:
    "Added layer “{name}” — paint, fills and bakes land there until you pick another.",
  layerN: "layer {index}",
  layerRemoved: "Removed “{name}” — Undo brings it back.",
  editingAdjustment:
    "Editing adjustment layer “{name}” — the sliders change it directly.",
  maskRevealAll:
    "Added a reveal-all mask. Paint tools now edit the mask: the brush paints the foreground's gray, the eraser reveals.",
  maskHideAll:
    "Added a hide-all mask — the layer is hidden until you paint it back in. Paint tools now edit the mask: the brush paints the foreground's gray, the eraser reveals.",
  theActiveLayer: "the active layer",
  baked:
    "Baked the adjustments into layer “{name}” (undoable) and reset the panel to identity — the chain now lives in those pixels.",
  croppedStraightened:
    "Cropped to {width}×{height} (straightened {angle}° — bilinear resample) (document unchanged — engine source only; Apply to recomposite).",
  croppedType:
    "Cropped in perspective. Text cannot follow that, so these layers are now pixels: {layers}. Undo brings the text back.",
  cropped:
    "Cropped to {width}×{height} (document unchanged — engine source only; Apply to recomposite).",
  compositedMasked:
    "Composited {width}×{height} into the frame (adjustments masked to the selection) (document unchanged — preview layer only).",
  composited:
    "Composited {width}×{height} into the frame (document unchanged — preview layer only).",
  tilesClaimed:
    "Claimed tile resource for the frame (level-0 lane; {width}×{height}" +
    "). The renderer pulls tiles at its current scale.",
  selectionExpanded: "Selection expanded by {radius} px.",
  selectionContracted: "Selection contracted by {radius} px.",
  selectionBordered: "Selection bordered by {radius} px.",
  selectionSmoothed: "Selection smoothed by {radius} px.",
  filterNeedsAnImage: "Open an image to use {label}.",
  filterCancelled: "{label} canceled — the image is as it was.",
  trimmed: "Trimmed to {width}×{height}.",
  trimNothing: "Trim would leave nothing — nothing was trimmed.",
  trimNoop: "Nothing to trim on any side.",
  rotatedCanvas: "Rotated the canvas {degrees}° — now {width}×{height}.",
  rotateNoop: "A whole turn leaves the canvas as it is.",
  resolutionSet: "Resolution set to {ppi} ppi.",
  resolutionStep: "Resolution",
  autoCurves: "Curves set to each channel's own contrast (0.1 % clipped).",
  autoCurvesFlat: "Auto found no contrast to stretch.",
  curvesPickArmed: "Click the image to set the {kind} point.",
  curvesPicked: "Curves {kind} point set from {colour} at {x}, {y}.",
  curvesTargetArmed:
    "Drag up or down on the image to move the curve for the tone under the pointer.",
  curvesTargeted: "Curve point {input} moved to {output}.",
  noFilterImageChosen: "No image was chosen; the filter keeps its source.",
});
