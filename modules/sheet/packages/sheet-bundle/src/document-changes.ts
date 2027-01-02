// The document changes this session did not make, and what they provoke on
// the placed tables (sheet ADR 510 P6/P7, ADR 524, ADR 534 amendment
// 2026-12-01). Moved out of `session.ts`.
//
// A change to the document can leave a placed table showing the wrong
// window or look: a window frame resized (its box is its window), a frame
// threaded after it or unthreaded (the window fills the chain), a document
// style the mapping names made or deleted (ADR 524), a band or a style that
// leaves the table taller than its box. The checks run a debounce after the
// change, and one that finds the page behind refreshes the placements. That
// refresh JOINS THE UNDO STEP OF THE CHANGE THAT PROVOKED IT: the change's
// `appliedSeq`, named when the change is seen (engine ADR 1004). One undo
// takes back the resize and the window it re-fitted, one redo replays both.
// A join the engine refuses is handled as ADR 534 handles a write's refresh:
// refused because another step came first, it lands as a step of its own;
// refused because an undo or a redo ran since, it writes nothing. A change
// that names no step (a host without `document.mutate.amend@1`) is refreshed
// as a step of its own, as before.
//
// An undo or a redo is the history's: it put the page where the step left
// it, refreshes and all. Nothing is refreshed after one, and a refresh still
// waiting on the change before it is dropped: a write then would be a step
// of its own and clear the redo stack. The session's records follow the page
// instead (`resync`): each window frame's chain, its box and the content its
// binding says it shows, and the engine's document styles. A refresh that
// never ran before the undo is not written after the redo either; the next
// edit's refresh brings the window up to its box.

import type {
  BundleHost,
  DocumentChangeEvent,
  ElementId,
} from "@paged-media/plugin-api";

import {
  contentHash,
  parseBinding,
  type LoweredContent,
} from "../../sheet-host-model/src";

import type { SheetEngine } from "./engine";
import {
  asRecorded,
  placementWindow,
  type LoweredTableInfo,
  type TableOnPage,
} from "./lower";
import type { OwnWrites } from "./own-writes";
import { tableNow } from "./page-reads";
import type { NamedStep, RefreshSteps } from "./refresh-step";
import type { Renumbering } from "./sheet-tabs";

type Box = { widthPt: number; heightPt: number };

/** How many contents the placements keep for a resync. */
const KEPT_CONTENTS = 32;

/** The placed tables by frame (ADR 023), keeping the last contents they were
 *  given by hash: what a binding says its table shows after an undo or a
 *  redo is one of them. */
export class Placements extends Map<string, LoweredTableInfo> {
  readonly #kept = new Map<string, LoweredContent>();

  override set(frameId: string, info: LoweredTableInfo): this {
    const content = info.content;
    if (content && content !== super.get(frameId)?.content) {
      const hash = contentHash(content);
      this.#kept.delete(hash);
      this.#kept.set(hash, content);
      if (this.#kept.size > KEPT_CONTENTS) {
        const oldest = this.#kept.keys().next().value;
        if (oldest !== undefined) this.#kept.delete(oldest);
      }
    }
    return super.set(frameId, info);
  }

  /** A content a placement was given, by its {@link contentHash}. */
  shown(hash: string): LoweredContent | undefined {
    return this.#kept.get(hash);
  }

  /** The sheets have other ids; a placement of one that is gone goes. */
  renumber(to: Renumbering): void {
    for (const [frameId, info] of [...this]) {
      const sheet = to(info.sheet);
      if (sheet === null) this.delete(frameId);
      else if (sheet !== info.sheet) this.set(frameId, { ...info, sheet });
    }
  }
}

export interface DocumentChangesDeps {
  host: BundleHost;
  /** A workbook that is not the document's: nothing is followed. */
  detached: boolean;
  steps: RefreshSteps;
  /** The changes this session makes, which are not followed. */
  own: OwnWrites;
  tables: Placements;
  /** Frames refreshed even when no cell changed (their view moved). */
  viewMoved: Set<string>;
  /** Tables the document may have changed since this session wrote them. */
  unverified: Set<string>;
  engine(): SheetEngine | null;
  /** Schedule the placements' refresh into `join` (none: a step of its
   *  own). */
  refresh(join?: NamedStep): void;
  /** Make the engine's document styles the document's; `refresh` when that
   *  changed what the page shows. */
  syncDocStyles(refresh: () => void): Promise<void>;
  /** A change this session did not make (the grid's document colours, the
   *  placed shapes' presets). */
  foreign(): void;
  /** The history moved: the workbook follows the versions the bindings
   *  name. Resolves when it has. */
  historyMoved(): Promise<void>;
  /** Resolves when the refresh in flight has finished. */
  idle(): Promise<void>;
  /** What follows a change is work in the document (`holdDocument`). */
  run<T>(work: Promise<T>): Promise<T>;
  /** Window frame `frameId` has a new box (the live grid follows). */
  rewindowed(frameId: string, boxPt: Box): void;
  /** How long a burst of changes settles before the checks run. */
  debounceMs: number;
}

/** The box of a window frame, and the frames its story goes on in. */
export type WindowBoxes = Pick<LoweredTableInfo, "boxPt" | "chain">;

export interface DocumentChanges {
  /** What window frame `frameId` of `storyId` fills on the page. */
  boxesOf(frameId: string, storyId: string): Promise<WindowBoxes>;
  /** The refresh changed the rows of `frameIds`: a window that does not fit its
   *  frames gives up a row and is refreshed again, in the same step. */
  fit(frameIds: Iterable<string>): Promise<void>;
  /** The table of `placed` in frame `frameId`, for a refresh of it. */
  page(
    frameId: string,
    placed: LoweredTableInfo,
  ): TableOnPage & {
    /** The session wrote it as it was read. */
    written(): void;
  };
  /** P6 — continuation frame → the chain's head (a window frame). */
  readonly chainHeadOf: ReadonlyMap<string, string>;
  /** Run the pending checks now (the document is about to be left). */
  settle(): Promise<void>;
  /** Drop the pending checks (the placements were forgotten). */
  cancel(): void;
  /** Another document is open: nothing is known of its frames. */
  forget(): void;
  dispose(): void;
}

/** The history moved since the last change: no refresh is provoked. */
const HISTORY = Symbol("history");

const boxOf = (b: readonly number[]): Box => ({
  widthPt: b[3]! - b[1]!,
  heightPt: b[2]! - b[0]!,
});
const sameBox = (a: Box, b: Box) =>
  Math.abs(a.widthPt - b.widthPt) < 0.5 &&
  Math.abs(a.heightPt - b.heightPt) < 0.5;
const boxKey = (b: Box) => `${b.heightPt}x${b.widthPt}`;

export function followDocumentChanges(
  deps: DocumentChangesDeps,
): DocumentChanges {
  const { host, steps, tables, viewMoved, unverified } = deps;
  /** The step a provoked refresh joins: the last change seen, named (null
   *  where the host names none), or HISTORY after an undo or a redo. */
  let latest: NamedStep | null | typeof HISTORY = null;
  const chainHeadOf = new Map<string, string>();
  /** The last frame box seen per window frame (`rereadWindowBoxes`). */
  const resizedBoxes = new Map<string, string>();
  let checkTimer: ReturnType<typeof setTimeout> | null = null;
  let resyncs: Promise<void> = Promise.resolve();

  const windows = () => [...tables].filter(([, i]) => i.sizing === "window");
  const textFrame = (id: string) => ({ kind: "textFrame", id }) as ElementId;

  /** Refresh into `join`: nothing after the history moved. */
  function provoked(join: typeof latest): void {
    if (join !== HISTORY) deps.refresh(join ?? undefined);
  }

  let foreignChanges = 0;
  function foreignChange(): void {
    foreignChanges += 1;
    deps.foreign();
    for (const frameId of tables.keys()) unverified.add(frameId);
  }

  const sub = deps.detached
    ? null
    : host.document.onDidChange((e) => {
        if (e.kind === "undoApplied" || e.kind === "redoApplied") {
          latest = HISTORY;
          const followed = deps.historyMoved();
          foreignChange();
          resyncs = deps.run(
            resyncs
              .then(() => followed)
              .then(() => deps.idle())
              .then(resync)
              .catch((err) => {
                host.log.warn("document history: placements not followed", err);
              }),
          );
          return;
        }
        latest =
          steps.joins && typeof e.appliedSeq === "number"
            ? steps.name(e.appliedSeq)
            : null;
        if (e.kind === "mutationApplied") deps.own.tell(e, changed);
        else changed(e);
      });

  /** Someone else changed the document. */
  function changed(e: DocumentChangeEvent): void {
    foreignChange();
    // ADR 510 (P6) — a window frame's box is its window: a resize shows
    // what fits now. The engine names the resized frame's content box; a
    // gesture that resized without saying which (several frames, an
    // older engine) re-reads the window frames' geometry.
    if (e.reflow) rewindow(e.reflow.frameId, boxOf(e.reflow.contentBox));
    else if (e.kind === "gestureCommitted")
      void deps.run(rereadWindowBoxes(latest));
    scheduleChecks();
  }

  /** After the document settles: the document styles, the window frames'
   *  chains (a link, an unlink or a resize of a chain frame changes the
   *  window) and their fit (a band the host inserted, a style or a reflow
   *  may leave a table taller than its box). */
  function scheduleChecks(): void {
    if (checkTimer !== null) clearTimeout(checkTimer);
    checkTimer = setTimeout(() => void checkNow(), deps.debounceMs);
  }

  function checkNow(): Promise<void> {
    checkTimer = null;
    return deps.run(
      runChecks(latest).catch((err) => {
        host.log.warn("document change: placements not checked", err);
      }),
    );
  }

  async function runChecks(join: typeof latest): Promise<void> {
    // After an undo or a redo the resync follows the page instead.
    if (join === HISTORY) return;
    await deps.syncDocStyles(() => provoked(join));
    if (windows().length === 0) return;
    await rereadChains(join);
    for (const [frameId, info] of windows()) {
      if (info.content) await fitWindow(frameId, info, info.content, join);
    }
  }

  /** A window frame whose laid-out table oversets its story gives up one
   *  row of its box and refreshes again, until the engine's layout fits it:
   *  the window counts the workbook's row heights, and the engine may lay
   *  rows out taller (other faces) or add a band the host inserted above or
   *  below them. Bounded by the box: a window keeps at least one row. */
  async function fitWindow(
    frameId: string,
    info: LoweredTableInfo,
    shown: LoweredContent,
    join: typeof latest,
  ): Promise<void> {
    if (info.sizing !== "window" || !info.boxPt) return;
    // A refresh is owed: it is looked at when that has written (`fit`).
    if (viewMoved.has(frameId)) return;
    let overset = false;
    try {
      overset = (await host.document.frameChain(info.storyId)).some(
        (l) => l.overflow,
      );
    } catch {
      return;
    }
    if (!overset) return;
    const rows = shown.rows;
    if (rows.length <= 1) return;
    const step = rows[rows.length - 1]!.heightPt;
    const trim = (info.windowTrimPt ?? 0) + step;
    const capacity =
      [info.boxPt, ...(info.chain?.boxes ?? [])].reduce(
        (a, b) => a + b.heightPt,
        0,
      ) - rows[0]!.heightPt;
    if (step <= 0 || trim >= capacity) return;
    tables.set(frameId, { ...info, windowTrimPt: trim });
    viewMoved.add(frameId);
    provoked(join);
  }

  /** Give window frame `frameId` a new box; refresh into the step of the
   *  change that resized it. */
  function rewindow(
    frameId: string,
    boxPt: Box,
    join: typeof latest = latest,
  ): void {
    const info = tables.get(frameId);
    if (!info || info.sizing !== "window") return;
    if (boxPt.widthPt <= 0 || boxPt.heightPt <= 0) return;
    if (info.boxPt && sameBox(info.boxPt, boxPt)) return;
    // The first resize of a placed frame starts from its fitted box, which
    // the window measured from its range did not use: still a new box. A
    // new box fits afresh (`fitWindow`).
    tables.set(frameId, { ...info, boxPt, windowTrimPt: undefined });
    deps.rewindowed(frameId, boxPt);
    viewMoved.add(frameId);
    provoked(join);
  }

  /** Re-read every window frame's box (a gesture that did not name one). */
  async function rereadWindowBoxes(join: typeof latest): Promise<void> {
    const ids = windows().map(([id]) => id);
    if (ids.length === 0) return;
    let geom: Awaited<ReturnType<typeof host.document.elementGeometry>>;
    try {
      geom = await host.document.elementGeometry(ids.map(textFrame));
    } catch {
      return;
    }
    geom.forEach((g, i) => {
      const id = ids[i];
      if (!g?.bounds || !id) return;
      const box = boxOf(g.bounds);
      const key = boxKey(box);
      // Only a frame whose box differs from the one it was RESIZED to: a
      // fitted placement's frame is taller than its range's window.
      if (!resizedBoxes.has(id) || resizedBoxes.get(id) === key) {
        resizedBoxes.set(id, key);
        return;
      }
      resizedBoxes.set(id, key);
      rewindow(id, box, join);
    });
  }

  /** The frames `storyId` goes on in after window frame `frameId`; null when
   *  that cannot be read, or the story starts in another: only its first
   *  frame owns the window. */
  async function framesAfter(
    frameId: string,
    storyId: string,
  ): Promise<string[] | null> {
    try {
      const links = await host.document.frameChain(storyId);
      const [head = frameId, ...rest] = links.map((l) => l.frameId);
      return head === frameId ? rest : null;
    } catch {
      return null;
    }
  }

  /** The boxes of `frameId` and of the frames `rest` after it; null when they
   *  cannot be read. */
  async function boxes(
    frameId: string,
    rest: string[],
  ): Promise<(WindowBoxes & { boxPt: Box }) | null> {
    try {
      const geom = await host.document.elementGeometry(
        [frameId, ...rest].map(textFrame),
      );
      const [boxPt, ...more] = geom.map((g) =>
        g ? boxOf(g.bounds) : { widthPt: 0, heightPt: 0 },
      );
      if (!boxPt) return null;
      for (const f of rest) chainHeadOf.set(f, frameId);
      return rest.length > 0
        ? { boxPt, chain: { frames: rest, boxes: more } }
        : { boxPt };
    } catch {
      return null;
    }
  }

  /** Re-read the thread of every window frame: a frame linked to more
   *  frames becomes a chain window, one unlinked goes back. */
  async function rereadChains(join: typeof latest): Promise<void> {
    for (const [frameId, info] of windows()) {
      const rest = await framesAfter(frameId, info.storyId);
      if (!rest) continue;
      const before = info.chain?.frames ?? [];
      for (const f of before) if (!rest.includes(f)) chainHeadOf.delete(f);
      if (rest.length === 0) {
        if (info.chain) {
          const { chain: _gone, chainStarts: _starts, ...single } = info;
          tables.set(frameId, single);
          viewMoved.add(frameId);
          provoked(join);
        }
        continue;
      }
      const now = await boxes(frameId, rest);
      if (!now) continue;
      const same =
        JSON.stringify(info.chain ?? null) === JSON.stringify(now.chain) &&
        JSON.stringify(info.boxPt ?? null) === JSON.stringify(now.boxPt);
      if (same) continue;
      tables.set(frameId, { ...info, ...now });
      viewMoved.add(frameId);
      provoked(join);
    }
  }

  /** After an undo or a redo: the records follow what the history left on
   *  the page, and nothing is written. */
  async function resync(): Promise<void> {
    await deps.syncDocStyles(() => {});
    const engine = deps.engine();
    if (!engine || windows().length === 0) return;
    await rereadChains(HISTORY);
    // A frame never resized (no box yet) shows its fitted range: a change
    // of its content is the content's followers' (the journal, the label).
    const ids = windows()
      .filter(([, i]) => i.boxPt)
      .map(([id]) => id);
    if (ids.length === 0) return;
    let geom: Awaited<ReturnType<typeof host.document.elementGeometry>>;
    try {
      geom = await host.document.elementGeometry(ids.map(textFrame));
    } catch {
      return;
    }
    for (const [i, frameId] of ids.entries()) {
      const b = geom[i]?.bounds;
      if (b) await follow(engine, frameId, boxOf(b));
    }
  }

  /** Window frame `frameId` as the page shows it: its box `box`, and the
   *  window and content its binding names. Pending for the next refresh
   *  only when that is not what the window at this box shows. */
  async function follow(
    engine: SheetEngine,
    frameId: string,
    box: Box,
  ): Promise<void> {
    let data: NonNullable<ReturnType<typeof parseBinding>>["data"] | undefined;
    try {
      data = parseBinding(
        await host.document.getMetadata(textFrame(frameId)),
      )?.data;
    } catch {
      return;
    }
    const info = tables.get(frameId);
    const rec = data?.table;
    if (!data || !rec || !info?.boxPt) return;
    const moved = !sameBox(info.boxPt, box);
    const hash = info.content ? contentHash(info.content) : undefined;
    if (!moved && hash === rec.hash) return;
    resizedBoxes.set(frameId, boxKey(box));
    const shown = hash === rec.hash ? info.content : tables.shown(rec.hash);
    const next: LoweredTableInfo = {
      ...info,
      boxPt: box,
      ...(moved ? { windowTrimPt: undefined } : {}),
      range: data.range,
      view: data.view,
      // A table the history brought back (a replaced one) has its own ids.
      ...(rec.storyId && rec.tableId
        ? { storyId: rec.storyId, tableId: rec.tableId }
        : {}),
      ...(shown ? { content: shown, columnWidths: [...rec.widths] } : {}),
      art: undefined,
      drawn: rec.drawn,
    };
    tables.set(frameId, next);
    if (moved) deps.rewindowed(frameId, box);
    let current = false;
    try {
      const shows = (win: ReturnType<typeof placementWindow>) =>
        !!win && contentHash(win.content) === rec.hash;
      const ask = () => placementWindow(engine, next);
      current = !!shown && shows(asRecorded(engine, ask, shows));
    } catch {
      // Unknown: the next refresh lowers the window afresh.
    }
    if (current) viewMoved.delete(frameId);
    else viewMoved.add(frameId);
  }

  return {
    page(frameId, { storyId, tableId }) {
      let read = foreignChanges;
      return {
        changes: () => foreignChanges,
        changed: () => unverified.has(frameId),
        read() {
          read = foreignChanges;
          return tableNow(host, storyId, tableId);
        },
        written() {
          if (read === foreignChanges) unverified.delete(frameId);
        },
      };
    },
    chainHeadOf,
    async boxesOf(frameId, storyId) {
      const rest = await framesAfter(frameId, storyId);
      const now = await boxes(frameId, rest ?? []);
      return now && now.boxPt.widthPt > 0 && now.boxPt.heightPt > 0 ? now : {};
    },
    async fit(frameIds) {
      for (const frameId of frameIds) {
        const info = tables.get(frameId);
        if (info?.content && latest !== HISTORY)
          await fitWindow(frameId, info, info.content, latest);
      }
    },
    async settle() {
      if (checkTimer === null) return;
      clearTimeout(checkTimer);
      await checkNow();
    },
    cancel() {
      if (checkTimer !== null) clearTimeout(checkTimer);
      checkTimer = null;
    },
    forget() {
      latest = null;
      chainHeadOf.clear();
      resizedBoxes.clear();
    },
    dispose() {
      sub?.dispose();
      if (checkTimer !== null) clearTimeout(checkTimer);
      checkTimer = null;
    },
  };
}
