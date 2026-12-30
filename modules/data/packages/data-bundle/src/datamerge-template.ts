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

// ADR 559: the open document as an InDesign Data Merge template: its IDML
// with a `<<field>>` where a variable or an image binding stands, and the
// merged query as UTF-16 CSV. The engine writes both
// (`paged-data-session`'s `datamerge`); this file reads and packs the zip.

import type { BundleHost } from "@paged-media/plugin-api";
import {
  deflateRaw,
  unzip,
  zipAsync,
  type HeldDocument,
} from "@paged-media/helpers";
import { t as tr } from "@paged-media/strings";

import type { PlaceholderField } from "../../data-host-model/src";
import { ENGINE_NOT_BUILT, type DataEngineLike } from "./engine";
import { BINDINGS, STATUS } from "./messages";
import type { DataMergeExport } from "./session";

/** What the export needs of the session. */
export interface DataMergeTemplateContext {
  held: HeldDocument;
  host: BundleHost;
  /** The host whose engine writes the IDML. */
  rawHost: BundleHost;
  ensureEngine(): Promise<DataEngineLike>;
  flushPersist(): Promise<void>;
  /** The data fields placed in the document. */
  fields(): Promise<PlaceholderField[] | null>;
  imageTargets: ReadonlyMap<string, { elementId: string }>;
  done(message: string): void;
}

type ZipEntry = [name: string, bytes: Uint8Array];

const errText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

const fail = (reason: string): DataMergeExport => ({
  ok: false,
  reason,
  fields: [],
  skipped: [],
});

export async function exportDataMergeTemplate(
  ctx: DataMergeTemplateContext,
  opts: { save?: boolean; dataSourceFile?: string },
): Promise<DataMergeExport> {
  const { shell } = ctx.host;
  // The save dialogs wait for the user: only the reading holds the document.
  const made = await ctx.held.run(read(ctx, opts));
  const { idml, csv, csvName, fileName } = made;
  if (!made.ok || !idml || !csv || !fileName || !csvName) return made;
  if (opts.save) {
    try {
      await shell.saveFile({
        suggestedName: fileName,
        bytes: idml,
        mimeType: "application/vnd.adobe.indesign-idml-package",
      });
      await shell.saveFile({
        suggestedName: csvName,
        bytes: csv,
        mimeType: "text/csv",
      });
    } catch (err) {
      made.skipped.push(`the files could not be handed out: ${errText(err)}`);
    }
  }
  ctx.done(
    made.skipped.length
      ? tr(STATUS.templateExportSkipped, {
          count: made.fields.length,
          skipped: made.skipped.length,
        })
      : tr(STATUS.templateExport, { count: made.fields.length }),
  );
  return made;
}

async function read(
  ctx: DataMergeTemplateContext,
  opts: { dataSourceFile?: string },
): Promise<DataMergeExport> {
  const { held, host, rawHost } = ctx;
  let e: DataEngineLike;
  try {
    e = await ctx.ensureEngine();
  } catch (err) {
    return fail(`engine unavailable: ${errText(err)}`);
  }
  if (!e.data_merge_template) return fail(ENGINE_NOT_BUILT);
  await ctx.flushPersist();
  const fields = (await ctx.fields()) ?? [];
  const frames = Object.fromEntries(
    [...ctx.imageTargets].map(([id, t]) => [id, t.elementId]),
  );
  let entries: ZipEntry[];
  try {
    const reply = await rawHost.editor.client.send({
      kind: "exportIdml",
      payload: { linkBase: null },
    });
    // The document exported is the one on screen.
    if (held.left()) return fail(tr(BINDINGS.mergeCopyLeft));
    if (reply.kind !== "idmlExported")
      throw new Error(
        reply.kind === "exportIdmlFailed"
          ? reply.payload.error
          : "the engine wrote no IDML",
      );
    entries = await unzip(Uint8Array.from(reply.payload.idmlBytes));
  } catch (err) {
    return fail(`the document could not be exported: ${errText(err)}`);
  }
  const parts = entries.map(([, bytes]) => bytes);
  const made = e.data_merge_template(
    fields,
    frames,
    entries.map(([name]) => name),
    parts,
    opts.dataSourceFile,
  );
  if (made.fields.length === 0)
    return {
      ...fail(
        "no merge field: place a variable or image binding over a column, or type <<field>> into a frame",
      ),
      skipped: made.skipped,
    };
  const csv = parts.pop()!;
  // An IDML package: `mimetype` first and stored, the rest deflated.
  const idml = await zipAsync(
    made.names.map((name, i) => [name, parts[i]!] as const),
    { ocf: true, deflate: deflateRaw },
  );
  let name = "document";
  try {
    name = ((await host.document.meta()).documentName as string) || name;
  } catch {
    // keep the default
  }
  return {
    ok: true,
    idml,
    csv,
    fields: made.fields,
    skipped: made.skipped,
    fileName: `${name.replace(/\.(paged|idml|indd)$/i, "")} (Data Merge).idml`,
    csvName: made.csvName,
  };
}
