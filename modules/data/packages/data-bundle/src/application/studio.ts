// Data Merge (campaign Wave 5; engine ADR 1350). The merge is the engine's:
// `doc.dataMerge({ records }, options)` on paged's object model (`host.model`,
// one `paged.*` run) reads the record TEMPLATE off its page, lays the records
// out with paged.data's planner (InDesign's Single / Multiple Record layout,
// verified against the recordings in conformance/indesign-merge), writes the
// pages, frames, text, formatting, images and labels as ONE batch (one undo
// step) and measures every merged text for overset. The command line
// (`paged data merge`), scripts and the servers merge through the same
// function (`paged-merge`), so there is one implementation.
//
// What stays here: handing the engine the query's records (data-js's
// `merge_records`) and the session's choices (the template page, the image
// placeholders, the labels and the mutations that clear an earlier run of the
// merge), and turning the engine's report into this bundle's `MergeResult`.
// The measure of placed text (data ADR 564: `storyFont`, `storyFaces`,
// `measureWords`) is the issues lane's, beside it.

// The state of an application of data templates (data ADR 574), and what a
// person does in it: choose the data, say which column fills a field, look at
// a record, make the pages, hand them out. The template and its data are the
// open document's (the session's); the pages are in a copy of it (copy.ts).

import type {
  BundleHost,
  ElementId,
  MutationInput,
  PageId,
  RenderedPage,
} from "@paged-media/plugin-api";
import { documentStays } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import { sampleCsv } from "../drop-place";
import { errText } from "../err-text";
import { frameStory } from "../lower";
import { storyText, textOffsetLength, type RecordsPerPage } from "../merge";
import { IMPORT_ACCEPT } from "../query/import";
import type { DataSourceSession, SessionState } from "../session";
import {
  openCopy,
  type Filling,
  type MadePages,
  type PagesLayout,
  type TemplateCopy,
} from "./copy";
import {
  matchFields,
  readRecordsSql,
  RECORDS,
  recordsSql,
  type FilledFrom,
} from "./records";
import { readTemplate, type FirstPage, type TemplatePage } from "./template";

export const STEPS = ["data", "bindings", "preview", "generate"] as const;
export type Step = (typeof STEPS)[number];

export const START_VIEW = "media.paged.data.view.start";
export const PAGES_VIEW = "media.paged.data.view.pages";

const M = defineMessages("data.studio", {
  dataStep: "Change the data",
  columnStep: "Choose the column of a field",
  fieldStep: "Insert a data field",
  noData: "Choose the data first.",
  noRecords: "The data has no records.",
  nothingToFill:
    "The template has no fields. Add one under Bindings, then generate the pages.",
  noCaret: "Put the caret in a text of the template, or select a text frame.",
  sampleFile: "sample-products.csv",
  notKept:
    "The data could not be put into the template. Save the template to try again.",
  saving: "Save the pages",
  exporting: "Export the pages as PDF",
  savedPages:
    "The pages are a project of their own. The template is unchanged.",
  untitled: "Untitled",
  pagesOf: "{name} pages",
});

/** The records the pages are made of. */
export interface Records {
  query: string;
  /** The source, and which columns fill fields of other names; null for a
   *  query somebody wrote. */
  from: { source: string; filled: FilledFrom } | null;
  columns: string[];
  /** The first rows, as they are shown. */
  rows: (string | null)[][];
  total: number;
  /** Why the query gives nothing. */
  problem: string | null;
  /** The file the source came from, where it came from one. */
  file: { fileName: string; sheet?: string; sheets?: string[] } | null;
}

/** Pages on show. */
export interface Shown extends MadePages {
  /** Names this making: a picture of another one is not of it. */
  key: number;
  /** The records they were made of; 0 where none repeat a page. */
  records: number;
  picture(page: PageId, widthPx: number): Promise<RenderedPage | null>;
}

export interface StudioState {
  /** A template is open, and what it keeps of its data is read. */
  open: boolean;
  /** Its data is still to be chosen: the start stands in the centre. */
  starting: boolean;
  step: Step;
  /** The name of the template's file; "" while it has none. */
  name: string;
  /** The template's first page. */
  first: FirstPage | null;
  /** The pages with fields. */
  pages: readonly TemplatePage[];
  /** Bindings that are no field in the text, and bound template fields. */
  placed: number;
  catalogue: number;
  records: Records | null;
  recordsPerPage: RecordsPerPage;
  removeBlankLines: boolean;
  /** The record looked at, counted from 0, and its values. */
  record: number;
  preview: Shown | null;
  output: Shown | null;
  /** The template or its data changed after the pages were made. */
  stale: boolean;
  working: Step | null;
  /** What went wrong last, in the person's words. */
  problem: string | null;
}

export interface Studio {
  get(): StudioState;
  subscribe(listener: () => void): () => void;
  /** A template came on screen, from the file `name` ("": from none), or
   *  went. */
  opened(name: string): Promise<void>;
  closed(): void;
  /** The template was saved as `name`. */
  named(name: string): void;
  /** What a file of the pages is called, without its extension. */
  pagesName(): string;
  go(step: Step): void;
  /** Ask for a file and read it as the template's data. */
  chooseFile(): Promise<void>;
  takeSample(): Promise<void>;
  takeSheet(sheet: string): Promise<void>;
  fillFrom(field: string, column: string | null): Promise<void>;
  insertField(column: string, picture: boolean): Promise<void>;
  layOut(next: Partial<PagesLayout>): void;
  look(record: number): void;
  generate(): Promise<boolean>;
  /** The pages as they are made, or made now. */
  savePages(): Promise<void>;
  exportPdf(): Promise<void>;
  pdf(): Promise<Uint8Array>;
  /** What is not in the document yet goes in. */
  settle(): Promise<void>;
  dispose(): void;
}

const CLOSED: Omit<StudioState, "step"> = {
  open: false,
  starting: false,
  name: "",
  first: null,
  pages: [],
  placed: 0,
  catalogue: 0,
  records: null,
  recordsPerPage: { mode: "single" },
  removeBlankLines: false,
  record: 0,
  preview: null,
  output: null,
  stale: false,
  working: null,
  problem: null,
};

/** After a change, before the template or the data is read again, ms. */
const READ_MS = 200;
/** Rows shown of the data. */
const ROWS = 50;

/** What a change of the session has to touch for the records to be read
 *  again. */
const dataKey = (session: DataSourceSession, s: SessionState) =>
  JSON.stringify([
    s.sources,
    s.files,
    s.persistence.hash,
    session.listQueries(),
    session.outputQuery?.() ?? null,
    s.remote.map((r) => [r.name, r.status, r.contentKey]),
  ]);

/** What the application gives its studio. */
export interface StudioParts {
  /** The day `TODAY()` answers in a copy. */
  today: number;
  /** Show a view in the centre; null: the template. */
  show(view: string | null): void;
}

export function createStudio(
  host: BundleHost,
  session: DataSourceSession,
  { today, show }: StudioParts,
): Studio {
  let state: StudioState = { ...CLOSED, step: "data" };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<StudioState>) => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };

  /** Grows with each document on screen: what was asked for the last one
   *  says nothing of this one. */
  let era = 0;
  /** Grows with every change of the document, a change of its data too. */
  let changes = 0;
  let layoutChosen = false;
  let made = 0;
  let committed: string | null = null;
  let readAs = "";
  let readTimer: ReturnType<typeof setTimeout> | null = null;

  const copies: {
    preview: { copy: TemplateCopy; at: number } | null;
    output: TemplateCopy | null;
  } = { preview: null, output: null };
  const drop = (which: "preview" | "output") => {
    if (which === "preview") copies.preview?.copy.close();
    else copies.output?.close();
    copies[which] = null;
  };

  // ── reading ───────────────────────────────────────────────────────

  async function readPages(): Promise<void> {
    const mine = era;
    const { first, pages } = await readTemplate(host);
    if (mine !== era) return;
    const placed = session.listBindings().length;
    const catalogue = session.templateFieldBindings().length;
    set({
      first,
      pages,
      placed,
      catalogue,
      ...(layoutChosen || !pages[0]
        ? {}
        : {
            recordsPerPage:
              pages[0].perPage > 1
                ? { mode: "multiple", arrange: "rows" }
                : { mode: "single" },
          }),
    });
  }

  async function readRecords(): Promise<void> {
    const mine = era;
    const query = session.outputQuery?.() ?? null;
    const sql = session.listQueries().find((q) => q.id === query)?.sql;
    if (query === null || sql === undefined) {
      set({ records: null });
      return;
    }
    const read = await session.previewQuery(sql, ROWS);
    if (mine !== era) return;
    const from = readRecordsSql(sql);
    // The columns of the source come first, the fields they fill after.
    const own = read.columns.length - Object.keys(from?.filled ?? {}).length;
    const total = read.total ?? 0;
    set({
      records: {
        query,
        from,
        columns: read.columns.slice(0, own).map((c) => c.name),
        rows: read.rows.map((row) => row.slice(0, own)),
        total,
        problem: read.diagnostic?.message ?? null,
        file:
          session.getState().files.find((f) => f.source === from?.source) ??
          null,
      },
      record: Math.min(state.record, Math.max(0, total - 1)),
    });
  }

  async function readAll(force = false): Promise<void> {
    if (readTimer) clearTimeout(readTimer);
    readTimer = null;
    if (!state.open) return;
    const key = dataKey(session, session.getState());
    if (force || key !== readAs) {
      readAs = key;
      await readRecords();
    }
    await readPages();
  }

  const readSoon = () => {
    if (readTimer) clearTimeout(readTimer);
    readTimer = setTimeout(() => void readAll(), READ_MS);
  };

  // ── the data is the document's ────────────────────────────────────

  /** The session writes its data and says in its state whether it could. */
  function written(): void {
    if (session.getState().persistence.status === "pending")
      throw new Error(t(M.notKept));
  }

  let keeping: Promise<void> = Promise.resolve();
  let keeps = 0;
  /** What changed in the data is a step of the document, one at a time.
   *  Rejects when it is none: it is still to be kept then, by the next
   *  change or the next save. */
  function keep(label: string): Promise<void> {
    keeps += 1;
    const done = keeping.then(async () => {
      const version = await session.keepAsStep(label);
      written();
      committed = version;
    });
    keeping = done.then(
      () => {
        keeps -= 1;
        keepChanged();
      },
      () => void (keeps -= 1),
    );
    return done;
  }

  /** Do `work`; what goes wrong is told in the panel. */
  async function attempt(work: () => Promise<void>): Promise<void> {
    const mine = era;
    try {
      await work();
    } catch (err) {
      if (mine === era) set({ problem: errText(err) });
    }
  }

  /** What another part of the module changed in the data. */
  function keepChanged(): void {
    const { status, hash } = session.getState().persistence;
    if (
      keeps === 0 &&
      status === "saved" &&
      hash !== null &&
      hash !== committed
    )
      void attempt(() => keep(t(M.dataStep)));
  }

  let offs: { dispose(): void }[] | null = null;
  /** From the first template on; a publication is not watched. */
  const watch = () => [
    host.document.onDidChange(() => {
      changes += 1;
      if (!state.open) return;
      if (state.output && !state.stale) set({ stale: true });
      readSoon();
    }),
    session.onDidChange(() => {
      if (!state.open) return;
      keepChanged();
      if (dataKey(session, session.getState()) !== readAs) readSoon();
    }),
  ];

  /** The query the pages are made of, over `source`. */
  async function readFrom(source: string): Promise<void> {
    const { columns } = await session.previewQuery(
      `SELECT * FROM ${source}`,
      0,
    );
    const names = columns.map((c) => c.name);
    const fields = state.pages.flatMap((p) => p.fields.map((f) => f.name));
    const id = session.outputQuery?.() ?? null;
    const now = session.listQueries().find((q) => q.id === id);
    const was = now ? readRecordsSql(now.sql) : null;
    // A query somebody wrote reads the new data as it is.
    if (!now || was) {
      const sql = recordsSql(source, matchFields(fields, names, was?.filled));
      if (sql !== now?.sql)
        session.addQuery(now?.id ?? RECORDS, sql, "recordStream");
      session.setOutput?.(now?.id ?? RECORDS);
    }
    await session.refreshData();
  }

  async function takeData(
    name: string,
    bytes: Uint8Array,
    sheet?: string,
  ): Promise<void> {
    const mine = era;
    const begins = state.records === null;
    set({ problem: null, working: "data" });
    try {
      const source =
        state.records?.from?.source ?? session.getState().sources[0];
      const read = await session.importFile(name, bytes, {
        ...(source ? { name: source } : {}),
        ...(sheet ? { sheet } : {}),
      });
      if (mine !== era) return;
      if (read.error) throw new Error(read.error);
      await readPages();
      await readFrom(read.source);
      if (mine !== era) return;
      await keep(t(M.dataStep));
      await readAll(true);
      if (begins && !state.records?.problem) go("bindings");
    } catch (err) {
      if (mine === era) set({ problem: errText(err) });
    } finally {
      if (mine === era) set({ working: null });
    }
  }

  // ── pages ─────────────────────────────────────────────────────────

  /** What the pages are filled from, as the template stands. */
  async function filling(): Promise<Filling> {
    const page = state.pages[0] ?? null;
    const query = state.records?.query ?? null;
    if (query === null) throw new Error(t(M.noData));
    if (state.records!.problem) throw new Error(state.records!.problem);
    if (state.records!.total === 0) throw new Error(t(M.noRecords));
    if (!page && state.placed === 0 && state.catalogue === 0)
      throw new Error(t(M.nothingToFill));
    const { records } = page
      ? await session.recordsToMerge!(query)
      : { records: null };
    return {
      page: page?.id ?? null,
      query,
      records,
      placed: state.placed > 0,
      catalogue: !page && state.catalogue > 0,
      mergeId: `pages-${query}`,
    };
  }

  const layout = (): PagesLayout => ({
    recordsPerPage: state.recordsPerPage,
    removeBlankLines: state.removeBlankLines,
  });

  const shownOf = (copy: TemplateCopy, pages: MadePages): Shown => ({
    ...pages,
    key: (made += 1),
    records: pages.pageOfRecord?.length ?? 0,
    picture: (page, width) => copy.picture(page, width),
  });

  /** What is not in the document yet goes in, and what is there is read.
   *  Rejects when something could not be put in. */
  async function settle(): Promise<void> {
    if (!state.open) return;
    await session.flushPersist();
    if (session.getState().persistence.status === "pending") {
      // What was defined before the data's engine was up is written by it.
      await session.refreshData();
      await session.flushPersist();
    }
    written();
    const { hash } = session.getState().persistence;
    if (hash !== null && hash !== committed) await keep(t(M.dataStep));
    await readAll();
  }

  let looking: Promise<void> = Promise.resolve();
  let wanted = 0;
  /** Draw the record looked at. The last one asked for is the one shown. */
  function preview(): void {
    const mine = era;
    const ask = (wanted += 1);
    const outdated = () => mine !== era || ask !== wanted;
    set({ working: "preview", problem: null });
    looking = looking.then(async () => {
      if (outdated()) return;
      try {
        await settle();
        if (copies.preview && copies.preview.at !== changes) drop("preview");
        if (!copies.preview) {
          const at = changes;
          const copy = await openCopy(host, session, await filling(), today);
          if (mine !== era) return copy.close();
          copies.preview = { copy, at };
        }
        const { copy } = copies.preview;
        const pages = await copy.fill(layout(), state.record);
        if (!outdated()) set({ preview: shownOf(copy, pages) });
      } catch (err) {
        if (mine !== era) return;
        drop("preview");
        set({ preview: null, problem: errText(err) });
      } finally {
        if (!outdated()) set({ working: null });
      }
    });
  }

  async function generate(): Promise<boolean> {
    const mine = era;
    if (state.step !== "generate") go("generate");
    set({ working: "generate", problem: null });
    try {
      await settle();
      const at = changes;
      const copy = await openCopy(host, session, await filling(), today);
      try {
        const pages = await copy.fill(layout());
        if (mine !== era) {
          copy.close();
          return false;
        }
        drop("output");
        copies.output = copy;
        set({ output: shownOf(copy, pages), stale: at !== changes });
        return true;
      } catch (err) {
        copy.close();
        throw err;
      }
    } catch (err) {
      // The pages made before stay, and are not taken for these.
      if (mine === era)
        set({ problem: errText(err), stale: state.output !== null });
      return false;
    } finally {
      if (mine === era) set({ working: null });
    }
  }

  /** The pages as they are now: those made already, or new ones. */
  async function current(): Promise<TemplateCopy | null> {
    await settle();
    if (!copies.output || state.stale) if (!(await generate())) return null;
    return copies.output;
  }

  const pagesName = () => t(M.pagesOf, { name: state.name || t(M.untitled) });

  async function deliver(
    action: string,
    extension: string,
    bytesOf: (copy: TemplateCopy) => Promise<Uint8Array>,
    note?: string,
  ): Promise<void> {
    try {
      const copy = await current();
      if (!copy) {
        host.notify({
          action,
          outcome: "recoverable-failure",
          reason: state.problem ?? t(M.noData),
          documentChanged: false,
        });
        return;
      }
      const saved = await host.shell.saveFile({
        suggestedName: `${pagesName()}${extension}`,
        bytes: await bytesOf(copy),
      });
      if (saved && note)
        host.notify({
          action,
          outcome: "success",
          title: note,
          documentChanged: false,
        });
    } catch (err) {
      host.notify({
        action,
        outcome: "recoverable-failure",
        reason: errText(err),
        documentChanged: false,
      });
    }
  }

  // ── where the person is ───────────────────────────────────────────

  function go(step: Step): void {
    set({ step, starting: false, problem: null });
    const pages = step === "preview" || step === "generate";
    show(pages && state.open ? PAGES_VIEW : null);
    if (step === "preview" && state.open) preview();
  }

  function forget(): void {
    era += 1;
    if (readTimer) clearTimeout(readTimer);
    readTimer = null;
    drop("preview");
    drop("output");
    layoutChosen = false;
    readAs = "";
  }

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async opened(name) {
      offs ??= watch();
      forget();
      const mine = era;
      set({ ...CLOSED, step: "data", name });
      await session.whenRestored();
      if (mine !== era) return;
      committed = session.getState().persistence.hash;
      set({ open: true });
      await readAll(true);
      if (mine !== era) return;
      if (session.getState().sources.length > 0) return go("bindings");
      set({ starting: true });
      show(START_VIEW);
    },
    named: (name) => set({ name }),
    pagesName,
    closed() {
      forget();
      set({ ...CLOSED, step: "data" });
      show(null);
    },
    go,

    async chooseFile() {
      const stays = documentStays(host);
      const [picked] = await host.shell.pickFile({
        accept: [...IMPORT_ACCEPT],
      });
      if (picked && stays()) await takeData(picked.name, picked.bytes);
    },
    takeSample: () =>
      takeData(t(M.sampleFile), new TextEncoder().encode(sampleCsv())),
    takeSheet: (sheet) =>
      attempt(async () => {
        const source = state.records?.from?.source;
        if (!source) return;
        const read = await session.selectSheet(source, sheet);
        if (read.error) throw new Error(read.error);
        await readFrom(source);
        await keep(t(M.dataStep));
        await readAll(true);
      }),

    fillFrom: (field, column) =>
      attempt(async () => {
        const { records } = state;
        if (!records?.from) return;
        const filled = { ...records.from.filled };
        if (column === null) delete filled[field];
        else filled[field] = column;
        session.addQuery(
          records.query,
          recordsSql(records.from.source, filled),
          "recordStream",
        );
        await session.refreshData();
        await keep(t(M.columnStep));
        await readAll(true);
      }),

    insertField: (column, picture) =>
      attempt(async () => {
        const text = picture ? `<<@${column}>>` : `<<${column}>>`;
        const caret = host.text.caret();
        let at = caret && { storyId: caret.storyId, offset: caret.offset };
        if (!at) {
          const frame = host.selection
            .get()
            .find((id: ElementId) => id.kind === "textFrame");
          const storyId = frame && (await frameStory(host, String(frame.id)));
          const content =
            storyId && (await host.document.storyContent(storyId));
          if (content)
            at = {
              storyId,
              offset: textOffsetLength(storyText(content)),
            };
        }
        if (!at) throw new Error(t(M.noCaret));
        const written = await host.document.mutate(
          { op: "insertText", args: { ...at, text } } as MutationInput,
          { label: t(M.fieldStep) },
        );
        set({ problem: written.applied ? null : errText(written.error) });
      }),

    layOut(next) {
      if (next.recordsPerPage) layoutChosen = true;
      set({ ...next, ...(state.output ? { stale: true } : {}) });
    },
    look(record) {
      const last = Math.max(0, (state.records?.total ?? 0) - 1);
      set({ record: Math.min(Math.max(0, Math.round(record)), last) });
      preview();
    },
    generate,
    savePages: () =>
      deliver(t(M.saving), ".paged", (copy) => copy.project(), t(M.savedPages)),
    exportPdf: () => deliver(t(M.exporting), ".pdf", (copy) => copy.pdf()),
    async pdf() {
      const copy = await current();
      if (!copy) throw new Error(state.problem ?? t(M.noData));
      return copy.pdf();
    },
    settle,
    dispose() {
      forget();
      for (const off of offs ?? []) off.dispose();
      listeners.clear();
    },
  };
}
