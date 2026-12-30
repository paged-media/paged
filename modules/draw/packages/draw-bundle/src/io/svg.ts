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

// paged.draw's SVG and EPS importers and SVG exporter (File ▸ Open / Export, the K-2
// registry) — and since draw ADR 364 NOTHING BUT DOORS: the engine's
// `paged-svg` (engine ADR 1031) reads and writes SVG for every module.
//
//   · IMPORT claims `.svg` and hands the file to `document.importSvg`:
//     one batch, one undo step — paths and compound paths (a shape of
//     several contours is ONE element, its holes cut, its fill rule
//     kept), swatches, gradients, groups, clips, masks, pictures and text
//     — and what the engine approximated or left out is logged from its
//     report. The drawing lands where it is drawn (the SVG's corner on
//     the page's, a user unit a point) and each top-level shape stays its
//     own element (`group: false`), as the bundle's imports always did.
//   · `.eps` goes through the same door: the engine runs its PostScript and
//     lands what it draws as a drawing (engine ADR 1537), in one group,
//     centred on the page.
//   · EXPORT claims `.svg` and asks `document.exportSvg` for what the
//     selection draws.
//
// The module's own TypeScript reader and writer (vector-geometry's
// `svg-doc.ts`) are gone, and with them the bug they carried: a compound
// shape the reader could not land whole was split into one path per
// contour, its holes painted. On a host without the doors (an engine
// before protocol 77) the importer and the exporter are not registered,
// and the log says why — a refusal, never a second SVG reader.
//
// `importSvgFile` is the one import lane: the DXF importer (`dxf.ts`)
// lands its SVG through it too.

import type {
  BundleHost,
  Disposable,
  ElementId,
  ExportResult,
  ImportRequest,
  LossEntry,
  SvgImportRequest,
  SvgImportResult,
} from "@paged-media/plugin-api";

import { pictureFileTypes, pictureFormat } from "@paged-media/plugin-sdk";
import { defineMessages, t } from "@paged-media/strings";
import { resolveTargetPage, waitsForDocument } from "../target-page";
import { hostHere } from "../open-document";
import { reportLosses } from "./losses";
import { ImportRefusal } from "./refusal";

const M = defineMessages("draw.svg", {
  importerTitle: "SVG (Scalable Vector Graphics)",
  epsTitle: "EPS (Encapsulated PostScript)",
  exporterTitle: "SVG (selection)",
});

export const SVG_IMPORTER_ID = "media.paged.draw.importer.svg";
export const EPS_IMPORTER_ID = "media.paged.draw.importer.eps";
export const SVG_EXPORTER_ID = "media.paged.draw.exporter.svg";
export const SVG_MIME = "image/svg+xml";
const EPS_FILES = pictureFileTypes([pictureFormat("eps")]);

/**
 * The largest file handed to the engine's SVG door. The door carries the
 * bytes as a JSON number array, and a 96 MB file (a corpus `.ai` handed to
 * it by the foreign-format lane) makes the engine's allocation fail with a
 * panic that leaves its wasm instance unusable for every later call. A
 * real SVG is far smaller (the corpus's largest is 1 261 contours); the
 * refusal is logged. Follow-up: the door should take bytes, and refuse an
 * oversize file itself.
 */
export const MAX_SVG_BYTES = 32 * 1024 * 1024;

/** What one import through the engine did. */
export interface SvgFileImport {
  /** The engine's answer, or `null` when nothing was asked (no door, no
   *  page). */
  result: SvgImportResult | null;
  /** The elements the batch minted, in mint order (the last one the
   *  import's top item). */
  ids: ElementId[];
  /** Why nothing landed; null when something did. */
  refusal: ImportRefusal | null;
}

/**
 * Import SVG `bytes` through the engine (`document.importSvg`) onto the
 * active page, as ONE undo step, reporting every loss under `source` (the
 * importer's id) and `name` (the file's), after the ones `before` it (of
 * the step that made the SVG). Never throws: a
 * host without the door, a document without a page and a refusal are
 * logged and answered with no ids.
 */
export async function importSvgFile(
  host: BundleHost,
  source: string,
  name: string,
  bytes: Uint8Array,
  options: SvgImportRequest = {},
  before: readonly LossEntry[] = [],
): Promise<SvgFileImport> {
  host = hostHere(host);
  if (bytes.byteLength > MAX_SVG_BYTES) {
    host.log.warn(
      `${source}: ${name} is larger than ${MAX_SVG_BYTES >> 20} MB — not imported`,
    );
    const refusal = new ImportRefusal("tooLarge", undefined, {
      mb: MAX_SVG_BYTES >> 20,
    });
    return { result: null, ids: [], refusal };
  }
  const pageId = options.pageId ?? (await resolveTargetPage(host));
  if (!pageId) {
    host.log.warn(`${source}: no target page — ${name} not imported`);
    return { result: null, ids: [], refusal: new ImportRefusal("noPage") };
  }
  const result = await host.document.importSvg(bytes, { ...options, pageId });
  reportLosses(host, source, name, [...before, ...result.report.losses]);
  if (!result.applied) {
    host.log.warn(
      `${source}: ${name} not imported — ${result.error ?? "refused"}`,
    );
    return {
      result,
      ids: [],
      refusal: new ImportRefusal("unreadable", result.error),
    };
  }
  const outcome = result.outcome;
  const ids =
    outcome && outcome.applied
      ? (outcome.minted ?? []).map((m) => m.element)
      : [];
  host.log.info(
    `${source}: imported ${name} through the engine ` +
      `(${result.report.items} items) in 1 undo step`,
  );
  const refusal = ids.length === 0 ? new ImportRefusal("nothing") : null;
  return { result, ids, refusal };
}

/**
 * Import an `.svg` file — what File ▸ Open runs. The drawing lands where
 * it is drawn and each top-level shape stays its own element. Answers the
 * minted element ids; throws an `ImportRefusal` when nothing landed.
 */
export async function importSvg(
  host: BundleHost,
  file: ImportRequest,
): Promise<ElementId[]> {
  host = hostHere(host);
  const { ids, refusal } = await importSvgFile(
    host,
    SVG_IMPORTER_ID,
    file.name,
    file.bytes,
    { origin: [0, 0], group: false },
  );
  if (refusal) throw refusal;
  return ids;
}

/** Import an `.eps` file as editable paths: one group, centred on the page,
 *  one undo step. Answers the minted element ids; throws an `ImportRefusal`
 *  when nothing landed. */
export async function importEps(
  host: BundleHost,
  file: ImportRequest,
): Promise<ElementId[]> {
  const { ids, refusal } = await importSvgFile(
    host,
    EPS_IMPORTER_ID,
    file.name,
    file.bytes,
    { group: true },
  );
  if (refusal) throw refusal;
  return ids;
}

/** The file name an export offers: the document's, else "drawing". */
export async function exportFileName(
  host: BundleHost,
  extension: string,
): Promise<string> {
  const meta = await host.document.meta();
  const base = meta.documentName?.trim() || "drawing";
  return `${base}${extension}`;
}

/**
 * The SVG of what the selection draws (`document.exportSvg`), or null —
 * nothing selected, or the engine declined (the reason logged).
 */
export async function exportSvg(
  host: BundleHost,
): Promise<ExportResult | null> {
  const selection = host.selection.get();
  if (selection.length === 0) {
    host.log.debug(`${SVG_EXPORTER_ID}: empty selection — nothing to export`);
    return null;
  }
  const result = await host.document.exportSvg({ elementIds: selection });
  const fileName = await exportFileName(host, ".svg");
  reportLosses(host, SVG_EXPORTER_ID, fileName, result.report.losses);
  if (result.svg === null) {
    host.log.warn(
      `${SVG_EXPORTER_ID}: the engine did not export (${result.error ?? "no answer"})`,
    );
    return null;
  }
  return {
    bytes: new TextEncoder().encode(result.svg),
    fileName,
  };
}

/** Register the SVG and EPS importers and the SVG exporter through the K-2 doors, each
 *  only where the host has both its registry door and the engine's SVG
 *  door. Returns a Disposable dropping both. */
export function contributeSvgIo(host: BundleHost): Disposable {
  const disposers: Disposable[] = [];
  disposers.push(
    host.contribute.importer({
      id: SVG_IMPORTER_ID,
      title: t(M.importerTitle),
      extensions: [".svg"],
      mimeTypes: [SVG_MIME],
      import: async (file) => {
        if (!(await waitsForDocument(host, file))) await importSvg(host, file);
      },
    }),
    host.contribute.importer({
      id: EPS_IMPORTER_ID,
      title: t(M.epsTitle),
      ...EPS_FILES,
      import: async (file) => {
        if (!(await waitsForDocument(host, file))) await importEps(host, file);
      },
    }),
    host.contribute.exporter({
      id: SVG_EXPORTER_ID,
      title: t(M.exporterTitle),
      extension: ".svg",
      mimeType: SVG_MIME,
      export: () => exportSvg(host),
    }),
  );
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
