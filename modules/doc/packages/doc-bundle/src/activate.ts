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

// activate(host) for paged.doc — thin glue: importers and exporter,
// objectType + editContext, an insert command, and an outline panel. All DOCX
// semantics live in the docx-js wasm; this file only drives host surfaces.

import type { LoweredDoc } from "@paged-media/doc-host-model";
import type {
  BundleHandle,
  BundleHost,
  ElementId,
} from "@paged-media/plugin-api";

import { documentStays, perDocument } from "@paged-media/helpers";
import { ModelRefusal } from "@paged-media/helpers/module-model";
import { t } from "@paged-media/strings";

import { documentHere } from "./document-here.js";
import {
  DocEngine,
  readEmbeddedFonts,
  type FileReport,
  type OpenReport,
  type WordFile,
} from "./engine.js";
import { giveDocumentEmbeddedFonts } from "./fonts.js";
import {
  ODT_EXTENSIONS,
  ODT_MIME_TYPES,
  reportFile,
  reportRefusal,
  WORD_EXTENSIONS,
  WORD_MIME_TYPES,
  wordFile,
} from "./files.js";
import { DOC, FILES, OUTLINE } from "./messages.js";
import { contributeMenu } from "./menu";
import { contributeStory, type StoryContribution } from "./story/contribute.js";
import {
  createDocStores,
  headingRangeIn,
  liveHeadings,
  type LiveHeading,
} from "./panels/outline-model.js";
import { makeHeadingsPanel } from "./panels/headings-panel.js";
import {
  INSERT_LABEL,
  NO_PICKER_REASON,
  makeOutlinePanel,
} from "./panels/outline-panel.js";
import {
  itemOf,
  OPENED_FRAME,
  WordModel,
  type PlacedDoc,
  type WordDocument,
} from "./model.js";
import { contributeDocObjectModel } from "./object-model.js";
import { contributeWord, type WordContribution } from "./word/contribute.js";
import { contributeWordKind } from "./word-kind.js";
import {
  docPropertiesPanel,
  PROPERTIES_PANEL_ID,
  publishPropertyLists,
} from "./panels/properties-panel.js";
const PANEL_ID = "media.paged.doc.panel.outline";
const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** The Word document last opened or placed in a document in this session. */
interface LastDoc {
  fileName: string;
  /** The frame carrying the document's label (its persisted state). */
  frameId: ElementId;
  /** The story or stories the document lives in: one when placed, one per
   *  section that starts a page when opened (ADR 029), in order. */
  storyIds: string[];
}

export function activate(host: BundleHost): BundleHandle {
  const disposers: Array<() => void> = [];
  const model = new WordModel(host);
  // What was imported into each open document.
  const imported = perDocument(host, (): { last: LastDoc | null } => ({
    last: null,
  }));
  disposers.push(() => imported.dispose());
  // The panel's document store: the RETAINED LoweredDoc (plain JSON — the
  // engine itself is disposed after the file is read) + the placement record.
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

  /** File ▸ Open or a drop (the importer): the file BECOMES the document
   *  (ADR 029), built by the engine: its pages and stories, the Word file it
   *  came from and the faces that embeds are in it. */
  async function open(name: string, bytes: Uint8Array): Promise<void> {
    // Hosts without the native-open door get the placement instead.
    if (!host.supports("document.openNative@1")) {
      await place(name, bytes);
      return;
    }
    // A file that did not open leaves the workspace as it was: the refusal
    // says "Nothing changed", and a new tab would say otherwise.
    const before = target();
    const { into, report } = await become(name, bytes, {
      refused: (why) => refuse(before, why),
    });
    // ADR 293's rule for a template opened as a document: say so. A Word
    // template opens as a new document; the panel names where it came from
    // and that saving writes a new .docx.
    if (report.untitled)
      into.store.setNotice({
        severity: "info",
        message: t(FILES.newFromTemplate, {
          template: name,
          name: report.saveName,
        }),
      });
    if (into.stays()) host.shell.openPanel(PANEL_ID);
  }

  /** Put the file on screen as the document. One the engine refuses rejects
   *  with the reason in plain words, and nothing has changed. Of a `blank`
   *  one there is nothing to report. */
  async function become(
    name: string,
    bytes: Uint8Array,
    how: { refused?: (why: string) => void; blank?: boolean } = {},
  ): Promise<{ into: Target; report: OpenReport }> {
    const engine = await DocEngine.boot();
    try {
      const { paged, report } = await readFile(
        () => engine.open(bytes, name),
        how.refused,
      );
      if (how.blank) report.losses = [];
      await host.nativeDocument.open(paged);
      const into = target();
      // Doc ADR 608 — the Word document IS the document: its context applies
      // on every page, with no frame to enter.
      if (into.stays()) word?.setDocumentContext(true);
      const item: ElementId = { kind: "textFrame", id: report.frame };
      show(into, report, engine.lowered(), item, report.stories);
      return { into, report };
    } finally {
      engine.dispose();
    }
  }

  /** Insert Word document… (the command and the panel button): the file
   *  lands IN the document on screen when it was asked for, which goes on. */
  async function place(
    name: string,
    bytes: Uint8Array,
    page?: string,
    into: Target = target(),
  ): Promise<PlacedDoc> {
    const placed = await readFile(
      () => model.place(name, bytes, page, into.host),
      (why) => {
        refuse(into, why);
        // Asked for from the panel, a placement keeps its notice there.
        if (into.stays()) host.shell.openPanel(PANEL_ID);
      },
    );
    const item = itemOf(placed.frame);
    const { id } = item as { id: string };
    const text = await model.lowered(id, into.host);
    const story = placed.story.replace(/^story:/, "");
    show(into, placed.report, text, item, story ? [story] : []);
    if (into.stays()) {
      kind.placed();
      host.shell.openPanel(PANEL_ID);
    }
    return placed;
  }

  /** Tell the panel what the file came to. */
  function show(
    into: Target,
    report: FileReport,
    ir: LoweredDoc,
    frameId: ElementId,
    storyIds: string[],
  ): void {
    const fileName = report.saveName;
    reportFile(into.host, report);
    into.record.last = { fileName, frameId, storyIds };
    into.store.set({
      fileName,
      ir: { ...ir, diagnostics: report.losses },
      frameId,
      storyId: storyIds[0] ?? null,
    });
  }

  /** What `read` makes of a file. One the engine refuses (a .doc, a damaged
   *  file) is told to `refused`, and nothing has changed. */
  async function readFile<T>(
    read: () => T | Promise<T>,
    refused?: (why: string) => void,
  ): Promise<T> {
    try {
      return await read();
    } catch (err) {
      const refusal = err instanceof ModelRefusal ? err : null;
      const said =
        refusal?.reason ?? (err instanceof Error ? err.message : String(err));
      // The reader says in plain words what to do with a .doc or an RTF;
      // its package error is an archive library's, kept behind Details.
      const message = said.startsWith("not a valid OPC")
        ? t(FILES.unreadable)
        : said;
      refused?.(message);
      if (refusal) throw new ModelRefusal(refusal.code, message);
      throw new Error(message, { cause: said === message ? undefined : err });
    }
  }

  /** Tell of a file the engine refuses. */
  function refuse(into: Target, message: string): void {
    reportRefusal(into.host, message);
    into.store.setNotice({ severity: "error", message });
  }

  /**
   * The document on screen as a Word file (File ▸ Export): the one it was
   * opened from, or the one placed in it (of several, the last placed in this
   * session), with what was edited since; a new one when it came from none.
   * When that fails the Word file it keeps is exported as it is, and that is
   * said.
   */
  async function exportDocx(): Promise<WordFile> {
    const { host: here, record } = target();
    const last = record.last?.frameId as { id: string } | undefined;
    const found = model.documents(here).catch((): WordDocument[] => []);
    try {
      return await wordFile(
        host,
        here,
        // The one it says may be deleted since.
        found.then((docs) => docs.find((d) => d.frame === last?.id)?.frame),
      );
    } catch (err) {
      const kept = await keptFile(here, await found);
      if (!kept) throw err;
      host.log.warn(
        `paged.doc: edited save-back failed, exporting the unedited source: ${String(err)}`,
      );
      // Direct Layout 26.01 — the export says so when it keeps the original.
      here.notify({
        action: t(OUTLINE.exportWord),
        outcome: "recoverable-failure",
        reason: t(OUTLINE.keepsOriginal),
        documentChanged: false,
      });
      return kept;
    }
  }

  /** The Word file the document on screen was opened from, or the first one
   *  placed in it, as it was then. */
  async function keptFile(
    here: BundleHost,
    docs: readonly WordDocument[],
  ): Promise<WordFile | null> {
    const kept = docs.find((d) => !d.placed) ?? docs[0];
    const bytes = kept && (await here.parts.read(kept.part).catch(() => null));
    if (!bytes) return null;
    return { bytes, fileName: kept.fileName ?? "document.docx", losses: [] };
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
        ...ODT_EXTENSIONS,
      ],
    });
    const file = picked[0];
    if (!file) return;
    try {
      await place(file.name, file.bytes, undefined, into);
    } catch (err) {
      host.log.warn(`paged.doc: could not insert ${file.name}: ${String(err)}`);
      const message = t(OUTLINE.notInserted, { name: file.name });
      into.store.setNotice({ severity: "error", message });
      if (into.stays()) host.shell.openPanel(PANEL_ID);
    }
  }

  // Doc ADR 626 — a document saved before it carried the faces its Word file
  // embeds gets them from that file.
  async function reloadEmbeddedFonts(): Promise<void> {
    const here = documentHere(host);
    const done = new Set<string>();
    for (const { carriesFonts, part } of await model.documents(here)) {
      if (carriesFonts || done.has(part)) continue;
      done.add(part);
      const bytes = await here.parts.read(part).catch(() => null);
      if (bytes)
        await giveDocumentEmbeddedFonts(here, await readEmbeddedFonts(bytes));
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

  // Doc ADR 633 — the Word file as the document of an application.
  const kind = contributeWordKind(host, {
    open: async (name, bytes, blank) =>
      (await become(name, bytes, { blank })).report,
    write: () => wordFile(host, documentHere(host)),
    firstStory: () => imported.current.last?.storyIds[0] ?? null,
    original: async () => {
      const { host: here } = target();
      return keptFile(here, await model.documents(here));
    },
    keepsOriginal: async () => (await model.documents(host)).length > 0,
  });
  disposers.push(() => kind.dispose());

  /** The stories the document's text is in, in order. */
  async function docStories(): Promise<string[]> {
    const { last } = imported.current;
    if (last && last.storyIds.length > 0) return last.storyIds;
    return model.stories().catch(() => []);
  }

  /** The headings of the document as they are now. */
  async function headings(): Promise<readonly LiveHeading[]> {
    const here = documentHere(host);
    const styles = here.document.collection<{
      selfId: string;
      name?: string | null;
      basedOn?: string | null;
    }>("paragraphStyles");
    const stories = [];
    for (const storyId of await docStories()) {
      const content = await here.document.storyContent(storyId);
      if (content) stories.push({ storyId, content });
    }
    return liveHeadings(stories, await styles);
  }

  /** Call `listener` after an edit, once it is quiet, and when another
   *  document is on screen. */
  function onDidChange(listener: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(listener, 200);
    };
    const subs = [
      host.document.onDidChange(soon),
      host.document.onDidOpen(soon),
    ];
    return () => {
      clearTimeout(timer);
      for (const sub of subs) sub.dispose();
    };
  }

  const applicationOutline = () =>
    makeHeadingsPanel(docStore, {
      read: headings,
      onDidChange,
      ...(host.supports("viewport.revealText@1")
        ? {
            reveal: ({ storyId, start, end }: LiveHeading) =>
              void host.viewport.revealText({ storyId, start, end }),
          }
        : {}),
    });
  const insertedOutline = () =>
    makeOutlinePanel(docStore, {
      insert: () => void pickAndIngest(),
      canInsert: () => host.supports("shell.pickFile@1"),
      // Direct Layout 26.01 — the folio a shown heading landed on.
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
      selectFrame: (frameId) => void host.selection.set([frameId as ElementId]),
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
    });
  disposers.push(
    host.contribute.panel({
      id: PANEL_ID,
      ...(kind.active ? applicationOutline() : insertedOutline()),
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
      import: ({ name, bytes }) => open(name, bytes),
    }).dispose,
  );
  disposers.push(
    host.contribute.importer({
      id: "media.paged.doc.importer.odt",
      title: t(FILES.odtImporter),
      extensions: [...ODT_EXTENSIONS],
      mimeTypes: [...ODT_MIME_TYPES],
      import: ({ name, bytes }) => open(name, bytes),
    }).dispose,
  );

  // Exporter: the Word file with the document's edits, or a new one.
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
    model,
    docStories,
    async isWordDocument() {
      const docs = await model.documents().catch(() => []);
      return docs.some((d) => d.frame === OPENED_FRAME);
    },
    saveDocx: () => exportDocx(),
    application: kind.active,
  });

  // ADR 323 — the object model: the placed document, its blocks, runs and
  // mail-merge fields through `host.objects`, plus the typed commands.
  // Headless (no panel, no selection, no edit context).
  const objectModel = contributeDocObjectModel({
    host,
    model,
    place,
    exportWord: async (document) => {
      const here = documentHere(host);
      const stays = documentStays(host);
      const of = await model.run<{ frame: string }>(
        "named",
        { document },
        here,
      );
      if (!stays()) throw new Error("another document is on screen now");
      return wordFile(host, here, of.frame);
    },
    wordCommand: (id) => (word ? word.run(id) : Promise.resolve(false)),
    reviewCommand: (id, args) =>
      word ? word.runReview(id, args) : Promise.resolve(undefined),
    saveAsDocx: () => exportDocx(),
    originalFile: () => kind.original(),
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
