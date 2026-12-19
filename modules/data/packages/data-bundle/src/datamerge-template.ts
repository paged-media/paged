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
// merged query as UTF-16 CSV. `datamerge-export.ts` holds the file work.

import type { BundleHost } from "@paged-media/plugin-api";
import { t as tr } from "@paged-media/strings";

import type { PlaceholderField } from "../../data-host-model/src";
import type {
  ImageField,
  TextField,
  VariableField,
  ZipEntry,
} from "./datamerge-export";
import type { DataEngineLike } from "./engine";
import type { HeldDocument } from "@paged-media/helpers";
import type { PayloadJson } from "./labels";
import { hasDocumentsDoors } from "./merge-command";
import { BINDINGS, STATUS } from "./messages";
import type { DataMergeExport, QueryPreview } from "./session";

/** What the export needs of the session. */
export interface DataMergeTemplateContext {
  held: HeldDocument;
  host: BundleHost;
  /** The host with the documents doors. */
  rawHost: BundleHost;
  ensureEngine(): Promise<DataEngineLike>;
  flushPersist(): Promise<void>;
  /** The data fields placed in the document. */
  fields(): Promise<PlaceholderField[] | null>;
  imageTargets: ReadonlyMap<string, { elementId: string }>;
  queries: ReadonlyMap<string, { sql: string }>;
  previewQuery(sql: string, limit: number): Promise<QueryPreview>;
  done(message: string): void;
}

const errText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

const fail = (reason: string): DataMergeExport => ({
  ok: false,
  reason,
  fields: [],
  skipped: [],
});

/** The export, and the name its CSV is saved under. */
type Made = DataMergeExport & { csvName?: string };

export async function exportDataMergeTemplate(
  ctx: DataMergeTemplateContext,
  opts: { save?: boolean; dataSourceFile?: string },
): Promise<DataMergeExport> {
  const { shell } = ctx.host;
  // The save dialogs wait for the user: only the reading holds the document.
  const { csvName, ...made }: Made = await ctx.held.run(read(ctx, opts));
  const { idml, csv, fileName } = made;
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
): Promise<Made> {
  const { held, host, rawHost, queries } = ctx;
  if (!hasDocumentsDoors(rawHost))
    return fail("this host cannot export the document (documents.exportPaged)");
  const docs = rawHost.documents;
  let e: DataEngineLike;
  try {
    e = await ctx.ensureEngine();
  } catch (err) {
    return fail(`engine unavailable: ${errText(err)}`);
  }
  await ctx.flushPersist();
  const payload = (e.payload() ?? {}) as PayloadJson;
  const bare = (x: unknown) =>
    typeof x === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(x.trim());
  const defs = payload.bindings ?? [];
  // Text: placed variable fields whose expression is a bare column.
  const texts: TextField[] = [];
  const variables: VariableField[] = [];
  for (const f of (await ctx.fields()) ?? []) {
    const def = defs.find((d) => d.id === f.key && d.kind === "variable");
    if (!def || !bare(def.expr)) continue;
    // A text variable (protocol 71): each instance of it is a placeholder.
    if (f.variable) {
      variables.push({
        variable: f.variable,
        field: String(def.expr).trim(),
      });
      continue;
    }
    texts.push({
      storyId: f.storyId,
      offset: f.offset,
      length: [...(f.value ?? "")].length,
      field: String(def.expr).trim(),
    });
  }
  // Images: image bindings with a bare column, on their rectangle.
  const images: ImageField[] = defs
    .filter(
      (d) => d.kind === "image" && bare(d.expr) && ctx.imageTargets.has(d.id),
    )
    .map((d) => ({
      frame: ctx.imageTargets.get(d.id)!.elementId,
      field: String(d.expr).trim(),
    }));
  const used = defs.find(
    (d) => (d.kind === "variable" || d.kind === "image") && bare(d.expr),
  );
  const queryId = (used?.query as string | undefined) ?? [...queries.keys()][0];
  const dm = await import("./datamerge-export");
  let entries: ZipEntry[];
  try {
    const bytes = await docs.exportPaged();
    // The document exported is the one on screen.
    if (held.left()) return fail(tr(BINDINGS.mergeCopyLeft));
    entries = await dm.readZip(bytes);
  } catch (err) {
    return fail(`the document could not be exported: ${errText(err)}`);
  }
  const csvName = `${queryId ?? "data"}.csv`;
  const res = dm.dataMergeTemplate(entries, {
    texts,
    variables,
    images,
    dataSourceFile: opts.dataSourceFile ?? csvName,
  });
  if (res.fields.length === 0)
    return {
      ...fail(
        "no merge field: place a variable or image binding over a column, or type <<field>> into a frame",
      ),
      skipped: res.skipped,
    };
  // The data source: the query's rows, the template's columns.
  let rows: (string | null)[][] = [];
  const q = queryId ? queries.get(queryId) : undefined;
  if (q) {
    try {
      const preview = await ctx.previewQuery(q.sql, 100_000);
      const ix = res.fields.map((f) =>
        preview.columns.findIndex((c) => c.name === f.replace(/^@/, "")),
      );
      rows = preview.rows.map((r) =>
        ix.map((i) => (i >= 0 ? (r[i] ?? null) : null)),
      );
    } catch (err) {
      res.skipped.push(`the data rows could not be read: ${errText(err)}`);
    }
  }
  const csv = dm.utf16Csv(res.fields, rows);
  const idml = await dm.writeZip(res.entries);
  let name = "Document";
  try {
    name = ((await host.document.meta()).documentName as string) || name;
  } catch {
    // keep the default
  }
  return {
    ok: true,
    idml,
    csv,
    fields: res.fields,
    skipped: res.skipped,
    fileName: `${name.replace(/\.(paged|idml|indd)$/i, "")} (Data Merge).idml`,
    csvName,
  };
}
