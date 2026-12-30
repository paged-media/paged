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

// The Rust reader of PDF and Illustrator files (`modules/publish/crates/
// pdf-import`, built by `scripts/build-wasm.sh` to `bin/pdf_import.{js,
// _bg.wasm}`), as this bundle calls it. The native `paged` runs the same
// crate, so a file opens as the same document on every surface (publish ADR
// 661).
//
// The import mechanics are @paged-media/wasm-boot's (relative `import()` so
// the glue stays its own module with its own `import.meta.url` when Vite
// builds the editor, plus the `_bg.wasm?url` asset hand-off: the
// bare-relative wasm-bindgen fetch 404s under the editor's Vite SPA
// fallback), and so is the single flight: every load shares one boot.

import type { BundleHost, LossEntry } from "@paged-media/plugin-api";
import { instantiateWasmBindgen, singleFlight } from "@paged-media/wasm-boot";

import type {
  PdfInfo,
  PlaceArgs,
  PlacedFrame,
  Planned,
  PlaceRequest,
  PlaceResult,
} from "./vectors/ir";

/** How a PDF is opened (the crate's `OpenAs`). */
export interface OpenAs {
  /** Live text, pictures and drawing, or every page as a picture. */
  pages: "editable" | "pictures";
  /** Read only the first ones. */
  maxPages?: number;
  /** Bring the review comments. */
  comments: boolean;
}

/** What became of the PDF (the crate's `Report`). */
export interface OpenReport {
  pages: OpenAs["pages"];
  /** Pages of the document, and of the PDF. */
  pageCount: number;
  sourcePageCount: number;
  /** Comment threads that came with it. */
  threads: number;
  losses: LossEntry[];
}

/** The document a PDF became: a `.paged` container and the report. */
export interface OpenedPdf {
  paged: Uint8Array;
  report: OpenReport;
}

/** The minimal surface of the wasm-bindgen `--target web` glue we use,
 *  declared locally so typecheck never depends on the GENERATED (gitignored)
 *  `bin/pdf_import.d.ts`. `default` is `__wbg_init`. Every call throws
 *  `"<code>: <why>"`. */
interface PdfReaderGlue {
  default: (init?: { module_or_path: unknown } | unknown) => Promise<unknown>;
  pdf_inspect_wasm: (bytes: Uint8Array) => string;
  pdf_place_wasm: (bytes: Uint8Array, requestJson: string) => string;
  pdf_place_request_wasm: (
    bytes: Uint8Array,
    argsJson: string,
    width: number,
    height: number,
  ) => string;
  pdf_convert_request_wasm: (bytes: Uint8Array, frameJson: string) => string;
  PdfOpening: new (
    bytes: Uint8Array,
    name: string,
    howJson: string,
  ) => {
    step(): boolean;
    /** Takes the opening. */
    finish(): { takePaged(): Uint8Array; report: string; free(): void };
    free(): void;
  };
}

/** The loaded reader. Every call throws `"<code>: <why>"`. */
export interface PdfReader {
  /** What a file is. */
  inspect(bytes: Uint8Array): PdfInfo;
  /** A page lowered into a snippet (place-as-vectors). */
  place(bytes: Uint8Array, request: PlaceRequest): PlaceResult;
  /** Where a page goes on a page of `size` points (publish ADR 662). */
  placeRequest(
    bytes: Uint8Array,
    args: PlaceArgs,
    size: readonly [number, number],
  ): Planned;
  /** What stands for the page a placed frame shows. */
  convertRequest(bytes: Uint8Array, frame: PlacedFrame): Planned;
  /** The whole file as a document, a page at a time: the window draws and
   *  answers between pages. */
  open(bytes: Uint8Array, name: string, how: OpenAs): Promise<OpenedPdf>;
}

export interface LoadReaderOptions {
  /** Resolve + import the wasm-bindgen glue. Defaults to the bundle-relative
   *  `bin/pdf_import.js`. Tests inject a stub / disk-loaded module. */
  importGlue?: () => Promise<PdfReaderGlue>;
}

/** The default glue importer: the bundle-relative wasm-bindgen ESM,
 *  instantiated from the bundler's `?url` asset URL in a browser and from the
 *  bytes beside the glue under Node (the headless host, the Node CLI). */
function importBundledGlue(): Promise<PdfReaderGlue> {
  return instantiateWasmBindgen<PdfReaderGlue>({
    // bin/pdf_import.js is the wasm-bindgen glue (build output of
    // scripts/build-wasm.sh from crates/pdf-import), its own module in the
    // editor's build; typed via PdfReaderGlue.
    // @ts-ignore — absent until built.
    glue: () => import("../bin/pdf_import.js"),
    // @ts-ignore — `?url` is a bundler affordance (untyped); Vite resolves it
    // to a served asset URL.
    wasmUrl: () => import("../bin/pdf_import_bg.wasm?url"),
    wasmFile: () => new URL("../bin/pdf_import_bg.wasm", import.meta.url),
    notBuilt: "the pdf-import wasm is not built (scripts/build-wasm.sh)",
  });
}

/** Load the reader, once per window; `null` (and a line in the host's log)
 *  when it cannot be loaded. */
export function loadPdfReader(
  host: BundleHost,
  options: LoadReaderOptions = {},
): Promise<PdfReader | null> {
  return readerOnce(host, options);
}

/** Let the window draw and take input. A message, not a timer: timers of a
 *  tab in the background are held back to one a second. */
function breathe(): Promise<void> {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(null);
  });
}

const readerOnce = singleFlight(
  async (
    host: BundleHost,
    options: LoadReaderOptions,
  ): Promise<PdfReader | null> => {
    try {
      const glue = await (options.importGlue ?? importBundledGlue)();
      // Idempotent boot (a no-op if the glue arrived pre-instantiated).
      await glue.default();
      return {
        inspect: (bytes) => JSON.parse(glue.pdf_inspect_wasm(bytes)) as PdfInfo,
        place: (bytes, request) =>
          JSON.parse(
            glue.pdf_place_wasm(bytes, JSON.stringify(request)),
          ) as PlaceResult,
        placeRequest: (bytes, args, [width, height]) =>
          JSON.parse(
            glue.pdf_place_request_wasm(
              bytes,
              JSON.stringify(args),
              width,
              height,
            ),
          ) as Planned,
        convertRequest: (bytes, frame) =>
          JSON.parse(
            glue.pdf_convert_request_wasm(bytes, JSON.stringify(frame)),
          ) as Planned,
        async open(bytes, name, how) {
          const opening = new glue.PdfOpening(bytes, name, JSON.stringify(how));
          try {
            while (opening.step()) await breathe();
          } catch (err) {
            opening.free();
            throw err;
          }
          const opened = opening.finish();
          try {
            return {
              paged: opened.takePaged(),
              report: JSON.parse(opened.report) as OpenReport,
            };
          } finally {
            opened.free();
          }
        },
      };
    } catch (err) {
      host.log.warn(
        `the PDF reader did not load: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  },
);

/** Reset the memoized reader — for tests (each loads fresh). */
export function _resetPdfReaderCache(): void {
  readerOnce.reset();
}
