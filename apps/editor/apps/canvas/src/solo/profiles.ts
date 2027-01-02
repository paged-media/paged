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

// SOLO MODE — one plugin owns the whole application.
//
// `?solo=paged.draw` boots the editor as a web illustration program:
// draw's tools, draw's panels, draw's menus, an ARTBOARD instead of a
// page run, and none of the DTP furniture.
//
// WHAT THIS IS NOT. It is not a new document model. The 2026-08-25
// scoping (an internal scoping note; the decision is docs/adr/213-solo-mode.md)
// reversed the assumption that it would be: `newBlankDocument(2000,
// 2000)` already yields one page at that size, an insert lands on it,
// `elementGeometry` echoes the right bounds, and it renders. A one-page
// document IS an artboard. The constraint everyone read as "the model"
// lived in the DEFAULTS and the FURNITURE, and from the UI those are
// indistinguishable.
//
// So a profile is configuration: which surfaces the app hands the shell,
// which bundle it loads, and how big a new document is.
//
// ── ALLOW-LIST, NEVER DENY-LIST ──────────────────────────────────────
// There are ~55 host panels and solo-draw wants ~15. A deny-list means
// every new host panel silently leaks into every solo profile — the
// fail-open class this codebase keeps finding, where a thing reports
// success while measuring nothing. A profile names what it SHOWS, so a
// new DTP panel is absent from solo until someone deliberately adds it.
//
// The cost of that choice is the opposite failure: a panel RENAMED
// host-side silently drops out of the profile. `profiles.spec.ts`
// resolves every id against the real arrays so that fails in CI rather
// than in the UI.

import { CONTEXT_SHARED_TOOL_IDS } from "@paged-media/shell";
import type { ApplicationSpec, ModeCockpitSlots } from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

/** Each solo app's one-line blurb (the workspace chooser's). */
const M = defineMessages("app.soloProfiles", {
  drawBlurb: "Paths, shapes, appearance",
  imageBlurb: "Adjustments, selections, layers",
  sheetBlurb: "Workbooks, ranges, charts",
  docBlurb: "Text, styles, outline",
  webBlurb: "HTML source, flow, bake",
  dataBlurb: "Sources, bindings, generated pages",
  slideBlurb: "Slides, notes, comments",
});

/** Editor ADR 311 (plan WP10.7) — the host panels and tools that work on
 *  any page item, so every solo application keeps them whatever else it
 *  drops: the Fill and stroke picker (its Gradients tab, amended
 *  2026-12-18), Picture adjustments and History; the context-shared tools
 *  (Free Transform, Pen, Direct Selection, the shape tools). */
const SHARED_HOST_PANELS: readonly string[] = [
  "paged.color",
  "paged.picture-adjustments",
  "paged.history",
];
/** Engine ADR 1057 — the document theme works in every application but
 *  slide, which has its own Design panel. Since Direct Layout 19.11 it is
 *  a section of File ▸ Publication setup…, not a panel, so these profiles
 *  list the shared panels alone. */
const SHARED_HOST_PANELS_WITH_THEME: readonly string[] = SHARED_HOST_PANELS;
const SHARED_HOST_TOOLS: readonly string[] = CONTEXT_SHARED_TOOL_IDS;

/** A profile's own list, then each shared id it does not name already. */
function withShared(
  shared: readonly string[],
  own: readonly string[],
): readonly string[] {
  return [...own, ...shared.filter((id) => !own.includes(id))];
}

/** A plugin hosted as its own application. */
export interface SoloProfile {
  /** The manifest id of the bundle this profile is about. */
  bundleId: string;
  /** Bundles it needs beside its own, for the files it reads. */
  alsoBundles?: readonly string[];
  /** Product name — the mode title and the header's badge. */
  title: string;
  /** `File ▸ New` mints this instead of Letter. A square artboard for a
   *  drawing tool; a photo editor would want its own. */
  documentSizePt: readonly [number, number];
  /** HOST panels this profile keeps. Plugin panels arrive with the
   *  bundle and are not listed here — the bundle is the allow-list for
   *  its own surfaces. */
  panelIds: readonly string[];
  /** HOST tools this profile keeps, BEYOND the navigation set that is
   *  always present (see `ALWAYS_IN_PALETTE` in the shell: select,
   *  direct-select, hand, zoom). */
  toolIds: readonly string[];
  /** Top-level host menus that survive. A top-level menu exists iff at
   *  least one item carries that first path segment, so dropping the
   *  items removes the menu — no per-menu predicate needed. */
  menuTopLevels: readonly string[];
  /** The panels the docks open with. May name PLUGIN panels:
   *  the shipped `data` mode already does (its tab is paged.data's
   *  `media.paged.data.panel.workspace`). */
  slots: ModeCockpitSlots;
  /** One line about the product, in the workspace chooser. */
  blurb: string;
  /** Command ids the palette surfaces first. */
  paletteSuggestions: readonly string[];
  /** Feature switches (`EditorProfile.features`): what the editor offers
   *  elsewhere and this application does not. */
  features?: Readonly<Record<string, boolean>>;
  /** The program it is (editor ADR 1265): whose files it keeps, and its
   *  menus. Absent: the publishing editor's menus and `.paged` files. */
  application?: ApplicationSpec;
}

/**
 * paged.draw — a web illustration program.
 *
 * The host panels kept are the ones an illustration app genuinely uses:
 * geometry and transform, alignment, boolean ops, layers, colour, and
 * the two diagnostic surfaces. Since 2026-12-24 also what finishing an
 * illustration takes: artboards, character and paragraph settings, and
 * output (preflight, separations, export). Everything about PAGES
 * (navigator, list, spreads, masters) and TEXT-AS-DTP (stories, styles,
 * tabs, text-frame options, text wrap) is absent — not hidden, never
 * registered.
 *
 * `paged.stroke` and `paged.effects` are kept and draw ALSO ships its
 * own Stroke panel. That collision is real and pre-existing (the audit
 * filed it: two indistinguishable "Show: Stroke" rows in the palette).
 * Solo makes it visible rather than causing it; keeping both here is
 * deliberate so the slice does not quietly paper over a known bug.
 */
const DRAW_PROFILE: SoloProfile = {
  bundleId: "media.paged.draw",
  // Illustrator files, and one page of a PDF, are read by the PDF module.
  alsoBundles: ["media.paged.pdf"],
  title: "paged.draw",
  // Square, and large enough that the artboard reads as a canvas rather
  // than a page. Verified end-to-end at this exact size.
  documentSizePt: [2000, 2000],
  panelIds: withShared(SHARED_HOST_PANELS_WITH_THEME, [
    "paged.properties",
    "paged.object-transform",
    "paged.align",
    "paged.pathfinder",
    "paged.layers",
    "paged.swatches",
    "paged.color",
    "paged.stroke",
    "paged.effects",
    "paged.transparency",
    "paged.appearance",
    "paged.attributes",
    "paged.character",
    "paged.paragraph",
    // The boards of the drawing, and what leaves them: per-board files,
    // SVG and PNG at several sizes, a PDF, its inks and its problems.
    "paged.artboards",
    "paged.object-export",
    "paged.export-center",
    "paged.export-inspector",
    "paged.outputs",
    "paged.preflight",
    "paged.separations",
    "paged.info",
    "paged.problems",
    "paged.actions",
    "paged.keyboard-shortcuts",
  ]),
  toolIds: withShared(SHARED_HOST_TOOLS, [
    // Drawing primitives the HOST owns and draw builds on (the Pencil
    // among them: draw retired its own into it, draw ADR 359). draw's own
    // tools arrive with the bundle.
    "paged.tool.pen",
    "paged.tool.pencil",
    "paged.tool.smooth",
    "paged.tool.line",
    "paged.tool.rectangle",
    "paged.tool.ellipse",
    "paged.tool.polygon",
    "paged.tool.scissors",
    "paged.tool.rotate",
    "paged.tool.scale",
    "paged.tool.shear",
    "paged.tool.freeTransform",
    "paged.tool.gradientSwatch",
    "paged.tool.gradientFeather",
    "paged.tool.eyedropper",
    "paged.tool.mesh",
    "paged.tool.artboard",
    // TYPE IS A DRAWING TOOL. Excluding it was a page-layout reflex:
    // Illustrator has a Type tool, and draw's own `typeOnPath` needs an
    // existing story to attach, so without this there is no way to make
    // one. The DTP verb is the text FRAME, not type itself.
    "paged.tool.type",
    // NOT here: page, gap, contentCollector/Placer, note, and the three
    // *Frame placeholder tools — all page-layout verbs.
    //
    // WHY THIS LIST IS MOSTLY HOST TOOLS, which looks wrong at a glance:
    // draw's 19 tools are all MODIFIERS on existing paths (add/delete/
    // convert anchor, curvature, width, shape-builder, live-paint,
    // brushes). NOT ONE creates geometry. Pen, rectangle, ellipse, line
    // and polygon are the HOST's. A profile of "draw's tools plus
    // navigation" would be an illustration program you cannot draw in.
  ]),
  // `Draw` itself is contributed by the bundle, not listed here.
  menuTopLevels: ["File", "Edit", "View", "Object", "Window", "Help"],
  slots: {
    // The HOST's layers panel, not a draw one — draw has no layers
    // panel. Its layer surface became an ADR-023 binding PROVIDER that
    // feeds this panel instead, which is why the illustration app's left
    // column is a host id.
    left: "paged.layers",
    // The host Stroke panel carries draw's stroke rows (dashes,
    // arrowheads) since paged.draw's own "Vector stroke" merged into it,
    // and the host Appearance panel every fill and stroke since draw's own
    // Appearance panel was retired (draw ADR 367, editor ADR 312).
    tabs: [
      "paged.properties",
      "paged.stroke",
      "paged.appearance",
      "paged.swatches",
    ],
  },
  get blurb() {
    return t(M.drawBlurb);
  },
  paletteSuggestions: [
    "paged.pathfinder.unite",
    "media.paged.draw.command.outlineStroke",
  ],
};

/**
 * paged.image — a photo editor.
 *
 * A CANVAS, and the size is the honest difference from draw: a photo
 * editor's document is the image's own pixel box, not a square artboard.
 * 1600×1200 is a starting canvas and it STAYS that size: nothing resizes
 * the document to an image yet. paged.image's `openImage` command only
 * raises its panel, and placing an image fits it into a frame on this
 * canvas.
 *
 * Almost no HOST tools: unlike draw — whose 19 tools are all path
 * modifiers, so the host has to supply the pen and the shapes — paged.
 * image ships its own 13, INCLUDING selection, brush, clone, heal and
 * type. The host contributes the two frame primitives that hold a
 * placed image, and nothing else.
 */
const IMAGE_PROFILE: SoloProfile = {
  bundleId: "media.paged.image",
  title: "paged.image",
  documentSizePt: [1600, 1200],
  panelIds: withShared(SHARED_HOST_PANELS_WITH_THEME, [
    "paged.properties",
    "paged.object-transform",
    "paged.layers",
    "paged.swatches",
    "paged.color",
    "paged.effects",
    "paged.transparency",
    "paged.appearance",
    "paged.align",
    "paged.info",
    "paged.problems",
    "paged.actions",
    "paged.keyboard-shortcuts",
  ]),
  toolIds: withShared(SHARED_HOST_TOOLS, [
    "paged.tool.rectangle",
    "paged.tool.ellipse",
  ]),
  menuTopLevels: ["File", "Edit", "View", "Object", "Window", "Help"],
  slots: {
    left: "media.paged.image.panel.adjustments",
    tabs: ["paged.properties", "paged.layers", "paged.swatches"],
  },
  get blurb() {
    return t(M.imageBlurb);
  },
  paletteSuggestions: [
    "media.paged.image.command.adjustSelected",
    "media.paged.image.command.autoEnhance",
  ],
};

/**
 * paged.sheet — a spreadsheet application.
 *
 * The grid is the plugin's own Rust/WASM engine rendering IN a frame, so
 * the document is a page that holds one — landscape, because a sheet is
 * wider than it is tall. The host keeps the table and cell-style panels
 * because a spreadsheet placed on a page is still a paged table.
 *
 * paged.sheet contributes NO tools at all: everything happens inside the
 * grid's own modal session (K-1). So the tool rail here is the
 * navigation set and the two frame primitives — which is honest, not
 * impoverished: there is nothing to draw with in a spreadsheet.
 */
const SHEET_PROFILE: SoloProfile = {
  bundleId: "media.paged.sheet",
  title: "paged.sheet",
  documentSizePt: [1400, 900],
  panelIds: withShared(SHARED_HOST_PANELS_WITH_THEME, [
    "paged.properties",
    "paged.object-transform",
    "paged.table",
    "paged.cell-styles",
    "paged.table-styles",
    "paged.swatches",
    "paged.color",
    "paged.effects",
    "paged.transparency",
    "paged.appearance",
    "paged.picture-adjustments",
    "paged.info",
    "paged.problems",
    "paged.actions",
    "paged.keyboard-shortcuts",
  ]),
  toolIds: withShared(SHARED_HOST_TOOLS, [
    "paged.tool.rectangle",
    "paged.tool.type",
  ]),
  menuTopLevels: ["File", "Edit", "View", "Object", "Window", "Help"],
  slots: {
    left: "media.paged.sheet.panel.workbook",
    tabs: [
      "media.paged.sheet.panel.grid",
      "media.paged.sheet.panel.datasets",
      "paged.properties",
    ],
  },
  get blurb() {
    return t(M.sheetBlurb);
  },
  // Place puts a picture on a page. A workbook has no page for it, and its
  // key, Ctrl+D, is Fill down.
  features: { "command:paged.insert.placeImage": false },
  paletteSuggestions: [
    "media.paged.sheet.command.openGrid",
    "media.paged.sheet.command.sortRange",
  ],
};

/**
 * paged.doc — a word processor.
 *
 * THE ONE PROFILE WHOSE DOCUMENT IS A PAGE, deliberately. draw wants an
 * artboard and image wants a canvas, but a word processor is page-shaped
 * — Letter, with margins, paginated. Giving it an artboard would be
 * applying a template instead of asking what the application is.
 *
 * It is also the only profile that KEEPS the `Type` menu and the whole
 * text-style surface: character, paragraph, both style panels, tabs,
 * bullets, glyphs, fonts. That is the plugin the campaign plan called
 * "the EASIEST", and the reason holds — a DOCX lowers to real text
 * frames and real stories, so the verbs a word processor needs are the
 * HOST's, and solo doc is mostly a matter of taking DTP things AWAY.
 *
 * SHIPPING CAVEAT: `@paged-media/doc` has never been published (its
 * workflow fails ENEEDAUTH), so the editor consumes it through a `link:`
 * into a sibling checkout. This profile therefore works on a developer
 * machine and NOT from a fresh clone. That is a packaging fact, not a
 * design one, and it is why the solo journey spec does not assert doc.
 */
const DOC_PROFILE: SoloProfile = {
  bundleId: "media.paged.doc",
  title: "paged.doc",
  documentSizePt: [612, 792],
  panelIds: withShared(SHARED_HOST_PANELS_WITH_THEME, [
    "paged.properties",
    "paged.character",
    "paged.paragraph",
    "paged.character-styles",
    "paged.paragraph-styles",
    "paged.stories",
    "paged.tabs",
    "paged.bullets-numbering",
    "paged.glyphs",
    "paged.fonts",
    "paged.text-frame-options",
    "paged.swatches",
    "paged.color",
    "paged.effects",
    "paged.transparency",
    "paged.appearance",
    "paged.picture-adjustments",
    "paged.info",
    "paged.problems",
    "paged.actions",
    "paged.keyboard-shortcuts",
  ]),
  toolIds: withShared(SHARED_HOST_TOOLS, [
    "paged.tool.type",
    "paged.tool.rectangle",
  ]),
  // `Type` STAYS — it is the point of a word processor. `Layout` and
  // `Data` go: pagination is automatic here, not composed by hand.
  menuTopLevels: ["File", "Edit", "View", "Type", "Object", "Window", "Help"],
  slots: {
    left: "media.paged.doc.panel.outline",
    tabs: [
      "paged.character",
      "paged.paragraph",
      "paged.paragraph-styles",
      "paged.properties",
    ],
  },
  get blurb() {
    return t(M.docBlurb);
  },
  paletteSuggestions: ["media.paged.doc.command.placeDoc"],
};

/**
 * paged.web — HTML as a page description.
 *
 * THE ONLY TWO PROFILES THAT KEEP PAGES are this one and paged.data, and
 * the reason is the same: their product IS pagination. paged.web's verbs
 * are render, thread a flow across frames, and bake to native — an
 * HTML-to-print tool whose output is a page run. Taking the pages away
 * would remove the thing it does, which is the opposite of what solo is
 * for.
 *
 * So this profile is not "the DTP app minus furniture". It is the DTP
 * app with a DIFFERENT SOURCE: you author in HTML and the pages are the
 * result. `Layout` stays for that reason.
 */
const WEB_PROFILE: SoloProfile = {
  bundleId: "media.paged.web",
  title: "paged.web",
  documentSizePt: [612, 792],
  panelIds: withShared(SHARED_HOST_PANELS_WITH_THEME, [
    "paged.properties",
    "paged.pages",
    "paged.stories",
    "paged.layers",
    "paged.swatches",
    "paged.color",
    "paged.character",
    "paged.paragraph",
    "paged.effects",
    "paged.transparency",
    "paged.appearance",
    "paged.info",
    "paged.problems",
    "paged.actions",
    "paged.keyboard-shortcuts",
  ]),
  toolIds: withShared(SHARED_HOST_TOOLS, [
    "paged.tool.type",
    "paged.tool.rectangle",
  ]),
  menuTopLevels: ["File", "Edit", "View", "Layout", "Object", "Window", "Help"],
  slots: {
    left: "media.paged.web.panel.source",
    tabs: ["paged.properties", "paged.pages", "paged.stories"],
  },
  get blurb() {
    return t(M.webBlurb);
  },
  paletteSuggestions: [
    "media.paged.web.command.renderWebFrame",
    "media.paged.web.command.bakeWebFrame",
  ],
};

/**
 * paged.data — data-driven publishing.
 *
 * Like paged.web, this one KEEPS pages, and for a sharper reason: its
 * headline verb GENERATES them. A catalog or a mail-merge is a document
 * whose page count is a function of the dataset, so a profile that hid
 * the Pages panel would hide the output.
 *
 * The weakest of the six as a standalone product, and worth saying so:
 * data BINDS to a template, and in solo you have almost nothing to
 * author a template WITH — the drawing tools are draw's. It earns a
 * profile because its three panels and seven commands are a coherent
 * workspace over an EXISTING document, not because "open paged.data" is
 * a way to start from nothing.
 */
const DATA_PROFILE: SoloProfile = {
  bundleId: "media.paged.data",
  title: "paged.data",
  documentSizePt: [612, 792],
  panelIds: withShared(SHARED_HOST_PANELS_WITH_THEME, [
    "paged.properties",
    "paged.pages",
    "paged.stories",
    "paged.layers",
    "paged.swatches",
    "paged.character",
    "paged.paragraph",
    "paged.effects",
    "paged.transparency",
    "paged.appearance",
    "paged.info",
    "paged.problems",
    "paged.actions",
    "paged.keyboard-shortcuts",
  ]),
  toolIds: withShared(SHARED_HOST_TOOLS, [
    "paged.tool.type",
    "paged.tool.rectangle",
  ]),
  // `Data` stays — it is this application's own menu, and the host
  // already curates three panel-raising rows into it.
  menuTopLevels: [
    "File",
    "Edit",
    "View",
    "Layout",
    "Object",
    "Data",
    "Window",
    "Help",
  ],
  // Editor ADR 1245: the data workspace holds the sources, the bindings
  // and the dataset as steps.
  slots: {
    left: "paged.pages",
    tabs: ["media.paged.data.panel.workspace", "paged.properties"],
  },
  get blurb() {
    return t(M.dataBlurb);
  },
  paletteSuggestions: [
    "media.paged.data.command.resolveBindings",
    "media.paged.data.command.lowerBinding",
  ],
};

/**
 * paged.slide — a presentation program (editor ADR 307).
 *
 * PowerPoint's Normal view: the slide in the middle at the deck's size,
 * the Slides rail on the left (thumbnails, sections, drag to reorder,
 * Delete on a thumbnail), and the slide's own panels in the right dock:
 * Slide, Transition, Placeholder, Deck, Comments and Notes. A new document
 * is a 16:9 slide at PowerPoint's default size (13.333 × 7.5 in, 960 ×
 * 540 pt); an opened deck brings its own size.
 *
 * NOTES ARE A DOCK TAB, not a pane under the slide: the editor has no
 * bottom dock (`ModeCockpitSlots` is left / right / canvas), and the
 * panel's `defaultDock: "bottom"` is a wish the host does not honour yet.
 * ADR 307 records the gap.
 *
 * MENUS. PowerPoint's bar is File, Home, Insert, Design, Transitions,
 * Animations, Slide Show, Review, View; a menu-bar app has File, Edit,
 * View, Insert, Format, Arrange, Slide, Window, Help. The host has no
 * Insert or Format menu: its inserts live under Object (Insert text
 * frame, rectangle, …) and its text formatting under Type, so those two
 * stand in for Insert and Format. The `Slide` menu is the bundle's own and
 * arrives with it.
 *
 * Text is the most common thing on a slide, so the text panels stay (as
 * in doc); the page-layout surfaces (pages, masters, spreads, preflight,
 * separations, stories) do not: a deck's pages ARE the slides, which the
 * Slides rail shows.
 */
const SLIDE_PROFILE: SoloProfile = {
  bundleId: "media.paged.slide",
  title: "paged.slide",
  documentSizePt: [960, 540],
  panelIds: withShared(SHARED_HOST_PANELS, [
    "paged.properties",
    "paged.object-transform",
    "paged.align",
    "paged.character",
    "paged.paragraph",
    "paged.bullets-numbering",
    "paged.fonts",
    "paged.swatches",
    "paged.color",
    "paged.stroke",
    "paged.effects",
    "paged.transparency",
    "paged.appearance",
    "paged.picture-adjustments",
    "paged.layers",
    "paged.info",
    "paged.problems",
    "paged.actions",
    "paged.keyboard-shortcuts",
  ]),
  // PowerPoint's Insert ▸ Text Box and Shapes: the host's type tool and its
  // shape primitives. The slide bundle contributes no tools of its own.
  toolIds: withShared(SHARED_HOST_TOOLS, [
    "paged.tool.type",
    "paged.tool.rectangle",
    "paged.tool.ellipse",
    "paged.tool.line",
    "paged.tool.polygon",
  ]),
  menuTopLevels: ["File", "Edit", "View", "Type", "Object", "Window", "Help"],
  slots: {
    left: "media.paged.slide.panel.slides",
    tabs: [
      "media.paged.slide.panel.slide",
      "media.paged.slide.panel.transition",
      "media.paged.slide.panel.placeholder",
      "media.paged.slide.panel.deck",
      "paged.comments",
      "media.paged.slide.panel.notes",
    ],
  },
  get blurb() {
    return t(M.slideBlurb);
  },
  paletteSuggestions: [
    "media.paged.slide.command.newSlide",
    "media.paged.slide.command.addComment",
    "media.paged.slide.command.exportPptx",
  ],
};

/** Every profile, keyed by the `?solo=` value a user types. The key is
 *  the SHORT name (`paged.draw`), not the manifest id — a URL is typed
 *  by a person. */
export const SOLO_PROFILES: Readonly<Record<string, SoloProfile>> = {
  "paged.draw": DRAW_PROFILE,
  "paged.image": IMAGE_PROFILE,
  "paged.sheet": SHEET_PROFILE,
  "paged.doc": DOC_PROFILE,
  "paged.web": WEB_PROFILE,
  "paged.data": DATA_PROFILE,
  "paged.slide": SLIDE_PROFILE,
};

// NO PROFILE FOR paged.pdf OR paged.publish, and the reason is measured
// rather than aesthetic: between them they contribute ONE importer, one
// exporter, and nothing else — zero commands, zero panels, zero tools,
// zero edit contexts. There is no surface to be solo WITH. paged.pdf's
// product is "open a PDF and edit it in paged", which is the ordinary
// editor with a PDF opened; paged.publish is an IDML format lane. A
// profile for either would be an application whose entire chrome came
// from the host, which is a worse answer than not offering one.

// `?solo=<name>` is resolved by `profiles/from-url.ts`, which turns a
// name above into the preset `solo:<name>` (`profiles/presets.ts`).
