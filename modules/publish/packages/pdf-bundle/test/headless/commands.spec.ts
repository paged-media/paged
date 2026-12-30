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

// `media.paged.pdf.importPdf` through `host.objects.invoke` on the real
// engine (headless) and the real pdf-import wasm. The PDF is the engine's own
// export of an InDesign-saved fixture, so the lane needs no binary PDF fixture.

import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  applyDefaults,
  createHeadlessHost,
  validateValue,
  type HeadlessHost,
} from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { pdfBundle } from "../../src/activate";
import {
  IMPORT_PDF_ARGS_TYPE,
  IMPORT_PDF_COMMAND,
  IMPORT_PDF_RESULT_TYPE,
} from "../../src/commands";
import { _resetPdfReaderCache } from "../../src/engine-loader";
import { PDF_IMPORT_DEFAULTS } from "../../src/io/pdf";
import { fileURLToPath } from "node:url";

// The engine is this package's own @paged-media/canvas-wasm devDependency.
// Without an anchor the headless harness resolves it from plugin-sdk's
// install location, which in the root Bun workspace is whichever version the
// store hoists, not the one this package pins.
const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));

const IDML = new URL(
  "../../../../../../engine/core/crates/idml-export/tests/fixtures/indesign-20.0.1-navigation.idml",
  import.meta.url,
);

let h: HeadlessHost;
let pdf: Uint8Array;
let sourcePages: number;

/** The engine's PDF of the loaded document, through the host's export
 *  door (`exportPdfSession`: begin → pages → finish). */
async function enginePdf(): Promise<Uint8Array> {
  return (await h.exportDocument("pdf")).bytes;
}

beforeEach(async () => {
  _resetPdfReaderCache();
  h = await createHeadlessHost({ resolveFrom: ENGINE_ANCHOR });
  h.loadBundle(pdfBundle);
  sourcePages = (await h.load(new Uint8Array(readFileSync(IDML)))).length;
  pdf = await enginePdf();
}, 60_000);

afterEach(() => h.dispose());

const args = (over: Record<string, unknown> = {}) => ({
  bytes: pdf,
  name: "navigation.pdf",
  ...over,
});

describe("[plugin-pdf.typed-commands] importPdf as a typed command", () => {
  it("is listed with the schema files' args and result", async () => {
    const [c] = (await h.objects.commands()).filter(
      (x) => x.owner === "media.paged.pdf",
    );
    expect(c?.id).toBe(IMPORT_PDF_COMMAND);
    expect(c?.args).toEqual(IMPORT_PDF_ARGS_TYPE);
    expect(c?.result).toEqual(IMPORT_PDF_RESULT_TYPE);
  });

  it("opens a PDF as an editable document under Node, a page per PDF page", async () => {
    covers("command:media.paged.pdf.importPdf");
    const out = await h.objects.invoke(
      IMPORT_PDF_COMMAND,
      args({ mode: "editable" }),
    );
    expect(validateValue(IMPORT_PDF_RESULT_TYPE, out)).toBeNull();
    expect(out).toEqual({
      mode: "editable",
      pageCount: sourcePages,
      sourcePageCount: sourcePages,
    });
    expect(await h.objects.query("page")).toHaveLength(sourcePages);
    // (The headless engine has no fonts registered, so its PDF carries no
    // text; the text is pdf-importer.spec.ts's.)
  }, 60_000);

  it("honours the page cap", async () => {
    covers("command:media.paged.pdf.importPdf");
    const out = (await h.objects.invoke(
      IMPORT_PDF_COMMAND,
      args({ maxPages: 1 }),
    )) as { pageCount: number; sourcePageCount: number };
    expect(out.pageCount).toBe(1);
    // The pages left out are counted, never silent.
    expect(out.sourcePageCount).toBe(sourcePages);
    expect(await h.objects.query("page")).toHaveLength(1);
  }, 60_000);

  it("refuses args outside the schema or its ranges, and opens nothing", async () => {
    covers("command:media.paged.pdf.importPdf");
    const before = await h.objects.query("page");
    await expect(
      h.objects.invoke(IMPORT_PDF_COMMAND, args({ mode: "vector" })),
    ).rejects.toThrow(/invalidValue/);
    await expect(
      h.objects.invoke(IMPORT_PDF_COMMAND, args({ maxPages: -1 })),
    ).rejects.toThrow(/invalidValue/);
    await expect(
      h.objects.invoke(IMPORT_PDF_COMMAND, args({ maxPages: 0 })),
    ).rejects.toThrow(/invalidValue/);
    await expect(
      h.objects.invoke(IMPORT_PDF_COMMAND, { name: "x" }),
    ).rejects.toThrow(/invalidValue/);
    expect(await h.objects.query("page")).toEqual(before);
  });

  it("as pictures: a frame on every page shows that page of the PDF", async () => {
    covers("command:media.paged.pdf.importPdf");
    const out = (await h.objects.invoke(
      IMPORT_PDF_COMMAND,
      args({ mode: "image" }),
    )) as { mode: string; pageCount: number };
    expect(out.mode).toBe("image");
    expect(out.pageCount).toBe(sourcePages);
    const links = await h.host.document.collection<{ hostSelfId: string }>(
      "links",
    );
    expect(links).toHaveLength(sourcePages);
    const shown = await Promise.all(
      links.map(async ({ hostSelfId: id }) => {
        const props = await h.host.document.elementProperties({
          kind: "rectangle",
          id,
        });
        return props!.entries.find((e) => e.path === "framePdfPage")?.value;
      }),
    );
    expect(shown).toMatchObject(links.map((_, i) => ({ value: i + 1 })));
  }, 60_000);
});

describe("[plugin-pdf.typed-commands] partial args: struct defaults and optional fields (SDK 0.2.43)", () => {
  it("PDF_IMPORT_DEFAULTS is the schema's defaults; maxPages is optional", () => {
    const filled = applyDefaults(IMPORT_PDF_ARGS_TYPE, {
      bytes: new Uint8Array(1),
    }) as Record<string, unknown>;
    const { bytes: _b, name, ...opts } = filled;
    expect(opts).toEqual(PDF_IMPORT_DEFAULTS);
    expect(name).toBe("document.pdf");
    expect("maxPages" in filled).toBe(false);
  });

  it("opens a PDF from { bytes } alone — every page, editable", async () => {
    covers("command:media.paged.pdf.importPdf");
    const out = await h.objects.invoke(IMPORT_PDF_COMMAND, { bytes: pdf });
    expect(out).toEqual({
      mode: "editable",
      pageCount: sourcePages,
      sourcePageCount: sourcePages,
    });
  }, 60_000);

  it("opens a PDF from { bytes, maxPages }", async () => {
    covers("command:media.paged.pdf.importPdf");
    const out = (await h.objects.invoke(IMPORT_PDF_COMMAND, {
      bytes: pdf,
      maxPages: 1,
    })) as { pageCount: number };
    expect(out.pageCount).toBe(1);
  }, 60_000);
});
