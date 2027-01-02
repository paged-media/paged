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

// activate(host) for paged.slide: File ▸ Open of a PowerPoint deck. The
// engine builds the whole presentation as one native document (ADR 700,
// ADR 708), packaged as `.paged`: a
// master spread per used layout, a page per slide, every shape, story and
// picture with PowerPoint's inheritance already resolved. The host opens it
// as the document. Each slide's notes, hidden flag and transition ride its
// page as plugin metadata; the source deck, the import report and the chart
// workbooks are container parts of the document the engine builds (ADR 703,
// ADR 728).
//
// The Slides and Notes panels work on any document's pages: a sorter with
// engine-rendered thumbnails (reorder, duplicate, delete, hide) and the
// active slide's speaker notes.
//
// The object model (ADR 323) addresses the deck, its slides, layouts and
// placeholders through host.objects; the slide, transition, notes,
// placeholder and deck fields are host-rendered property rows over it.
//
// The fonts the deck embeds are in the document, within their licences (ADR
// 707, engine ADR 1535); a document saved before that gets them from the
// source deck it keeps.
//
// The deck's comments are the document's comment threads (ADR 711, engine
// ADR 1055), shown in the Comments panel and written back by export. A deck holds the `slideDeck` document
// context (editor ADR 307), so PowerPoint's Normal-view keys (Cmd/Ctrl+M,
// Cmd/Ctrl+D, PageUp/PageDown) apply in it and nowhere else.

import { documentStays, hostHere } from "@paged-media/helpers";
import type {
  BundleHandle,
  BundleHost,
  Diagnostic,
} from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import {
  animationTypedCommands,
  contributeAnimations,
  type AnimBinding,
} from "./anim/contribute.js";
import { ChartEditing, contributeCharts } from "./charts.js";
import { CommentsLift } from "./comments-model.js";
import { contributeSlideCommands, DECK_CONTEXT } from "./commands.js";
import {
  documentBytes,
  exportDiagnostics,
  POTX_MIME,
  PPTX_MIME,
} from "./deck-export.js";
import { contributeDeckKind } from "./deck-kind.js";
import {
  readImportReport,
  slideEngine,
  type DeckFormat,
  type ExportedDeck,
  type Imported,
  type ImportReport,
} from "./engine.js";
import { goToSlide, leavesSelectionBehind } from "./go-to-slide.js";
import { lossLines, slideLossDiagnostics } from "./losses.js";
import { giveDocumentEmbeddedFonts } from "./fonts.js";
import { contributeMenu } from "./menu.js";
import { DECK, ICONS_MSG, MASTERS, NOTES, SHAPES, SLIDES } from "./messages.js";
import { DeckModel } from "./model.js";
import { contributeSlideObjectModel } from "./object-model.js";
import { slidePanels } from "./panels.js";
import {
  contributeSlidePanelCommands,
  publishSlidePanelBindings,
} from "./panel-bindings.js";
import { NotesDrafts } from "./panels/notes-drafts.js";
import { makeNotesPanel } from "./panels/notes-panel.js";
import { makeSlidesPanel } from "./panels/slides-panel.js";
import { PanelShown, trackPanel } from "./panel-shown.js";
import { Prompts, promptsOverlay } from "./prompts.js";
import { SlidesStore } from "./slides-model.js";
import {
  contributeShow,
  SHOW_CMD,
  showTypedCommands,
  SORTER_VIEW,
} from "./show/contribute.js";
import { contributeDeckBar } from "./bar/deck-bar.js";
import { contributeDeckStatus } from "./bar/status-items.js";
import { contributeTextBar } from "./bar/text-bar.js";
import { SHOW } from "./messages.js";
import { makeSlideSorter } from "./views/slide-sorter.js";
import { makeSlideMaster } from "./views/slide-master.js";
import {
  contributeMasterCommands,
  MASTER_VIEW,
  masterTypedCommands,
  type MasterDeps,
} from "./masters-commands.js";
import { liftOldLabels } from "./preset-migration.js";
import { makeShapesPanel } from "./panels/shapes-panel.js";
import { makeIconsPanel } from "./panels/icons-panel.js";
import { ICONS_PANEL_ID } from "./icons.js";
import { SHAPES_PANEL_ID } from "./shapes.js";
import { renderRasters } from "./pictures.js";
import {
  contentTypedCommands,
  contributeContentCommands,
  FormatClipboard,
  type ContentDeps,
  pickAndPlace,
} from "./content-commands.js";
import { SMARTART_PANEL_ID, SmartArtStore } from "./smartart.js";
import { makeSmartArtPanel } from "./panels/smartart-panel.js";
import { SMARTART } from "./messages.js";
import {
  contributeOutputCommands,
  CUSTOM_SHOWS_PANEL,
  EXPORT_VIEW,
  outputTypedCommands,
  type OutputUi,
} from "./output/commands.js";
import { makeExportView } from "./output/export-view.js";
import type { FilePlan } from "./output/documents.js";
import { Output } from "./output/output.js";
import { makeCustomShowsPanel } from "./panels/custom-shows-panel.js";
import { OUTPUT } from "./messages.js";
import {
  contributeDesignCommands,
  DESIGN_PANEL_ID,
  DesignStore,
  designTypedCommands,
  pickTheme,
  type DesignDeps,
} from "./design.js";
import { makeDesignPanel } from "./panels/design-panel.js";
import { DESIGN } from "./messages.js";

export const IMPORTER_ID = "media.paged.slide.importer.pptx";
export const SLIDES_PANEL_ID = "media.paged.slide.panel.slides";
export const NOTES_PANEL_ID = "media.paged.slide.panel.notes";
/** The host's Comments panel (engine ADR 1055): slide has none of its own. */
export const COMMENTS_PANEL_ID = "paged.comments";
/** Diagnostics key for what an import met and could not render. */
export const IMPORT_DIAGNOSTICS = "media.paged.slide/import";
/** Diagnostics key for the embedded fonts of a reopened deck. */
export const FONT_DIAGNOSTICS = "media.paged.slide/fonts";
/** Container parts (this plugin's namespace). */
export const SOURCE_PART = "source/original.pptx";
export const REPORT_PART = "import/report.json";
export const EXPORTER_ID = "media.paged.slide.exporter.pptx";
export const EXPORT_DIAGNOSTICS = "media.paged.slide/export";
export const TEMPLATE_EXPORTER_ID = "media.paged.slide.exporter.potx";

/** The file name without its extension: the document's name. */
export function documentName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

/** A PowerPoint template (`.potx`): it opens as a new presentation. */
export function isTemplate(fileName: string): boolean {
  return /\.potx$/i.test(fileName.trim());
}

/** The import report as diagnostics: what was not drawn, and the fonts the
 *  deck needs (the engine substitutes any it does not have). */
export function reportDiagnostics(report: ImportReport): Diagnostic[] {
  const out: Diagnostic[] = slideLossDiagnostics(report.diagnostics);
  if (report.fonts.length > 0) {
    out.push({
      severity: "info",
      message: t(DECK.fontsUsed, { fonts: report.fonts.join(", ") }),
      source: "pptx",
    });
  }
  return out;
}

/** Whether a document's import report is one from before the document
 *  carried the faces its deck embeds (engine ADR 1535): it says where each
 *  one lies in the source deck. */
async function facesOnlyInDeck(here: BundleHost): Promise<boolean> {
  const bytes = await here.parts.read(REPORT_PART);
  if (!bytes) return true;
  const report = JSON.parse(new TextDecoder().decode(bytes)) as {
    embeddedFonts?: { length?: number }[];
  };
  return (report.embeddedFonts ?? []).some((f) => (f.length ?? 0) > 0);
}

/**
 * A deck saved before a document carried its embedded faces still has them
 * in the source deck it keeps: give them to it for as long as it is open.
 * Does nothing for any other document.
 */
export async function reloadEmbeddedFonts(host: BundleHost): Promise<void> {
  const here = hostHere(host);
  const stays = documentStays(host);
  let source: Uint8Array | null;
  try {
    source = await here.parts.read(SOURCE_PART);
    if (!source || !(await facesOnlyInDeck(here))) return;
  } catch {
    return; // no document open
  }
  const { faces, data } = (await slideEngine()).embeddedFonts(source);
  if (faces.length === 0) return;
  const refused = await giveDocumentEmbeddedFonts(here, faces, data);
  if (stays()) host.diagnostics.set(FONT_DIAGNOSTICS, refused);
}

/** Whether the manifest asks for a rendering capability. */
function renders(host: BundleHost, what: string): boolean {
  const r = (host.manifest.capabilities as { rendering?: readonly string[] })
    .rendering;
  return Array.isArray(r) && r.includes(what);
}

export function activate(host: BundleHost): BundleHandle {
  const disposers: Array<() => void> = [];
  // The deck's comments, held by the engine as comment threads (ADR 1055).
  const comments = new CommentsLift(host);
  disposers.push(() => comments.dispose());
  /** An import is opening its own document (which gets its fonts there). */
  let importing = false;

  /** The door that replaces the active document: the native-document door
   *  (the editor), else the documents door (headless hosts, the Node CLI). */
  function openDoor():
    ((paged: Uint8Array, name: string) => Promise<void>) | null {
    if (host.supports("document.openNative@1"))
      return (paged) => host.nativeDocument.open(paged);
    if (host.supports("documents.open@1")) {
      return async (paged, name) => {
        const r = await host.documents.open(paged, { name });
        if (!r.opened) throw new Error(`the host declined to open ${name}`);
      };
    }
    return null;
  }

  async function openDeck(
    name: string,
    bytes: Uint8Array,
  ): Promise<ImportReport | null> {
    if (openDoor()) return becomeDeck(name, bytes);
    host.diagnostics.set(IMPORT_DIAGNOSTICS, [
      { severity: "error", message: t(DECK.cannotOpen) },
    ]);
    return null;
  }

  /** Put a deck on screen as the document. Rejects with the reason, and the
   *  open document stays. Of a `blank` one there is nothing to report. */
  async function becomeDeck(
    name: string,
    bytes: Uint8Array,
    blank = false,
  ): Promise<ImportReport> {
    const open = openDoor();
    if (!open) throw new Error(t(DECK.cannotOpen));
    const engine = await slideEngine();
    // A template opens as a new, untitled presentation built on it (slide
    // ADR 720; editor ADR 293's "a template says so").
    const template = isTemplate(name);
    const docName = template ? t(DECK.untitled) : documentName(name);
    let deck: Imported;
    try {
      deck = engine.importPptx(bytes, docName);
    } catch (err) {
      // The package reader's error is technical; the host shows these words
      // and keeps that behind Details.
      throw new Error(t(DECK.unreadable), { cause: err });
    }
    const { paged, report } = deck;
    importing = true;
    let stays = () => true;
    try {
      await open(paged, docName);
      stays = documentStays(host);
    } finally {
      importing = false;
    }
    // The package is the whole document: labels, comments, workbooks, the
    // source deck and the embedded faces are in it (slide ADR 728), so the
    // open makes no edit and the deck has nothing to undo (UX audit F-08).
    const diagnostics = [
      ...(template
        ? [
            {
              severity: "info" as const,
              message: t(DECK.fromTemplate, { name: documentName(name) }),
              source: "pptx",
            },
          ]
        : []),
      ...(blank ? [] : reportDiagnostics(report)),
    ];
    if (stays()) host.diagnostics.set(IMPORT_DIAGNOSTICS, diagnostics);
    host.log.info(
      `paged.slide: opened ${name}: ${report.slides.length} slide(s), ` +
        `${report.diagnostics.length} diagnostic(s)`,
    );
    return report;
  }

  /** The import report the deck kept (its own timings), or null. */
  async function readReport(from = host): Promise<ImportReport | null> {
    try {
      const bytes = await from.parts.read(REPORT_PART);
      return bytes
        ? readImportReport(JSON.parse(new TextDecoder().decode(bytes)))
        : null;
    } catch {
      return null;
    }
  }

  // The slides store is made below (it needs the page doors); the object
  // model's navigation reads it when a command runs.
  let store: SlidesStore | null = null;
  // The deck as its Rust model reads and edits it (slide ADR 729).
  const deck = new DeckModel(host, {
    engine: slideEngine,
    activePage: () => store?.activePage() ?? null,
    themes: () => design.browsed,
  });
  const step = async (by: -1 | 1): Promise<string | null> => {
    const slide = store?.isDeck() ? store.activeSlide() : null;
    const target = slide ? store!.list()[slide.number - 1 + by] : undefined;
    return target && (await goToSlide(host, target.pageId))
      ? target.pageId
      : null;
  };
  // The slide show's typed commands are registered with the model, which
  // comes first; they run the show once it is contributed below.
  let runShow: ((id: string) => Promise<boolean>) | null = null;
  let animBinding: AnimBinding | null = null;
  let playCustom: ((name: string) => Promise<boolean>) | null = null;
  // The deck's outputs (slide ADR 720): PDF, outline, template, video,
  // custom shows and sections; made once the store exists.
  let output: Output | null = null;
  let outputUi: OutputUi | null = null;
  // Slide W4's content verbs: pictures and icons, the format painter, the
  // SmartArt text pane (content-commands.ts).
  const clipboard = new FormatClipboard();
  const smartArt = new SmartArtStore(host, deck);
  disposers.push(() => smartArt.dispose());
  let textPane = false;
  // Presentations ▸ Themes (slide ADR 713): the gallery, applying a theme in one
  // undo step, and the theme's missing references (slide ADR 719).
  const design = new DesignStore(host, slideEngine, deck);
  disposers.push(() => design.dispose());
  let designPanel = false;
  const designDeps: DesignDeps = {
    store: design,
    openPanel: () => {
      if (!designPanel || !host.supports("shell.openPanel@1")) return false;
      host.shell.openPanel(DESIGN_PANEL_ID);
      return true;
    },
  };
  const content: ContentDeps = {
    model: deck,
    activePage: () => store?.activePage() ?? null,
    openTextPane: () => {
      if (!textPane || !host.supports("shell.openPanel@1")) return false;
      host.shell.openPanel(SMARTART_PANEL_ID);
      return true;
    },
    openIconsPanel: () => {
      if (!textPane || !host.supports("shell.openPanel@1")) return false;
      host.shell.openPanel(ICONS_PANEL_ID);
      return true;
    },
  };
  // Slide ADR 712 — masters and layouts.
  const masterDeps: MasterDeps = {
    activePage: () => store?.activePage() ?? null,
    deckOpen: () => (store ? store.isDeck() : false),
    // Set once the Slide Master view is registered (below).
    views: false,
  };
  const objects = contributeSlideObjectModel(host, {
    model: deck,
    openDeck,
    exportDeck,
    extraCommands: showTypedCommands((id) =>
      runShow ? runShow(id) : Promise.resolve(false),
    ),
    // The output's typed commands, the animations' twins (slide ADR 714,
    // bound below) and the content verbs', in the manifest's order.
    outputCommands: [
      ...outputTypedCommands(
        deck,
        () => output,
        () => outputUi,
      ),
      ...animationTypedCommands(deck, () => animBinding),
      // Pictures, icons, the format painter and SmartArt text (slide ADR
      // 717 amendment).
      ...contentTypedCommands(host, content, clipboard),
      // Presentations ▸ Themes (slide ADR 713).
      ...designTypedCommands(host, designDeps, deck),
      // Masters and layouts (slide ADR 712), last in the manifest.
      ...masterTypedCommands(host, masterDeps, deck),
    ],
    comments,
    step,
  });
  if (objects) disposers.push(() => objects.dispose());

  // A deck document opened another way (File ▸ Open of a saved document,
  // or already open when the bundle activates) gets its embedded fonts
  // from the source deck it keeps.
  const reload = () => {
    if (importing) return;
    reloadEmbeddedFonts(host).catch((err: unknown) =>
      host.log.warn(
        `paged.slide: embedded fonts of the open deck: ${String(err)}`,
      ),
    );
  };
  disposers.push(
    // A deck come back to has its fonts still.
    host.document.onDidOpen((e) => {
      if (!e.returning) reload();
    }).dispose,
  );
  reload();

  disposers.push(
    host.contribute.importer({
      id: IMPORTER_ID,
      title: t(DECK.format),
      extensions: [".pptx", ".ppsx", ".potx"],
      mimeTypes: [PPTX_MIME],
      import: async ({ name, bytes }) => {
        await openDeck(name, bytes);
      },
    }).dispose,
  );

  /** The document's own name: an opened deck can have none, since the native
   *  open door carries none. */
  async function documentTitle(of: BundleHost): Promise<string> {
    const meta = (await of.document.meta()) as { documentName?: string };
    return meta.documentName?.trim() ?? "";
  }

  // PPTX export: the deck the document was imported from, rewritten for
  // the document's slides (order, duplicates, deletions, hidden, notes) and
  // what is on them (ADR 704, ADR 711).
  async function exportDeck(format: "pptx" | "potx" = "pptx") {
    const here = hostHere(host);
    const stays = documentStays(host);
    const out = await writeDeck(format);
    if (typeof out === "string") {
      host.diagnostics.set(EXPORT_DIAGNOSTICS, [
        { severity: "error", message: out },
      ]);
      return null;
    }
    if (stays())
      host.diagnostics.set(EXPORT_DIAGNOSTICS, exportDiagnostics(out));
    const { fileName } = await deck.run<FilePlan>(
      "filePlan",
      { format, title: await documentTitle(here) },
      here,
    );
    return {
      bytes: out.bytes,
      fileName,
      diagnostics: lossLines([...out.diagnostics, ...out.notExported]),
      notExported: lossLines(out.notExported),
    };
  }

  /** The deck on screen in `format`, or why it is none. */
  async function writeDeck(format: DeckFormat): Promise<ExportedDeck | string> {
    // One deck from its first read to its last, whichever is on screen by
    // then. The container is serialized for the document on screen, so it is
    // asked for before anything is awaited.
    const here = hostHere(host);
    const serialized = documentBytes(host);
    if (!(await here.parts.read(SOURCE_PART))) return t(DECK.notFromDeck);
    const document = await serialized;
    if (typeof document === "string") return document;
    const engine = await slideEngine();
    let out = engine.exportPptx(document, format);
    // Pictures PowerPoint cannot hold as they are (an SVG's fallback, a
    // WebP, …): the host renders them, and the deck is written again.
    if (out.rastersNeeded.length > 0) {
      const rasters = await renderRasters(here, out.rastersNeeded);
      if (Object.keys(rasters).length > 0)
        out = engine.exportPptx(document, format, rasters);
    }
    return out;
  }

  disposers.push(
    host.contribute.exporter({
      id: EXPORTER_ID,
      title: t(DECK.format),
      extension: ".pptx",
      mimeType: PPTX_MIME,
      export: () => exportDeck("pptx"),
    }).dispose,
    // File ▸ Save as template (slide ADR 720).
    host.contribute.exporter({
      id: TEMPLATE_EXPORTER_ID,
      title: t(DECK.templateFormat),
      extension: ".potx",
      mimeType: POTX_MIME,
      export: () => exportDeck("potx"),
    }).dispose,
  );

  // Slide ADR 730 — the PowerPoint file as the document of an application.
  const kind = contributeDeckKind(host, {
    open: becomeDeck,
    async write(format) {
      const stays = documentStays(host);
      const out = await writeDeck(format);
      if (typeof out === "string") throw new Error(out);
      if (stays())
        host.diagnostics.set(EXPORT_DIAGNOSTICS, exportDiagnostics(out));
      return {
        bytes: out.bytes,
        losses: [...out.diagnostics, ...out.notExported],
      };
    },
    async original() {
      const here = hostHere(host);
      const bytes = await here.parts.read(SOURCE_PART).catch(() => null);
      if (!bytes) return null;
      const title = (await documentTitle(here)) || t(DECK.untitled);
      return { bytes, fileName: `${title}.pptx` };
    },
  });
  disposers.push(() => kind.dispose());
  if (kind.active) leavesSelectionBehind(host);
  if (kind.active && host.supports("contribute.overlay@1")) {
    const prompts = new Prompts(host, deck);
    const drawn = host.contribute.overlay(promptsOverlay(host, prompts));
    disposers.push(
      () => drawn.dispose(),
      () => prompts.dispose(),
    );
  }

  // The slide panels and the palette commands share one store: the pages,
  // their state, thumbnails and the active slide. It needs the v70 page
  // doors.
  store = host.supports("viewport.pages@1") ? new SlidesStore(host) : null;
  if (store) {
    const s = store;
    disposers.push(() => s.dispose());
  }
  output = new Output(host, {
    engine: slideEngine,
    model: deck,
    exportTemplate: () => exportDeck("potx"),
    readReport,
    documentName: documentTitle,
    playCustomShow: () => playCustom,
  });

  // The deck's document context (editor ADR 307): a deck is slide content
  // on every page, so its Normal-view keys apply wherever the user is in
  // it. The context is registered for that alone (no frame is entered by
  // double-click); the host drops it when the document is replaced and
  // keeps it for one left open, and the store says again what each one is.
  let deckContext = false;
  if (store && host.supports("shell.documentContext@1")) {
    const s = store;
    disposers.push(
      host.contribute.editContext({
        type: DECK_CONTEXT,
        entry: "doubleClick",
        matches: () => false,
        // A deck's pages are slides (extensions ADR 1111; slide ADR 725):
        // the document map, the captions and Go to say "Slide 3".
        pageNoun: { one: t(DECK.pageNounOne), other: t(DECK.pageNounOther) },
      }).dispose,
    );
    deckContext = true;
    /** What was said of the document on screen; null: nothing yet. */
    let held: boolean | null = false;
    const sync = () => {
      // Until the document's slides are read, the store answers for the
      // one before it.
      if (s.list().length === 0) return;
      const want = s.isDeck();
      if (want === held) return;
      held = want;
      host.shell.setDocumentContext(want ? DECK_CONTEXT : null);
    };
    disposers.push(
      host.document.onDidOpen(() => {
        held = null;
      }).dispose,
    );
    disposers.push(s.subscribe(sync));
    sync();
  }

  // The user's verbs for the palette and the menu bar (commands.ts,
  // menu.ts): open and export a deck; new, duplicate, delete and move the
  // active slide.
  // Live presets and connectors are the engine's (engine ADR 1096): it
  // refits a resized preset, routes a glued connector and draws the adjust
  // handles. A document saved with the earlier labels (ADR 717) is lifted
  // onto the engine's fields once, when it opens: the lift is an undo step,
  // and one the user took back is not made again when they come back to the
  // document.
  const lift = () =>
    void liftOldLabels(host, slideEngine).catch((err: unknown) =>
      host.log.warn(`paged.slide preset labels: ${String(err)}`),
    );
  disposers.push(
    host.document.onDidOpen((e) => {
      if (!e.returning) lift();
    }).dispose,
  );
  lift();

  const commands = contributeSlideCommands(host, {
    store,
    model: deck,
    objectModel: objects !== null,
    openDeck,
    exportDeck,
    scopedKeys: deckContext,
    application: kind.active,
    ...(host.supports("shell.openPanel@1")
      ? { openComments: () => host.shell.openPanel(COMMENTS_PANEL_ID) }
      : {}),
    shapesPanel: store ? SHAPES_PANEL_ID : undefined,
  });
  const menu = contributeMenu(host, (id) => commands.ids.has(id));
  const contentCommands = contributeContentCommands(host, content, clipboard, {
    deckOpen: () => (store ? store.isDeck() : false),
    scopedKeys: deckContext,
    deckContext: DECK_CONTEXT,
  });
  const designCommands = contributeDesignCommands(host, designDeps, () =>
    store ? store.isDeck() : false,
  );
  disposers.push(
    () => commands.dispose(),
    () => menu.dispose(),
    () => contentCommands.dispose(),
    () => designCommands.dispose(),
  );

  const notesShown = new PanelShown();

  // Slide ADR 716 — Slide Show, Presenter View, Rehearse Timings (one
  // presentation, extensions ADR 345) and Presentations ▸ Slide sorter (a module
  // view in place of the canvas).
  if (store) {
    const show = contributeShow(
      host,
      {
        store,
        engine: slideEngine,
        readReport,
        model: deck,
      },
      () =>
        host.contribute.view({
          id: SORTER_VIEW,
          title: t(SHOW.slideSorter),
          render: makeSlideSorter(host, store, deck),
        }),
    );
    runShow = show.run;
    playCustom = show.playCustomShow;
    disposers.push(() => {
      runShow = null;
      playCustom = null;
      show.dispose();
    });
    // Direct Layout 09.67 — the deck's bar (its context is the deck's).
    if (deckContext) {
      const bar = contributeDeckBar(host, {
        store,
        previewTransition: () => show.previewTransition(),
        showFromCurrent: () => show.run(SHOW_CMD.fromCurrent),
        notesPanel: host.supports("shell.openPanel@1") ? NOTES_PANEL_ID : null,
        application: kind.active,
      });
      disposers.push(() => bar.dispose());
      if (kind.active) {
        const own = [
          contributeTextBar(host),
          contributeDeckStatus(
            host,
            store,
            host.supports("shell.openPanel@1")
              ? { panel: NOTES_PANEL_ID, shown: notesShown }
              : null,
          ),
        ];
        disposers.push(() => own.forEach((o) => o.dispose()));
      }
    }
  }

  // Slide ADR 712 — Presentations ▸ Slide master (a module view) and Reset Slide.
  if (store) {
    if (host.supports("shell.views@1")) {
      disposers.push(
        host.contribute.view({
          id: MASTER_VIEW,
          title: t(MASTERS.slideMaster),
          render: makeSlideMaster(host, deck),
        }).dispose,
      );
      masterDeps.views = true;
    }
    const cmds = contributeMasterCommands(host, masterDeps, deck);
    disposers.push(() => cmds.dispose());
  }

  // File ▸ Export… (a module view), Save as template, Custom Shows… and
  // Add Section (slide ADR 720).
  if (store && output) {
    const s = store;
    const o = output;
    const views = host.supports("shell.views@1");
    if (views) {
      disposers.push(
        host.contribute.view({
          id: EXPORT_VIEW,
          title: t(OUTPUT.title),
          render: makeExportView(host, o),
        }).dispose,
      );
    }
    disposers.push(
      host.contribute.panel({
        id: CUSTOM_SHOWS_PANEL,
        title: t(OUTPUT.showsTitle),
        component: makeCustomShowsPanel(host, s, o, deck),
        defaultDock: "right",
        rail: false,
        // A play triangle over a list.
        iconSvg:
          '<path d="M4 6h9M4 10h9M4 14h6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
          '<path d="M14 13l6 3.5-6 3.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
      }).dispose,
    );
    outputUi = {
      openExport: () => (views ? host.shell.showView(EXPORT_VIEW) : false),
      openCustomShows: () => {
        if (host.supports("shell.openPanel@1"))
          host.shell.openPanel(CUSTOM_SHOWS_PANEL);
      },
    };
    const cmds = contributeOutputCommands(
      host,
      deck,
      o,
      outputUi,
      () => s.isDeck() && s.list().length > 0,
      (listener) => s.subscribe(listener),
    );
    disposers.push(() => {
      outputUi = null;
      cmds.dispose();
    });
  }

  if (store) {
    const s = store;
    // What is typed in the Speaker notes is the document's before it is
    // saved, and before another document is shown.
    const notes = new NotesDrafts(host, s, deck);
    disposers.push(host.document.onWillSave(() => notes.flush()).dispose, () =>
      notes.dispose(),
    );
    // In the panel rail only while a deck is open: in any other document
    // the Slides and Notes launchers would sit beside the host's panels
    // with nothing to show. The rail reads `rail` at registration, so a
    // change of document re-registers both panels with the new flag.
    let railed: boolean | null = null;
    const panelDisposers: Array<() => void> = [];
    const registerPanels = (rail: boolean) => {
      for (const d of panelDisposers.splice(0)) d();
      railed = rail;
      panelDisposers.push(
        host.contribute.panel({
          id: SLIDES_PANEL_ID,
          title: t(SLIDES.title),
          component: makeSlidesPanel(host, s, deck, kind.active),
          defaultDock: "left",
          rail,
          // Three stacked slides.
          iconSvg:
            '<rect x="7" y="3.5" width="12" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
            '<rect x="7" y="13.5" width="12" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
            '<path d="M4 5v14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
        }).dispose,
        host.contribute.panel({
          id: SHAPES_PANEL_ID,
          title: t(SHAPES.title),
          component: makeShapesPanel(host, store, slideEngine, deck),
          defaultDock: "right",
          // A square, a circle and a triangle.
          iconSvg:
            '<rect x="3.5" y="3.5" width="8" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
            '<circle cx="17" cy="7.5" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
            '<path d="M12 20.5l4.5-7 4.5 7z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
        }).dispose,
        host.contribute.panel({
          id: ICONS_PANEL_ID,
          title: t(ICONS_MSG.title),
          component: makeIconsPanel(host, store, deck, (at) =>
            pickAndPlace(host, content, true, at).catch((e: unknown) =>
              host.log.warn(`paged.slide icons: ${String(e)}`),
            ),
          ),
          defaultDock: "right",
          rail: false,
          // A star in a rounded square.
          iconSvg:
            '<rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
            '<path d="M12 7l1.5 3.1 3.4.5-2.5 2.4.6 3.4-3-1.6-3 1.6.6-3.4-2.5-2.4 3.4-.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
        }).dispose,
        host.contribute.panel({
          id: SMARTART_PANEL_ID,
          title: t(SMARTART.title),
          // Its title before Direct Layout 28.11: search still finds it so.
          aliases: ["Text Pane"],
          component: makeSmartArtPanel(host, smartArt),
          defaultDock: "right",
          rail: false,
          // Three lines of an outline beside a diagram's boxes.
          iconSvg:
            '<path d="M3.5 6h6M5.5 10h4M5.5 14h4M3.5 18h6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
            '<rect x="13" y="4" width="7.5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
            '<rect x="13" y="15" width="7.5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
            '<path d="M16.75 9v6" fill="none" stroke="currentColor" stroke-width="1.6"/>',
        }).dispose,
        host.contribute.panel({
          id: DESIGN_PANEL_ID,
          title: t(DESIGN.title),
          // Its title before Direct Layout 28.12: search still finds it so.
          aliases: ["Design"],
          component: makeDesignPanel(host, design, () =>
            pickTheme(host, design).catch((e: unknown) =>
              host.log.warn(`paged.slide browse for themes: ${String(e)}`),
            ),
          ),
          defaultDock: "right",
          // Presentations ▸ Themes opens it, as the ribbon's Design tab does.
          rail: false,
          // A slide with a palette of swatches.
          iconSvg:
            '<rect x="3.5" y="4.5" width="17" height="11" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
            '<path d="M6 19.5h3M10.5 19.5h3M15 19.5h3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
            '<path d="M7 8.5h6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
        }).dispose,
        host.contribute.panel({
          id: NOTES_PANEL_ID,
          title: t(NOTES.title),
          // Its title before Direct Layout 28.02: search still finds it so.
          aliases: ["Notes"],
          component: trackPanel(notesShown, makeNotesPanel(host, s, notes)),
          defaultDock: "bottom",
          rail,
          // A slide with lines of notes under it.
          iconSvg:
            '<rect x="5" y="3.5" width="14" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
            '<path d="M5 15h14M5 18.5h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
        }).dispose,
      );
    };
    registerPanels(s.isDeck());
    textPane = true;
    designPanel = true;
    disposers.push(
      s.subscribe(() => {
        if (s.isDeck() !== railed) registerPanels(s.isDeck());
      }),
      () => {
        for (const d of panelDisposers.splice(0)) d();
      },
    );
  }

  // Slide ADR 714 — the Animations pane, Preview on the canvas, the
  // Animation Painter and their commands.
  if (store) {
    const anims = contributeAnimations(host, store, slideEngine, deck, {
      overlay: renders(host, "overlay"),
    });
    animBinding = anims.binding;
    disposers.push(() => {
      animBinding = null;
      anims.dispose();
    });
  }

  // Live charts (ADR 715): a chart frame is entered by double-click; its
  // workbook opens in the chart data sheet (the context's frame surface)
  // and the chart is redrawn when the user leaves.
  const editing = new ChartEditing(host);
  disposers.push(...contributeCharts(host, editing), () => editing.dispose());

  // ADR 323 — the slide, transition, notes, placeholder and deck fields as
  // host-rendered PropertyFields (schema panels of property rows; they need
  // the object model the rows address). The Notes panel above owns the
  // notes panel id where it is contributed; the notes property row is the
  // fallback for hosts without the page doors.
  if (objects) {
    // DL-28.03–28.06: what the panels say beyond a value, and their two
    // commands (Move to position; the deck's fonts in Fonts).
    const published = publishSlidePanelBindings(host, deck, store);
    disposers.push(() => published.dispose());
    const commands = contributeSlidePanelCommands(
      host,
      store ? () => store?.isDeck() ?? false : undefined,
    );
    disposers.push(() => commands.dispose());
    for (const schema of slidePanels(kind.active)) {
      if (store && schema.id === NOTES_PANEL_ID) continue;
      const d = host.contribute.schemaPanel({
        id: schema.id,
        title: schema.title,
        icon: schema.icon,
        defaultDock: schema.defaultDock,
        schema,
      });
      disposers.push(() => d.dispose());
    }
  }

  return {
    dispose() {
      for (const d of disposers.splice(0).reverse()) d();
    },
  };
}
