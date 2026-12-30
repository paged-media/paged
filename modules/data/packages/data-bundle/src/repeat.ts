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

// Repeat with data (data ADR 571, engine ADR 1385): a group repeated once per
// record of a query. The composition is the engine's: `doc.dataCompose({
// records })` on paged's object model (`host.model`) fills each copy's
// <<field>> placeholders from its record, lays every copy out with the
// composer (a title that grows to its text makes its card taller) and sets
// the copies in columns and rows onto the pages they take, replacing what an
// earlier run made: one undo step. The command line (`paged data compose`)
// and scripts compose through the same function. What stays here: handing it
// the query's records as delivered (data-js's `merge_records`, the fields as
// the file writes them, as Data Merge prints them) and the query's key, so
// each copy is stamped with its record's.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import { GRAPHIC, membersOf, type TreeNode } from "./drop-place";
import type { DataEngineLike } from "./engine";

export interface RepeatOptions {
  /** The template group's id. */
  group: string;
  /** The query whose records the copies show, in its order. */
  query: string;
  /** Copies in a row (default 1). */
  columns?: number;
  columnGapPt?: number;
  rowGapPt?: number;
  /** Measure the copies in a copy of the document and answer only: each
   *  copy's height and page before anything is written or kept. */
  preview?: boolean;
  /** Picture placeholders beyond the template's own (`IMG_<field>`
   *  hyperlinks): template frame id → field. Kept with the layout; absent,
   *  the ones the group's kept layout names stay. */
  imageFields?: Record<string, string>;
  /** How pictures fit their frames (an IDML fitting; default
   *  `Proportionally`). Kept with the layout. */
  fit?: string;
  /** The base relative picture references resolve against. */
  imageBase?: string;
}

export interface RepeatPlacement {
  record: number;
  page: string;
  /** Which of the run's pages, 0-based (a preview's added pages have no
   *  id in the document). */
  pageIndex: number;
  /** The copy's height as the composer laid it out, pt. */
  height: number;
  key?: Record<string, string>;
  /** The pictures linked into the copy's placeholders. */
  images?: string[];
}

export interface RepeatResult {
  ok: boolean;
  copies: number;
  pages: string[];
  /** What the run replaced of an earlier one. */
  removed: { copies: number; pages: number };
  placements: RepeatPlacement[];
  /** A preview: nothing was written. */
  preview?: boolean;
  /** Why nothing was written, when `ok` is false. */
  error?: string;
}

/** What the lane reads of the session, by the session's own names. */
export interface RepeatContext {
  host: BundleHost;
  ensureEngine(): Promise<DataEngineLike>;
  /** The session's queries, by id. */
  queries: { has(query: string): boolean };
  /** The query's records as a merge reads them (result-ref.ts). */
  refs: {
    mergeInput(
      engine: DataEngineLike,
      query: string,
    ): Promise<{ records: unknown; written?: string }>;
  };
  /** The session: a query with no result yet is run first; the layout a
   *  run made is written with the session. */
  session(): {
    refreshData(): Promise<void>;
    flushPersist(): Promise<void>;
    describeSource(name: string): Promise<{ name: string }[]>;
  };
}

/** The graphic frames of a group to repeat, and what may fill them. */
export interface PictureSlots {
  frames: { id: string; name: string }[];
  /** The query's columns. */
  fields: string[];
  /** The fields the group's kept layout fills frames with, by frame id. */
  chosen: Record<string, string>;
}

export interface RepeatMethods {
  /** Repeat `group` once per record of `query` in the active document
   *  (engine ADR 1385): one undo step, or nothing and the reason; with
   *  `preview`, the measured copies and nothing written. */
  repeatWithData(options: RepeatOptions): Promise<RepeatResult>;
  /** The graphic frames of `group` a picture field of `query` can fill. */
  pictureSlots(group: string, query: string): Promise<PictureSlots>;
}

/** The group a selection names: one selected group, else null. */
export function selectedGroup(ids: readonly ElementId[]): string | null {
  const only = ids.length === 1 ? ids[0] : undefined;
  return only?.kind === "group" ? only.id : null;
}

const failed = (error: string): RepeatResult => ({
  ok: false,
  copies: 0,
  pages: [],
  removed: { copies: 0, pages: 0 },
  placements: [],
  error,
});

const text = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** The picture fields the kept layout of `group` names. */
const keptPictures = (e: DataEngineLike, group: string) =>
  ((e.layouts?.() ?? []) as RepeatOptions[]).find((l) => l.group === group)
    ?.imageFields;

export function repeat(ctx: RepeatContext): RepeatMethods {
  return {
    async pictureSlots(group, query) {
      const tree = (await ctx.host.document.tree()) as readonly TreeNode[];
      const frames = membersOf(tree, { kind: "group", id: group } as ElementId)
        .filter((m) => GRAPHIC.has(m.id.kind))
        .map((m) => ({ id: String(m.id.id), name: m.label }));
      return {
        frames,
        fields: frames.length
          ? (await ctx.session().describeSource(query)).map((c) => c.name)
          : [],
        chosen: { ...keptPictures(await ctx.ensureEngine(), group) },
      };
    },

    async repeatWithData(given) {
      // A group by its address, or by its id as the panel has it.
      const o = { ...given, group: given.group.replace(/^group:/, "") };
      if (!o.group) return failed("select a group to repeat");
      if (!ctx.queries.has(o.query)) return failed(`no query "${o.query}"`);
      let e: DataEngineLike;
      let records: unknown;
      let key: string[];
      // The texts kept in a record's copy (engine ADR 1387).
      let kept: { row: number; field: string; value: string }[];
      try {
        e = await ctx.ensureEngine();
        if (!e.merge_records)
          return failed("this engine build cannot hand records over");
        if ((e.query_record_count?.(o.query) ?? 0) === 0)
          await ctx.session().refreshData();
        const input = await ctx.refs.mergeInput(e, o.query);
        records = input.records;
        key = e.query_key?.(o.query) ?? [];
        kept = (e.kept_texts?.(o.group, input.written) ?? []).map(
          ({ row, field, value }) => ({
            row,
            field,
            value,
          }),
        );
      } catch (e) {
        return failed(text(e));
      }
      const imageFields = o.imageFields ?? keptPictures(e, o.group) ?? {};
      const pictures = Object.keys(imageFields).length ? { imageFields } : {};
      const model = (ctx.host as { model?: BundleHost["model"] }).model;
      try {
        const doc = await model?.activeDocument();
        if (!doc) return failed("no document to repeat in");
        const compose = async () =>
          (await doc.dataCompose({
            records,
            key,
            ...(kept.length ? { kept } : {}),
            group: o.group,
            query: o.query,
            ...(o.columns !== undefined ? { columns: o.columns } : {}),
            ...(o.columnGapPt !== undefined
              ? { columnGapPt: o.columnGapPt }
              : {}),
            ...(o.rowGapPt !== undefined ? { rowGapPt: o.rowGapPt } : {}),
            ...(o.preview ? { preview: true } : {}),
            ...pictures,
            ...(o.fit ? { fit: o.fit } : {}),
            ...(o.imageBase ? { imageBase: o.imageBase } : {}),
          })) as Omit<RepeatResult, "ok" | "error">;
        if (o.preview) return { ok: true, ...(await compose()), preview: true };
        // The layout is kept in the recipe, so a data run composes it again
        // without being told (engine ADR 1385). Kept before the copies are
        // made: the write that makes them names this version of the session,
        // and one undo takes both back.
        const layouts = (e.layouts?.() ?? []) as { group: string }[];
        const before = layouts.find((l) => l.group === o.group);
        e.set_layout?.({
          group: o.group,
          query: o.query,
          columns: o.columns ?? 1,
          columnGapPt: o.columnGapPt ?? 0,
          rowGapPt: o.rowGapPt ?? 0,
          ...pictures,
          ...(o.fit ? { fit: o.fit } : {}),
        });
        await ctx.session().flushPersist();
        try {
          return { ok: true, ...(await compose()) };
        } catch (err) {
          if (before) e.set_layout?.(before);
          else e.remove_layout?.(o.group);
          await ctx.session().flushPersist();
          throw err;
        }
      } catch (e) {
        return failed(text(e));
      }
    },
  };
}
