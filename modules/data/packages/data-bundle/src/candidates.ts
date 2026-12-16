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

// A record tried on a copy of the document (PM-0023, engine ADR 1382): what
// the record puts in the document (its field values, its properties and
// visibility, its barcodes) is handed to the engine's writers with a
// `preview`, so a copy is written and the document is not. Data ADR 566's
// overflow check asks which stories the record would newly leave overset;
// data ADR 569's Preview record asks for the page the user is on, drawn.

import type { BundleHost } from "@paged-media/plugin-api";

import type { PlaceholderField } from "../../data-host-model/src";
import type { DataEngineLike } from "./engine";
import { fieldValuesLowered, type FieldValueWrite } from "./lower";

/** A binding's content as the engine's writer for its kind takes it
 *  (`doc.dataApply({ lowered })`, PM-0023 D9). */
export type Lowered = { kind: string } & Record<string, unknown>;

export interface CandidateContext {
  host: BundleHost;
  engine(): Promise<DataEngineLike>;
  /** Our fields in the document now (text variables and placeholder
   *  fields), or null when they cannot be read. */
  fields(): Promise<PlaceholderField[] | null>;
  /** What else the record puts in the document: the bound properties and
   *  barcodes. */
  others(record: number): Promise<Lowered[]>;
}

/** A record drawn on a copy of the document. */
export interface RecordPicture {
  record: number;
  /** The page as a PNG `data:` URL. */
  url: string;
  widthPx: number;
  heightPx: number;
  /** The stories the record would newly leave overset. */
  overset: string[];
}

export interface CandidateMethods {
  /** The stories record `record` would leave overset that are not overset
   *  now, tried on a copy of the document; null when the engine cannot try
   *  a write on a copy or the fields cannot be read. */
  newlyOversetAt(record: number): Promise<string[] | null>;
  /** Data ADR 569: record `record` on a copy of the document, the page the
   *  user is on drawn `widthPx` wide; null when no page is in view, the
   *  fields cannot be read or the engine cannot try a write on a copy. */
  pictureAt(record: number, widthPx: number): Promise<RecordPicture | null>;
}

/** The engine's answer to a preview of lowered content. */
interface PreviewAnswer {
  overset?: string[];
  oversetBefore?: string[];
  snapshot?: { widthPx: number; heightPx: number; png: string };
}

export function candidates(ctx: CandidateContext): CandidateMethods {
  /** The field values that record `record` changes; null when they cannot
   *  be read. */
  async function fieldsAt(record: number): Promise<FieldValueWrite[] | null> {
    const fields = await ctx.fields();
    if (fields === null) return null;
    const e = await ctx.engine();
    if (typeof e.read_lowered_at !== "function") return null;
    // Each field's value at the record, as Place this record would write it;
    // read, so a pinned or edited field stays the user's.
    const values = new Map<string, string | null>();
    const writes: FieldValueWrite[] = [];
    for (const f of fields) {
      if (!values.has(f.key)) {
        const lowered = e.read_lowered_at(f.key, record) as {
          kind?: string;
          hidden?: boolean;
          text?: string;
        } | null;
        values.set(
          f.key,
          lowered?.kind === "variable"
            ? lowered.hidden
              ? null
              : (lowered.text ?? null)
            : (f.value ?? null),
        );
      }
      const value = values.get(f.key)!;
      if (value !== f.value) writes.push({ ...f, value });
    }
    return writes;
  }

  /** What record `record` would leave, read off a copy; null when it cannot
   *  be tried, `"unchanged"` when the record changes nothing and no page is
   *  to be drawn. */
  async function tried(
    record: number,
    preview: { page?: string; widthPx?: number },
  ): Promise<PreviewAnswer | "unchanged" | null> {
    const fields = await fieldsAt(record);
    if (fields === null) return null;
    const others = await ctx.others(record);
    if (fields.length === 0 && others.length === 0 && !preview.page)
      return "unchanged";
    try {
      const { model } = ctx.host as { model?: BundleHost["model"] };
      const doc = await model?.activeDocument();
      if (!doc) return null;
      return (await doc.dataApply({
        lowered: {
          kind: "several",
          parts: [fieldValuesLowered(fields), ...others],
        },
        preview,
      })) as PreviewAnswer;
    } catch (err) {
      ctx.host.log.warn(
        `record ${record}: not tried (${err instanceof Error ? err.message : String(err)})`,
      );
      return null;
    }
  }

  const newly = (a: PreviewAnswer) => {
    const before = new Set(a.oversetBefore ?? []);
    return (a.overset ?? []).filter((s) => !before.has(s));
  };

  return {
    async newlyOversetAt(record) {
      const answer = await tried(record, {});
      return answer === "unchanged" ? [] : answer && newly(answer);
    },

    async pictureAt(record, widthPx) {
      const page = ctx.host.viewport.activePage();
      if (page === null) return null;
      const answer = await tried(record, {
        page,
        widthPx: Math.max(1, Math.round(widthPx)),
      });
      if (!answer || answer === "unchanged" || !answer.snapshot) return null;
      const { png, widthPx: width, heightPx } = answer.snapshot;
      return {
        record,
        url: `data:image/png;base64,${png}`,
        widthPx: width,
        heightPx,
        overset: newly(answer),
      };
    },
  };
}
