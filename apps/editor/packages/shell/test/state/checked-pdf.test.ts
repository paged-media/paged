/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// A checked PDF is the exported PDF (ADR 1258): the same options at the same
// revision hand over the check's file; anything else exports anew.

import { describe, expect, test } from "bun:test";

import type {
  CanvasClient,
  ExportPdfWireOptions,
  PdfExportResult,
} from "@paged-media/client";

import { exportCheckedPdf } from "../../src/state/checked-pdf";
import { createEditorScope } from "../../src/state/editor-scope";
import { runPdfCheck } from "../../src/state/pdf-check";

const JOB = {
  standard: "pdf-x4",
  profile: null,
  pages: null,
  dataSet: null,
  links: null,
} as never;
const X4: ExportPdfWireOptions = { standard: "pdf-x4" };

function engine() {
  const now = { docId: "doc-1", revision: 1 };
  let exports = 0;
  let fail = false;
  let open = false;
  const client = {
    settleForPdf: () => {
      if (open) now.revision += 1;
      open = false;
      return Promise.resolve();
    },
    get documentRevision() {
      return { ...now };
    },
    exportPdf: (): Promise<PdfExportResult> => {
      exports += 1;
      if (fail) return Promise.reject(new Error("no"));
      return Promise.resolve({
        bytes: new Uint8Array([exports]),
        diagnostics: [],
        findings: [],
        revision: { ...now },
        job: null,
      });
    },
  } as unknown as CanvasClient;
  return {
    client,
    now,
    exports: () => exports,
    editInModule: () => {
      open = true;
    },
    failNext: () => {
      fail = true;
    },
  };
}

const check = (e: ReturnType<typeof engine>, options = X4) =>
  runPdfCheck(createEditorScope(), e.client, JOB, options);

describe("an export after a check", () => {
  test("the same job at the same revision: the checked file, no second export", async () => {
    const e = engine();
    await check(e);
    const out = await exportCheckedPdf(e.client, { ...X4 }, {});
    expect(out.bytes).toEqual(new Uint8Array([1]));
    expect(e.exports()).toBe(1);
  });

  test("an edit, another option, another document, or no check: a new export", async () => {
    const edited = engine();
    await check(edited);
    edited.now.revision += 1;
    await exportCheckedPdf(edited.client, X4, {});
    expect(edited.exports()).toBe(2);

    const other = engine();
    await check(other);
    await exportCheckedPdf(other.client, { ...X4, pageFrom: 0, pageTo: 0 }, {});
    expect(other.exports()).toBe(2);

    const opened = engine();
    await check(opened);
    opened.now.docId = "doc-2";
    await exportCheckedPdf(opened.client, X4, {});
    expect(opened.exports()).toBe(2);

    const unchecked = engine();
    await exportCheckedPdf(unchecked.client, X4, {});
    expect(unchecked.exports()).toBe(1);
  });

  test("work still open in a module since the check: a new export, with it", async () => {
    const e = engine();
    await check(e);
    e.editInModule();
    await exportCheckedPdf(e.client, X4, {});
    expect(e.exports()).toBe(2);
  });

  test("a check that fails leaves no earlier file behind", async () => {
    const e = engine();
    await check(e);
    e.failNext();
    await check(e).catch(() => undefined);
    await exportCheckedPdf(e.client, X4, {}).catch(() => undefined);
    expect(e.exports()).toBe(3);
  });
});
