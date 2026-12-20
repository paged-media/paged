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

// activate(host) for paged.doc — thin glue: engine boot, importer/exporter,
// objectType + editContext, an insert command, and an outline panel. All DOCX
// semantics live in the docx-js wasm; this file only drives host surfaces.

import type {
  BundleHandle,
  BundleHost,
  ElementId,
} from "@paged-media/plugin-api";

import { documentStays, perDocument } from "@paged-media/helpers";
import { t } from "@paged-media/strings";

import { documentHere } from "./document-here.js";
import { DocEngine, type OpenReport } from "./engine.js";
import { giveEngineFonts } from "./fonts.js";
import {
  nativeDocx,
  ODT_EXTENSIONS,
  ODT_MIME_TYPES,
  pasteLowered,
  reportOpen,
  reportRefusal,
  WORD_EXTENSIONS,
  WORD_MIME_TYPES,
} from "./files.js";
import { DOC, FILES, OUTLINE } from "./messages.js";
import { contributeMenu } from "./menu";
import { contributeStory, type StoryContribution } from "./story/contribute.js";
import { createDocStores, headingRangeIn } from "./panels/outline-model.js";
import {
  INSERT_LABEL,
  NO_PICKER_REASON,
  makeOutlinePanel,
} from "./panels/outline-panel.js";
import { placeEmbedded } from "./place.js";
import { canOpenStandalone, openStandalone } from "./open.js";
import { canvasColors, readTableCells, themeSwatches } from "./save-cells.js";
import { readStyles, styleColors } from "./save-styles.js";
import {
  discoverDocs,
  readDocBytes,
  readLowered,
  tableLayoutOf,
  type DocState,
} from "./doc-state.js";
import { contributeDocObjectModel } from "./object-model.js";
import { contributeWord, type WordContribution } from "./word/contribute.js";
import { structureOf, type WordStructure } from "./word/structure.js";
import {
  docPropertiesPanel,
  PROPERTIES_PANEL_ID,
  publishPropertyLists,
} from "./panels/properties-panel.js";
import {
  mergeSectionContents,
  pouredParagraphCount,
  sectionBlocks,
} from "@paged-media/doc-host-model";
import { readStructure } from "./save-structure";
import type { LoweredDoc, StoryContentLike } from "@paged-media/doc-host-model";

const PANEL_ID = "media.paged.doc.panel.outline";
/** The frame a standalone open labels (open.ts `finishStandalone`). */
const STANDALONE_FRAME = "docx_f0";
const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** What a host turns on in this bundle (doc ADR 616). */
export interface DocBundleOptions {
  /** Open OpenDocument text (.odt/.ott), read onto the Word model and saved
   *  as .docx. Off by default while the reader is new. */
  odt?: boolean;
}

/** The last-imported document: its source bytes (the preservation carrier the
 *  exporter re-emits) plus the story it was poured into — the address the DOC-03
 *  read-back uses to pull the EDITED content for save-back. */
interface LastDoc {
  fileName: string;
  /** The frame carrying the document's label (its persisted state). */
  frameId: ElementId | null;
  source: Uint8Array;
  /** The story or stories the document lives in: one when placed embedded,
   *  one per Word section when opened standalone (ADR 029), in order. */
  storyIds: string[];
  /** Paragraph blocks poured per story (save-back trims join artifacts). */
  pouredParagraphs: number[];
  /** The lowering used span/split columns (ADR 029); save-back lowers its
   *  baseline the same way. */
  midPageColumns: boolean;
  /** Doc ADR 611 — the sections and masters of a document opened as the
   *  document (the header and footer editing); `null` for a placement. */
  structure?: WordStructure | null;
}

/** An export whose document is not on screen any more before what only the
 *  screen answers was read. */
class LeftDocument extends Error {
  constructor() {
    super(
      "another document came on screen while the Word file was written; export it again",
    );
  }
}

export function activate(host: BundleHost): BundleHandle {
  return activateWith({})(host);
}

/** `activate` with options (doc ADR 616: the OpenDocument flag). */
export function activateWith(
  options: DocBundleOptions,
): (host: BundleHost) => BundleHandle {
  return (host) => activateDoc(host, options);
}

function activateDoc(
  host: BundleHost,
  options: DocBundleOptions,
): BundleHandle {
  const disposers: Array<() => void> = [];
  // What was imported into each open document.
  const imported = perDocument(host, (): { last: LastDoc | null } => ({
    last: null,
  }));
  disposers.push(() => imported.dispose());
  // The panel's document store: the RETAINED LoweredDoc (plain JSON — the
  // engine itself is disposed after placement) + the placement record.
  const docStore = createDocStores(host);
  disposers.push(() => docStore.dispose());
  /** The document on screen now, as an import or an export goes on with it
   *  whichever is on screen then. */
  const target = () => ({
    host: documentHere(host),
    stays: documentStays(host),
    record: imported.current,
    store: docStore.here(),
  });
  type Target = ReturnType<typeof target>;
  // Doc ADR 608 — the Word chrome (control bar, shortcuts, status items),
  // contributed once the wordDocument context is registered below.
  let word: WordContribution | null = null;
  // Doc ADR 630 — the Story view, the Story Map and overset navigation,
  // contributed at the end; the object model's typed twins run them.
  let story: StoryContribution | null = null;
  /** An ingest is opening its own document (which gets its fonts there). */
  let ingesting = false;

  // Load bytes -> engine -> lowering -> embedded placement.
  // `open` is File ▸ Open / drop (the importer): the Word document BECOMES
  // the document. `place` is Insert Word document… (the command and the
  // panel button): it lands IN the current document, which must survive —
  // routing a place through the standalone open replaced the whole open
  // document with the Word file (the annual's manuscript chapter).
  async function ingest(
    name: string,
    bytes: Uint8Array,
    mode: "open" | "place",
    /** Where it lands: the document on screen when it was asked for, or
     *  (`open`) the one this opens. */
    into: Target = target(),
  ): Promise<{ frame: ElementId; story: string | null } | null> {
    const originalName = name;
    const engine = await DocEngine.boot();
    if (mode === "open") ingesting = true;
    try {
      // Doc ADR 616 — the bytes decide the format: a template opens as a
      // new untitled document, RTF and OpenDocument become a .docx, a .doc
      // is refused with what to do instead.
      let report: OpenReport;
      try {
        report = engine.openFile(bytes, name, options.odt ?? false);
      } catch (err) {
        const said = String(err).replace(/^Error: /, "");
        // The reader says in plain words what to do with a .doc or an RTF;
        // its package error is an archive library's, kept behind Details.
        const message = said.startsWith("not a valid OPC")
          ? t(FILES.unreadable)
          : said;
        reportRefusal(into.host, message);
        into.store.setNotice({ severity: "error", message });
        // A file that did not open leaves the workspace as it was: the
        // refusal says "Nothing changed", and a new tab would say otherwise.
        // A placement, asked for from the panel, keeps its notice there.
        if (mode !== "open" && into.stays()) host.shell.openPanel(PANEL_ID);
        throw new Error(message, { cause: said === message ? undefined : err });
      }
      // Said of the document the file becomes, once that is open, or of the
      // one it is placed in.
      const standalone = mode === "open" && canOpenStandalone(host);
      if (!standalone) reportOpen(into.host, report);
      const source = report.format === "docx" ? bytes : engine.sourceDocx();
      const docName = report.saveName;
      bytes = source;
      name = docName;
      const ir = engine.lowered();
      const paragraphCounts = sectionBlocks(ir).map((blocks) =>
        pouredParagraphCount(blocks),
      );
      // ADR 029 — a Word document opens as the WHOLE document: a page per
      // section that grows like Word's. Hosts without the native-open door
      // get the embedded placement instead.
      const opened = standalone
        ? await openStandalone(host, engine, ir, bytes, name, () => {
            into = target();
            reportOpen(into.host, report);
          })
        : null;
      let last: LastDoc;
      if (opened) {
        // Doc ADR 608 — the Word document IS the document: its context
        // applies on every page, with no frame to enter.
        if (into.stays()) word?.setDocumentContext(true);
        // The open may have lowered again for an engine without span/split
        // columns (another story per column change): count what it poured.
        last = {
          fileName: name,
          frameId: opened.frameId,
          source: bytes,
          storyIds: opened.storyIds,
          pouredParagraphs: sectionBlocks(opened.ir).map((blocks) =>
            pouredParagraphCount(blocks),
          ),
          midPageColumns: opened.midPageColumns,
          structure: structureOf(opened.ir, opened.storyIds),
        };
        into.store.set({
          fileName: name,
          ir: opened.ir,
          frameId: opened.frameId,
          storyId: opened.storyIds[0] ?? null,
        });
      } else {
        const placed = await placeEmbedded(into.host, ir, bytes, name, engine);
        last = {
          fileName: name,
          frameId: placed?.frameId ?? null,
          source: bytes,
          storyIds: placed?.storyId ? [placed.storyId] : [],
          pouredParagraphs: [paragraphCounts.reduce((a, b) => a + b, 0)],
          midPageColumns: true,
        };
        into.store.set({
          fileName: name,
          ir,
          frameId: placed?.frameId ?? null,
          storyId: placed?.storyId ?? null,
        });
        if (mode === "open") {
          host.log.info(
            "paged.doc: host has no openNative door — placed as embedded content",
          );
        }
      }
      into.record.last = last;
      // Doc ADR 626 — the faces the file embeds, once the document is open
      // (a face belongs to the document it is given to).
      try {
        await giveEngineFonts(into.host, engine.embeddedFonts());
      } catch (err) {
        host.log.warn(`paged.doc: embedded fonts: ${String(err)}`);
      }
      // ADR 293's rule for a template opened as a document: say so. A
      // Word template opens as a new document; the panel names where it
      // came from and that saving writes a new .docx.
      into.store.setNotice(
        report.untitled
          ? {
              severity: "info",
              message: t(FILES.newFromTemplate, {
                template: originalName,
                name: docName,
              }),
            }
          : null,
      );
      if (into.stays()) host.shell.openPanel(PANEL_ID);
      return last.frameId
        ? { frame: last.frameId, story: last.storyIds[0] ?? null }
        : null;
    } finally {
      if (mode === "open") ingesting = false;
      engine.dispose();
    }
  }

  /** A table's cells are read through `host.objects`, which answers for the
   *  document on screen: an export of tables ends where the user left the
   *  document before they were read, rather than without their edits. */
  async function cellsInTime(
    { host, stays }: Pick<Target, "host" | "stays">,
    ir: LoweredDoc,
    storyIds: readonly string[],
  ) {
    const left = () =>
      !stays() && ir.story.blocks.some((b) => b.kind === "table");
    try {
      const read = await readTableCells(host, ir, storyIds);
      if (!left()) return read;
    } catch (err) {
      if (!left()) throw err;
    }
    throw new LeftDocument();
  }

  /**
   * A document's bytes for export, from its PERSISTED state (the label's
   * .docx part, which object-model writes advance): the edited story read
   * back, overlaid on that baseline and saved as a targeted patch; the part
   * verbatim when it has no section stories. Null when the part is missing.
   */
  async function exportState(
    state: DocState,
    from: Pick<Target, "host" | "stays"> = target(),
  ): Promise<Uint8Array | null> {
    const { host } = from;
    const source = await readDocBytes(host, state);
    if (!source) return null;
    const sections = state.data.sections ?? [];
    if (sections.length === 0) return source;
    const ir = await readLowered(host, state);
    if (!ir) return source;
    const readStory = host.document.storyContent;
    const contents: StoryContentLike[] = [];
    for (const id of sections) {
      const c = (await readStory.call(
        host.document,
        id,
      )) as StoryContentLike | null;
      if (!c) return source;
      contents.push(c);
    }
    const layout = tableLayoutOf(state.data);
    const content = mergeSectionContents(
      contents,
      sectionBlocks(ir).map((blocks) => pouredParagraphCount(blocks, layout)),
    );
    const { cells, tables, skips } = await cellsInTime(from, ir, sections);
    const engine = await DocEngine.boot();
    try {
      engine.loadDocx(source);
      engine.setMidPageColumns(state.data.midPageColumns ?? true);
      const styles = await readStyles(host, engine.styleTokens());
      const colors = await canvasColors(host, content.paragraphs, cells, [
        ...themeSwatches(ir),
        ...styleColors(styles),
      ]);
      const structure = await readStructure(
        host,
        ir,
        sections,
        contents,
        sectionBlocks(ir).map((blocks) => pouredParagraphCount(blocks, layout)),
        cells,
      );
      const bytes = engine.saveEditedFromContent({
        ...content,
        cells,
        tables,
        colors,
        tableParagraphs: layout === "own",
        styles,
        structure,
      });
      host.diagnostics.set(
        "media.paged.doc/save-back",
        [...skips, ...engine.lastSaveSkips()].map((message) => ({
          severity: "warning" as const,
          message,
        })),
      );
      return bytes;
    } finally {
      engine.dispose();
    }
  }

  /**
   * Produce the bytes to save. M2 edited save-back (DOC-03): pull the EDITED
   * story back through the structured story read, let the engine overlay
   * it on the import baseline, diff, and write a TARGETED patch (only changed
   * `w:t`/`w:rPr` rewritten; every other part + untouched subtree byte-identical).
   *
   * Degrades honestly at every step — no story id or a failing save fall back
   * to the verbatim source rather than exporting something wrong.
   */
  async function exportDocx(): Promise<{
    bytes: Uint8Array;
    fileName: string;
  } | null> {
    // A document opened from a saved file (or in another session) has no
    // import record here: its persisted state is the label on its frame,
    // as the typed exportDocx reads it.
    const from = target();
    const { host } = from;
    const { last } = from.record;
    if (!last) return (await exportPersisted(from)) ?? exportNative(host);
    const verbatim = { bytes: last.source, fileName: last.fileName };
    // Direct Layout 26.01 — the export says so when it keeps the original.
    const keepsOriginal = () => {
      host.notify({
        action: t(OUTLINE.exportWord),
        outcome: "recoverable-failure",
        reason: t(OUTLINE.keepsOriginal),
        documentChanged: false,
      });
      return verbatim;
    };
    // The persisted state wins: object-model writes advance the label's .docx.
    const frame = last.frameId ? (last.frameId as { id: string }).id : null;
    const state = frame
      ? (await discoverDocs(host)).find(
          (d) => (d.frame as { id: string }).id === frame,
        )
      : undefined;
    if (state) {
      try {
        const bytes = await exportState(state, from);
        if (bytes) return { bytes, fileName: last.fileName };
      } catch (err) {
        if (err instanceof LeftDocument) throw err;
        host.log.warn(
          `paged.doc: edited save-back failed, exporting the unedited source: ${String(err)}`,
        );
        return keepsOriginal();
      }
    }
    if (last.storyIds.length === 0) return keepsOriginal();
    try {
      const readStory = host.document.storyContent;
      // One read per story, merged in order into the one body the import
      // baseline is (a standalone document has a story per Word section).
      const contents: StoryContentLike[] = [];
      for (const id of last.storyIds) {
        const c = (await readStory.call(
          host.document,
          id,
        )) as StoryContentLike | null;
        if (!c) return keepsOriginal();
        contents.push(c);
      }
      const content = mergeSectionContents(contents, last.pouredParagraphs);
      const engine = await DocEngine.boot();
      try {
        engine.loadDocx(last.source);
        engine.setMidPageColumns(last.midPageColumns);
        const lowered = engine.lowered();
        const read = await cellsInTime(from, lowered, last.storyIds);
        const styles = await readStyles(host, engine.styleTokens());
        const colors = await canvasColors(
          host,
          content.paragraphs,
          read.cells,
          [...themeSwatches(lowered), ...styleColors(styles)],
        );
        // Doc ADRs 611/612: headers, footers, notes and bookmarks.
        const structure = await readStructure(
          host,
          lowered,
          last.storyIds,
          contents,
          last.pouredParagraphs,
          read.cells,
        );
        // This session poured it: each native table has its own paragraph.
        const bytes = engine.saveEditedFromContent({
          ...content,
          cells: read.cells,
          tables: read.tables,
          colors,
          tableParagraphs: true,
          styles,
          structure,
        });
        // Save-back refusal feedback (ADR-007 posture): the patcher's skip
        // ledger — edits refused rather than risking corruption (gridSpan
        // column ops, non-patchable runs, cells it could not read) — reaches
        // the Problems panel instead of dying silently in the engine.
        const skips = [...read.skips, ...engine.lastSaveSkips()];
        host.diagnostics.set(
          "media.paged.doc/save-back",
          skips.map((message) => ({ severity: "warning" as const, message })),
        );
        return { bytes, fileName: last.fileName };
      } finally {
        engine.dispose();
      }
    } catch (err) {
      if (err instanceof LeftDocument) throw err;
      host.log.warn(
        `paged.doc: edited save-back failed, exporting the unedited source: ${String(err)}`,
      );
      return keepsOriginal();
    }
  }

  /** The export of the open document's Word document from its persisted
   *  state alone: the first placed document (a standalone-opened one is
   *  the only one). Null when the document holds none. */
  async function exportPersisted(from: Target): Promise<{
    bytes: Uint8Array;
    fileName: string;
  } | null> {
    const { host } = from;
    const [state] = await discoverDocs(host);
    if (!state) return null;
    const fileName = state.data.fileName ?? "document.docx";
    try {
      const bytes = await exportState(state, from);
      return bytes ? { bytes, fileName } : null;
    } catch (err) {
      if (err instanceof LeftDocument) throw err;
      host.log.warn(
        `paged.doc: edited save-back failed, exporting the stored document: ${String(err)}`,
      );
      const stored = await readDocBytes(host, state);
      return stored ? { bytes: stored, fileName } : null;
    }
  }

  /** Doc ADR 616 — "Save as .docx" for a document that did not come from
   *  Word: a new package from its stories and styles. */
  async function exportNative(host: BundleHost): Promise<{
    bytes: Uint8Array;
    fileName: string;
  } | null> {
    const engine = await DocEngine.boot();
    try {
      const out = await nativeDocx(host, engine);
      if (!out) return null;
      host.diagnostics.set(
        "media.paged.doc/save-back",
        out.leftOut.map((message) => ({
          severity: "warning" as const,
          message,
        })),
      );
      return { bytes: out.bytes, fileName: "document.docx" };
    } finally {
      engine.dispose();
    }
  }

  /** Doc ADR 616 — RTF poured at the caret with its styles. */
  async function pasteRtf(rtf: string): Promise<number> {
    const here = documentHere(host);
    const engine = await DocEngine.boot();
    try {
      engine.openFile(new TextEncoder().encode(rtf), "paste.rtf");
      return await pasteLowered(here, engine.lowered());
    } finally {
      engine.dispose();
    }
  }

  // Pick a .docx and place it (shared by the command + the panel button).
  // A refusal or a failed read reaches the panel inline: `host.log` is never
  // shown to the user.
  async function pickAndIngest(): Promise<void> {
    if (!host.supports("shell.pickFile@1")) {
      host.log.warn("paged.doc: this host cannot pick files");
      docStore.setNotice({ severity: "warning", message: t(NO_PICKER_REASON) });
      host.shell.openPanel(PANEL_ID);
      return;
    }
    const into = target();
    const picked = await host.shell.pickFile({
      accept: [
        ...WORD_EXTENSIONS.filter((e) => e !== ".doc"),
        ...(options.odt ? ODT_EXTENSIONS : []),
      ],
    });
    const file = picked[0];
    if (!file) return;
    try {
      await ingest(file.name, file.bytes, "place", into);
    } catch (err) {
      host.log.warn(`paged.doc: could not insert ${file.name}: ${String(err)}`);
      into.store.setNotice({
        severity: "error",
        message: t(OUTLINE.cannotRead, { name: file.name }),
      });
      if (into.stays()) host.shell.openPanel(PANEL_ID);
    }
  }

  // Doc ADR 626 — a Word document opened another way (File ▸ Open of a saved
  // document, or already open when the bundle activates) gets its embedded
  // fonts from the source .docx it keeps.
  async function reloadEmbeddedFonts(): Promise<void> {
    if (ingesting) return;
    const here = documentHere(host);
    const done = new Set<string>();
    for (const state of await discoverDocs(here)) {
      if (done.has(state.data.part)) continue;
      done.add(state.data.part);
      const bytes = await readDocBytes(here, state);
      if (!bytes) continue;
      const engine = await DocEngine.boot();
      try {
        engine.loadDocx(bytes);
        await giveEngineFonts(here, engine.embeddedFonts());
      } finally {
        engine.dispose();
      }
    }
  }
  const reloadFonts = () => {
    reloadEmbeddedFonts().catch((err: unknown) =>
      host.log.warn(
        `paged.doc: embedded fonts of the open document: ${String(err)}`,
      ),
    );
  };
  disposers.push(
    // A document come back to has its fonts still.
    host.document.onDidOpen((e) => {
      if (!e.returning) reloadFonts();
    }).dispose,
  );
  reloadFonts();

  disposers.push(
    host.contribute.panel({
      id: PANEL_ID,
      ...makeOutlinePanel(docStore, {
        insert: () => void pickAndIngest(),
        canInsert: () => host.supports("shell.pickFile@1"),
        // Direct Layout 26.01 — the folio a shown heading landed on, and a
        // Paged copy when the Word export would keep the original text.
        pageInView: async () => {
          if (!host.supports("viewport.pages@1")) return null;
          const at = host.viewport.activePage();
          if (!at) return null;
          const pages = await host.document.collection<{
            selfId: string;
            name?: string;
          }>("pages");
          const i = pages.findIndex((p) => p.selfId === at);
          return i < 0 ? null : (pages[i]!.name ?? String(i + 1));
        },
        ...(host.supports("shell.saveFile@1")
          ? {
              saveCopy: () => {
                const name = docStore.get()?.fileName ?? "document";
                return host.documents
                  .exportPaged()
                  .then((bytes) =>
                    host.shell.saveFile({
                      suggestedName: `${name.replace(/\.docx$/i, "")}.paged`,
                      bytes,
                    }),
                  )
                  .catch(() => false);
              },
            }
          : {}),
        selectFrame: (frameId) =>
          void host.selection.set([frameId as ElementId]),
        // A heading click goes to the heading's text in the placed story.
        // `revealText` is newer than the plugin-api this bundle builds
        // against, so it is reached through the probe, not the type.
        ...(host.supports("viewport.revealText@1")
          ? {
              revealHeading: async (text: string, occurrence: number) => {
                const storyId = docStore.get()?.storyId;
                if (!storyId) return false;
                const stays = documentStays(host);
                const { last } = imported.current;
                // Every section's story, in order: the outline counts a
                // heading's occurrences across the whole document, and the
                // one asked for can sit in a later section.
                const ids =
                  last && last.storyIds[0] === storyId
                    ? last.storyIds
                    : [storyId];
                const stories = [];
                for (const id of ids) {
                  const content = await host.document.storyContent(id);
                  if (content)
                    stories.push({
                      storyId: id,
                      paragraphs: content.paragraphs,
                    });
                }
                const range = headingRangeIn(stories, text, occurrence);
                if (!range || !stays()) return false;
                const viewport = host.viewport as typeof host.viewport & {
                  revealText(r: {
                    storyId: string;
                    start: number;
                    end: number;
                  }): Promise<boolean>;
                };
                return viewport.revealText(range);
              },
            }
          : {}),
      }),
    }).dispose,
  );

  // Command: pick + place a .docx into the current document.
  disposers.push(
    host.contribute.command({
      id: "media.paged.doc.command.placeDoc",
      title: t(INSERT_LABEL),
      handler: () => pickAndIngest(),
    }).dispose,
  );

  // Importer: File/Open + drag-drop of a .docx routes its bytes here.
  disposers.push(
    host.contribute.importer({
      id: "media.paged.doc.importer.docx",
      title: t(DOC.importer),
      extensions: [...WORD_EXTENSIONS],
      mimeTypes: [...WORD_MIME_TYPES],
      import: async ({ name, bytes }) => {
        await ingest(name, bytes, "open");
      },
    }).dispose,
  );
  if (options.odt) {
    disposers.push(
      host.contribute.importer({
        id: "media.paged.doc.importer.odt",
        title: t(FILES.odtImporter),
        extensions: [...ODT_EXTENSIONS],
        mimeTypes: [...ODT_MIME_TYPES],
        import: async ({ name, bytes }) => {
          await ingest(name, bytes, "open");
        },
      }).dispose,
    );
  }

  // Exporter: zero-edit save-back (verbatim carry-through of the retained OPC).
  disposers.push(
    host.contribute.exporter({
      id: "media.paged.doc.exporter.docx",
      title: t(DOC.importer),
      extension: ".docx",
      mimeType: DOCX_MIME,
      export: () => exportDocx(),
    }).dispose,
  );

  // objectType: a frame carrying our binding envelope is a wordDocument.
  disposers.push(
    host.contribute.objectType({
      type: "wordDocument",
      bakedFallback: "group",
      editContextType: "wordDocument",
      matches: (candidate) =>
        candidate.metadata != null &&
        typeof candidate.metadata.data?.part === "string",
    }).dispose,
  );

  // editContext: double-click enters native text editing scoped to the frame;
  // the editor owns the caret (native text tools — this sidesteps C-9), so the
  // context mainly opens the doc panel and bounds the edit scope.
  disposers.push(
    host.contribute.editContext({
      type: "wordDocument",
      entry: "doubleClick",
      // Extensions ADR 1106 — the breadcrumb's name (F-45); every edit in
      // a placed Word document is native text, a document edit the moment
      // it lands, so leaving never has anything to ask about.
      label: t(DOC.kindDocument),
      exitPolicy: "commit-if-safe",
      // ADR 024 — and paged.doc is the case that proves the rule is
      // not "plugins get an empty rail".
      //
      // A DOCX is lowered to NATIVE content: real host text frames,
      // real stories, real styles. So the editor genuinely owns the
      // caret here (the note above), and the HOST'S OWN text tools are
      // the right tools — unlike a spreadsheet or a web frame, where
      // no canvas tool has anything to act on and the honest
      // declaration is empty.
      //
      // Naming host built-in ids from plugin code is explicitly
      // sanctioned by the contract ("plus host built-ins it names").
      // It sits in tension with the rule that keeps HOST PANEL ids out
      // of plugin code, and that tension is recorded in the RFI rather
      // than resolved here.
      toolIds: ["paged.tool.type", "paged.tool.select"],
      // A Word story is entered to type in it: the Type tool is armed on
      // entry (extensions ADR 1116; a context that does not say so starts
      // in inspection, with nothing armed).
      entryMode: "tool",
      panelIds: [PANEL_ID],
      // No `onEnter` openPanel: the declaration above already opens
      // it, and it is the only path that can WITHHOLD a raise which
      // would displace a shared panel this context's providers serve
      // (ADR 023). The SDK door takes no options and always raises.
    }).dispose,
  );
  word = contributeWord(host, {
    async docStories() {
      const { last } = imported.current;
      if (last && last.storyIds.length > 0) return last.storyIds;
      const docs = await discoverDocs(host).catch(() => []);
      return docs.flatMap((d) => d.data.sections ?? []);
    },
    async isWordDocument() {
      const docs = await discoverDocs(host).catch(() => []);
      return docs.some(
        (d) => (d.frame as { id: string }).id === STANDALONE_FRAME,
      );
    },
    structure: () => imported.current.last?.structure ?? null,
    saveDocx: () => exportDocx(),
  });

  // ADR 323 — the object model: the placed document, its blocks, runs and
  // mail-merge fields through `host.objects`, plus the typed commands.
  // Headless (no panel, no selection, no edit context).
  const objectModel = contributeDocObjectModel(host, {
    place: (name, bytes) => ingest(name, bytes, "place"),
    exportBytes: (state) => exportState(state),
    wordCommand: (id) => (word ? word.run(id) : Promise.resolve(false)),
    reviewCommand: (id, args) =>
      word ? word.runReview(id, args) : Promise.resolve(undefined),
    saveAsDocx: () => exportDocx(),
    pasteRtf,
    storyCommand: (id) => (story ? story.run(id) : Promise.resolve(false)),
  });

  // ADR 323 — the object properties as host-rendered PropertyFields (a
  // schema panel of property rows; needs the object model + bindings).
  const schema = docPropertiesPanel();
  disposers.push(
    host.contribute.schemaPanel({
      id: PROPERTIES_PANEL_ID,
      title: schema.title,
      icon: schema.icon,
      defaultDock: "right",
      schema,
    }).dispose,
  );
  const lists = publishPropertyLists(host);
  disposers.push(() => lists.dispose());

  host.log.info("paged.doc activated");
  // F1 — the menu bar. Before plugin-api 0.2.33 there was no menu door,
  // so every command in this bundle lived behind Cmd+K and nowhere else.
  const menuSub = contributeMenu(host);
  // Doc ADR 630 — the Story view, the Story Map and overset navigation.
  story = contributeStory(host);
  disposers.push(() => story?.dispose());

  return {
    dispose() {
      menuSub.dispose();
      word?.dispose();
      objectModel.dispose();
      for (const d of disposers) d();
    },
  };
}
