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

// The pages made of a template (data ADR 574). They are made in a copy of the
// document that is never shown (`host.documents.withCopy`), by the module's
// own merge, catalogue and placement, so the template has no step, no mark and
// no change of it. The copy stays open while its pages are looked at, and can
// be filled again: what a filling wrote is taken back first.

import type {
  BundleHost,
  Mutation,
  PageId,
  RenderedPage,
} from "@paged-media/plugin-api";

import { DATA_LABEL_KEY } from "../../../data-host-model/src";
import { labelKey } from "../doc-label";
import { errText } from "../err-text";
import { labelledElements } from "../labels";
import { mergeRecords, type RecordsPerPage } from "../merge";
import { createSession, type DataSourceSession } from "../session";

export interface PagesLayout {
  recordsPerPage: RecordsPerPage;
  removeBlankLines: boolean;
}

/** What the copy is filled from: read before it is made. */
export interface Filling {
  /** The page the records repeat; null: the template has no field. */
  page: string | null;
  query: string | null;
  /** The records of the query as a merge reads them. */
  records: unknown;
  /** Bindings of the session that are not fields in the text: they are
   *  placed once, with the data as it is. */
  placed: boolean;
  /** Fields of the template itself are bound: its page is a catalogue's. */
  catalogue: boolean;
  /** Names the merge. */
  mergeId: string;
}

export interface MadePage {
  id: PageId;
  /** Width and height, pt. */
  sizePt: readonly [number, number];
}

export interface MadePages {
  /** Every page to hand out, in order. */
  pages: MadePage[];
  /** The page each record is on, as an index into `pages`; null where the
   *  pages are not made one record after the other. */
  pageOfRecord: number[] | null;
  /** Records whose text does not fit its frame, counted from 0. */
  overset: number[];
  /** Fields no column fills, which stayed empty. */
  unfilled: string[];
  /** What else the module had to say of it. */
  notes: string[];
}

export interface TemplateCopy {
  /** Fill it with every record, or with one alone (counted from 0). */
  fill(layout: PagesLayout, only?: number): Promise<MadePages>;
  picture(page: PageId, widthPx: number): Promise<RenderedPage | null>;
  /** The pages as a project of their own, without the data they are made
   *  of. */
  project(): Promise<Uint8Array>;
  pdf(): Promise<Uint8Array>;
  close(): void;
}

/** A record set in the engine's two shapes, cut to its record `at`. */
export function oneRecord(records: unknown, at: number): unknown {
  const set = records as {
    rows?: unknown[];
    columns?: unknown[][];
    row_count?: number;
  };
  if (Array.isArray(set.rows))
    return { ...set, rows: set.rows.slice(at, at + 1) };
  if (Array.isArray(set.columns))
    return {
      ...set,
      columns: set.columns.map((column) => column.slice(at, at + 1)),
      row_count: 1,
    };
  return records;
}

const pagesOf = async (host: BundleHost): Promise<MadePage[]> =>
  (
    await host.document.collection<{
      selfId: PageId;
      sizePt: [number, number];
    }>("pages")
  ).map(({ selfId, sizePt }) => ({ id: selfId, sizePt }));

/** Where the pages `ids` are in `pages`. */
const placesOf = (pages: readonly MadePage[], ids: readonly string[]) =>
  ids.map((id) => pages.findIndex((page) => page.id === id));

/** Take the module's own notes out of the pages: the records, the queries and
 *  what was bound to what. What they made stays. */
async function forgetData(copy: BundleHost): Promise<void> {
  const tree = await copy.document.tree();
  const ops = labelledElements(tree as never)
    .filter(({ label }) => label !== null)
    .map(({ element }) => ({
      op: "setPluginMetadata",
      args: { elementId: element, key: DATA_LABEL_KEY, value: null },
    }));
  const all = {
    op: "batch",
    args: {
      ops: [
        ...ops,
        {
          op: "setDocumentMetadata",
          args: { key: labelKey(copy), value: null },
        },
      ],
    },
  } as Mutation;
  const done = await copy.document.mutate(all);
  if (!done.applied) throw new Error(errText(done.error));
  for (const path of await copy.parts.list("")) await copy.parts.delete(path);
}

/** Place what the template's session binds, once, with the data as it is:
 *  a session of its own on the copy, which reads what the template holds. */
async function place(
  copy: BundleHost,
  own: DataSourceSession,
  { catalogue }: Filling,
  today: number,
): Promise<{ session: DataSourceSession; notes: string[] }> {
  const session = createSession(copy, today);
  try {
    return { session, notes: await placed(session, own, catalogue) };
  } catch (err) {
    session.dispose();
    throw err;
  }
}

/** What went wrong while `session` placed what it binds. */
async function placed(
  session: DataSourceSession,
  own: DataSourceSession,
  catalogue: boolean,
): Promise<string[]> {
  await session.restore();
  await session.whenRestored();
  // What was fetched for the template is fetched for its copy: the person
  // agreed to the origin already.
  for (const remote of own.getState().remote)
    if (remote.status === "loaded") await session.loadRemoteSource(remote.name);
  const before = session.getState().diagnostics.length;
  await session.refreshData();
  if (!catalogue || session.getState().bindings.length > 0)
    await session.lowerAll();
  return session
    .getState()
    .diagnostics.slice(before)
    .filter((d) => d.level !== "info")
    .map((d) => d.message);
}

/** The work on the copy; `closed` resolves when it may go. */
async function begin(
  copy: BundleHost,
  own: DataSourceSession,
  filling: Filling,
  today: number,
  close: () => void,
): Promise<TemplateCopy> {
  const second =
    filling.placed || filling.catalogue
      ? await place(copy, own, filling, today)
      : null;
  const said = second?.notes ?? [];
  const steps = async () => (await copy.document.undoLog()).undoLen;
  const base = await steps();

  async function takeBack(): Promise<void> {
    for (let left = (await steps()) - base; left > 0; left -= 1)
      await copy.document.undo();
  }

  async function merged(
    { recordsPerPage, removeBlankLines }: PagesLayout,
    only?: number,
  ): Promise<MadePages> {
    const made = await mergeRecords(
      copy,
      only === undefined ? filling.records : oneRecord(filling.records, only),
      {
        template: "consume",
        recordsPerPage:
          only === undefined ? recordsPerPage : { mode: "single" },
        removeBlankLines,
        pageId: filling.page!,
        mergeId: filling.mergeId,
        dataQuery: filling.query ?? undefined,
      },
    );
    if (!made.ok) throw new Error(made.diagnostics.join(" "));
    const pages = await pagesOf(copy);
    const at = placesOf(pages, made.pages);
    const alone = only !== undefined;
    const unfilled = made.plan?.missingFields ?? [];
    // The engine says it in a sentence of its own too.
    const names = unfilled.join(", ");
    const more = made.diagnostics.filter((d) => !names || !d.includes(names));
    return {
      pages: alone ? at.flatMap((place) => pages[place] ?? []) : pages,
      pageOfRecord: alone ? null : made.records.map((r) => at[r.page]!),
      overset: made.overset,
      unfilled,
      notes: [...said, ...more],
    };
  }

  async function catalogued(only?: number): Promise<MadePages> {
    const made = await second!.session.runCatalogue();
    if (!made.ok) throw new Error(made.message);
    const pages = await pagesOf(copy);
    const notes = [
      ...said,
      ...made.problems.map((p) => `${p.instance}, ${p.field}: ${p.problem}`),
    ];
    const at = placesOf(pages, made.pages);
    const shown = only === undefined ? undefined : pages[at[only]!];
    const rest = { overset: [], unfilled: [], notes };
    if (shown) return { pages: [shown], pageOfRecord: null, ...rest };
    const each = made.instances === made.records;
    return { pages, pageOfRecord: each ? at : null, ...rest };
  }

  let gone = false;
  return {
    async fill(layout, only) {
      await takeBack();
      if (filling.page !== null) return merged(layout, only);
      if (filling.catalogue) return catalogued(only);
      return {
        pages: await pagesOf(copy),
        pageOfRecord: null,
        overset: [],
        unfilled: [],
        notes: [...said],
      };
    },
    picture: (page, widthPx) => copy.render.snapshot(page, { widthPx }),
    async project() {
      await forgetData(copy);
      return copy.documents.exportPaged();
    },
    async pdf() {
      return (await copy.documents.exportPdf({})).bytes;
    },
    close() {
      if (gone) return;
      gone = true;
      second?.session.dispose();
      close();
    },
  };
}

/** A copy of the template to fill. It is open until it is closed. */
export function openCopy(
  host: BundleHost,
  session: DataSourceSession,
  filling: Filling,
  today: number,
): Promise<TemplateCopy> {
  return new Promise<TemplateCopy>((opened, failed) => {
    const work = host.documents.withCopy(
      (copy) =>
        new Promise<void>((close, refuse) => {
          begin(copy, session, filling, today, close).then(opened, refuse);
        }),
    );
    work.catch(failed);
  });
}
