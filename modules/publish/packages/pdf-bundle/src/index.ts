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

// @paged-media/pdf — the paged.pdf plugin bundle: a PDF or Illustrator file
// opened as a document, or one of its pages placed as vectors, as the file
// itself or as pixels. The pdf-import wasm reads the file, the engine draws
// its pages.

export { pdfBundle, activate } from "./activate";
export {
  contributePdfIo,
  openPdf,
  IMPORT_DIAGNOSTICS,
  PDF_IMPORT_DEFAULTS,
  PDF_IMPORTER_ID,
  PDF_MIME,
} from "./io/pdf";
export type { PdfImportOptions, PdfImportResult } from "./io/pdf";
export {
  contributePdfCommands,
  IMPORT_PDF_ARGS_TYPE,
  IMPORT_PDF_COMMAND,
  IMPORT_PDF_RESULT_TYPE,
} from "./commands";
export type { PdfImportArgs } from "./commands";
// File ▸ Import artwork ▸ PDF or AI as vectors… (publish ADR 658): the panel, its
// command and its menu row.
export {
  contributeImportVectors,
  makeImportVectorsPanel,
  IMPORT_VECTORS_COMMAND,
  IMPORT_VECTORS_MENU_PATH,
  IMPORT_VECTORS_PANEL,
} from "./vectors/import-panel";
export { loadPdfReader, _resetPdfReaderCache } from "./engine-loader";
export type {
  LoadReaderOptions,
  OpenAs,
  OpenedPdf,
  OpenReport,
  PdfReader,
} from "./engine-loader";
