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

// The record preview of the data layout's bar (Direct Layout 09.66): the
// query the output reads, the record shown, and what that record does to
// the page. Browsing moves only the preview: each record is tried on a copy
// of the document (`newlyOversetAt`, `pictureAt`, PM-0023), so the
// document, its history and the query's records stay as they are. One store
// per activation.

import { hostHere } from "@paged-media/helpers";
import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import type { QueryResultRef } from "../result-ref";
import type { DataSourceSession } from "../session";

/** How wide the preview's page is drawn, in pixels. */
const PICTURE_WIDTH = 480;

export interface RecordViewState {
  /** The query the output reads (null: none defined). */
  query: string | null;
  /** The source it reads, where its SQL names one of the session's. */
  source: string | null;
  /** The record shown, 0-based. */
  record: number;
  /** The records the query selects. */
  total: number;
  /** The records of its source, where they could be counted. */
  all: number | null;
  /** The preview is shown (false: the template). */
  showing: boolean;
  picture: { record: number; url: string } | null;
  /** The page could not be drawn with the record. */
  pictureFailed: boolean;
  /** The stories `record` newly leaves overset (null: not tried). */
  overset: string[] | null;
  busy: boolean;
  /** What the last Next issue found, when it found nothing. */
  note: "noMoreIssues" | null;
  /** Data ADR 572: the records browsed (the records in use, else the
   *  query's current ones), the key of the record shown, and, once the
   *  records changed under the reference, the revisions: nothing is tried
   *  then. */
  ref: QueryResultRef | null;
  key: string | null;
  stale: { was: number; now: number } | null;
}

const EMPTY: RecordViewState = {
  query: null,
  source: null,
  record: 0,
  total: 0,
  all: null,
  showing: false,
  picture: null,
  pictureFailed: false,
  overset: null,
  busy: false,
  note: null,
  ref: null,
  key: null,
  stale: null,
};

/** The source a query reads: the first of `sources` its SQL names after
 *  FROM or JOIN, else the only source there is. */
export function sourceOfQuery(
  sql: string | null,
  sources: readonly string[],
): string | null {
  if (sql !== null) {
    for (const m of sql.matchAll(/\b(?:FROM|JOIN)\s+"?([A-Za-z0-9_.-]+)"?/gi)) {
      const name = m[1]!;
      const found = sources.find((s) => s.toLowerCase() === name.toLowerCase());
      if (found) return found;
    }
  }
  return sources.length === 1 ? sources[0]! : null;
}

export interface RecordView {
  get(): RecordViewState;
  subscribe(listener: () => void): () => void;
  /** Read the output query, its records and the record shown again. */
  sync(): Promise<void>;
  /** Show record `record` (clamped); tries it on a copy. */
  go(record: number): Promise<void>;
  step(delta: number): Promise<void>;
  /** Show the preview of the current record. */
  show(): Promise<void>;
  /** Go to the next record (wrapping) that leaves text overset. */
  nextIssue(): Promise<void>;
  /** Select the frame the current record's text does not fit. */
  inspect(): Promise<boolean>;
  /** Back to the template: the preview goes, the document never changed. */
  template(): void;
  dispose(): void;
}

export function createRecordView(
  host: BundleHost,
  session: DataSourceSession,
): RecordView {
  let state = EMPTY;
  const listeners = new Set<() => void>();
  // A picture or a check begun in one document is nothing in the next, whose
  // query and record may have the same names.
  let visit = 0;
  const writer = () => {
    const at = visit;
    return (patch: Partial<RecordViewState>) => {
      if (at !== visit) return;
      state = { ...state, ...patch };
      for (const l of [...listeners]) l();
    };
  };
  const opened = host.document.onDidOpen(() => {
    visit += 1;
    writer()(EMPTY);
  });

  /** Whether the records browsed are still the ones the reference names;
   *  says so when they are not. */
  async function current(): Promise<boolean> {
    const set = writer();
    const { ref } = state;
    if (!ref || !session.refStatus) return true;
    const now = await session.refStatus(ref);
    if (now.status === "current") return true;
    set({
      stale: {
        was: ref.revision,
        now: now.status === "stale" ? now.revision : 0,
      },
      busy: false,
    });
    return false;
  }

  async function tryRecord(record: number): Promise<void> {
    const set = writer();
    const at = visit;
    if (!(await current()) || at !== visit) return;
    const overset = await session.newlyOversetAt(record);
    if (at !== visit || state.record !== record) return;
    set({ overset });
    if (!state.showing) return;
    const drawn = await session.pictureAt(record, PICTURE_WIDTH);
    if (state.record !== record || !state.showing) return;
    set({
      picture: drawn ? { record, url: drawn.url } : null,
      pictureFailed: drawn === null,
      ...(drawn ? { overset: drawn.overset } : {}),
    });
  }

  const view: RecordView = {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    async sync() {
      const set = writer();
      const st = session.getState();
      const query = session.outputQuery?.() ?? st.queries[0] ?? null;
      if (query === null) {
        set({ ...EMPTY });
        return;
      }
      const sql =
        session.listQueries().find((d) => d.id === query)?.sql ?? null;
      const source = sourceOfQuery(sql, st.sources);
      const used = session.usedRecords?.() ?? null;
      const ref =
        used?.query === query
          ? used
          : ((await session.resultRef?.(query)) ?? null);
      const total = ref ? ref.keys.length : await session.recordCount(query);
      let all: number | null = null;
      if (source !== null) {
        const out = await session.previewQuery(`SELECT * FROM ${source}`, 1);
        all = out.total ?? null;
      }
      const record = Math.min(
        st.preview?.[query] ?? (query === state.query ? state.record : 0),
        Math.max(0, total - 1),
      );
      const moved = query !== state.query || record !== state.record;
      set({
        query,
        source,
        total,
        all,
        record,
        ref,
        key: ref?.keys[record] ?? null,
        stale: null,
        ...(moved ? { overset: null, picture: null } : {}),
      });
      await current();
    },

    async go(record) {
      const { query, total } = state;
      if (query === null || total === 0) return;
      const set = writer();
      const at = Math.max(0, Math.min(total - 1, Math.floor(record)));
      session.setPreviewPosition(query, at);
      set({
        record: at,
        key: state.ref?.keys[at] ?? null,
        overset: null,
        picture: null,
        note: null,
        busy: true,
      });
      try {
        await tryRecord(at);
      } finally {
        set({ busy: false });
      }
    },

    step: (delta) => view.go(state.record + delta),

    async show() {
      const set = writer();
      set({ showing: true, pictureFailed: false });
      set({ busy: true });
      try {
        await tryRecord(state.record);
      } finally {
        set({ busy: false });
      }
    },

    async nextIssue() {
      const { total, record } = state;
      if (state.query === null || total === 0) return;
      const set = writer();
      const visited = visit;
      set({ busy: true, note: null });
      try {
        for (let i = 1; i <= total; i++) {
          const at = (record + i) % total;
          const over = await session.newlyOversetAt(at);
          if (visited !== visit) return;
          if (over && over.length > 0) {
            set({ showing: true });
            await view.go(at);
            return;
          }
        }
        set({ note: "noMoreIssues" });
      } finally {
        set({ busy: false });
      }
    },

    async inspect() {
      const story = state.overset?.[0];
      if (!story) return false;
      const here = hostHere(host);
      const chain = await here.document.frameChain(story);
      const frame = chain[chain.length - 1]?.frameId;
      if (!frame) return false;
      await here.selection.set([{ kind: "textFrame", id: frame } as ElementId]);
      return true;
    },

    template() {
      writer()({ showing: false, picture: null, pictureFailed: false });
    },

    dispose: () => opened.dispose(),
  };
  return view;
}
