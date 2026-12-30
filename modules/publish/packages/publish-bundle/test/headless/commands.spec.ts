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

// The publish bundle's typed commands through `host.objects.invoke`, on the
// real engine (the published canvas-wasm, headless) — the path the Node CLI
// takes for `paged export --format pdf|idml|paged` and `paged import`.
// Args are validated against the bundle's schema before the handler runs
// (never coerced), and every exporter answers the one ExportResult shape.

import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  applyDefaults,
  createHeadlessHost,
  validateValue,
  type HeadlessHost,
} from "@paged-media/plugin-sdk";
import type { ValueType } from "@paged-media/plugin-api";
import { buildFixtureIdml, covers } from "@paged-media/test-kit";

import { publishBundle } from "../../src/activate";
import {
  EXPORT_IDML_COMMAND,
  EXPORT_PAGED_COMMAND,
  EXPORT_PDF_ARGS_TYPE,
  EXPORT_PDF_COMMAND,
  EXPORT_RESULT_TYPE,
  IMPORT_IDML_COMMAND,
  PDF_EXPORT_DEFAULTS,
  type ExportResult,
  parsePageRange,
  pdfExportArgs,
  pdfWireOptions,
  type PdfExportArgs,
  PREFLIGHT_COMMAND,
  type PreflightResult,
} from "../../src/commands";
import preflightResultType from "../../schema/preflight-result.json";
import importResult from "../../schema/import-result.json";
import exportPdfArgsFile from "../../schema/export-pdf.args.json";
import exportIdmlArgsFile from "../../schema/export-idml.args.json";
import importIdmlArgsFile from "../../schema/import-idml.args.json";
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
let pageCount: number;

beforeEach(async () => {
  h = await createHeadlessHost({ resolveFrom: ENGINE_ANCHOR });
  h.loadBundle(publishBundle);
  const out = (await h.objects.invoke(IMPORT_IDML_COMMAND, {
    bytes: new Uint8Array(readFileSync(IDML)),
    name: "navigation",
  })) as { pages: string[] };
  expect(validateValue(importResult as ValueType, out)).toBeNull();
  pageCount = out.pages.length;
}, 60_000);

afterEach(() => h.dispose());

const head = (b: Uint8Array, n: number) =>
  new TextDecoder().decode(b.subarray(0, n));

describe("[plugin-publish.typed-commands] import and export as typed commands", () => {
  it("lists five typed commands carrying the schema files' types", async () => {
    const mine = (await h.objects.commands()).filter(
      (c) => c.owner === "media.paged.publish",
    );
    expect(mine.map((c) => c.id).sort()).toEqual(
      [
        EXPORT_IDML_COMMAND,
        EXPORT_PAGED_COMMAND,
        EXPORT_PDF_COMMAND,
        IMPORT_IDML_COMMAND,
        PREFLIGHT_COMMAND,
      ].sort(),
    );
    const pdf = mine.find((c) => c.id === EXPORT_PDF_COMMAND)!;
    expect(pdf.args).toEqual(EXPORT_PDF_ARGS_TYPE);
    expect(pdf.result).toEqual(EXPORT_RESULT_TYPE);
  });

  it("importIdml opens the document and answers its pages", async () => {
    covers("command:media.paged.publish.importIdml");
    expect(pageCount).toBeGreaterThan(0);
    expect(await h.objects.query("page")).toHaveLength(pageCount);
  });

  it("exportPdf with the defaults writes a PDF of every page in the ExportResult shape", async () => {
    covers("command:media.paged.publish.exportPdf");
    expect(
      validateValue(EXPORT_PDF_ARGS_TYPE, { ...PDF_EXPORT_DEFAULTS }),
    ).toBeNull();
    const out = (await h.objects.invoke(
      EXPORT_PDF_COMMAND,
      pdfExportArgs(),
    )) as ExportResult;
    expect(validateValue(EXPORT_RESULT_TYPE, out)).toBeNull();
    expect(head(out.bytes, 5)).toBe("%PDF-");
    expect(out.mimeType).toBe("application/pdf");
    expect(out.fileName).toMatch(/\.pdf$/);
    expect(out.pageCount).toBe(pageCount);
  }, 60_000);

  it("exportPdf honours a page range and a title", async () => {
    covers("command:media.paged.publish.exportPdf");
    const one = (await h.objects.invoke(
      EXPORT_PDF_COMMAND,
      pdfExportArgs({ pages: "1", title: "One page" }),
    )) as ExportResult;
    expect(head(one.bytes, 5)).toBe("%PDF-");
    expect(one.pageCount).toBe(1);
    expect(new TextDecoder("latin1").decode(one.bytes)).toContain("One page");
    // PDF/X-4 without an output intent is refused before the engine runs.
    await expect(
      h.objects.invoke(
        EXPORT_PDF_COMMAND,
        pdfExportArgs({ standard: "pdfx4" }),
      ),
    ).rejects.toThrow(/invalidValue/);
  }, 60_000);

  it("refuses args outside the schema, or a range the schema cannot carry — never coerced", async () => {
    covers(
      "command:media.paged.publish.exportPdf",
      "command:media.paged.publish.importIdml",
    );
    await expect(
      h.objects.invoke(EXPORT_PDF_COMMAND, { pages: 3 }),
    ).rejects.toThrow(/invalidValue/);
    await expect(
      h.objects.invoke(
        EXPORT_PDF_COMMAND,
        pdfExportArgs({ standard: "pdf20" as never }),
      ),
    ).rejects.toThrow(/invalidValue/);
    await expect(
      h.objects.invoke(EXPORT_PDF_COMMAND, {
        ...pdfExportArgs(),
        cropMarks: "yes",
      }),
    ).rejects.toThrow(/invalidValue/);
    await expect(
      h.objects.invoke(EXPORT_PDF_COMMAND, pdfExportArgs({ pages: "3-1" })),
    ).rejects.toThrow(/invalidValue/);
    await expect(
      h.objects.invoke(EXPORT_PDF_COMMAND, pdfExportArgs({ bleed: [9, 9] })),
    ).rejects.toThrow(/invalidValue/);
    await expect(
      h.objects.invoke(EXPORT_PDF_COMMAND, { downsamplePpi: 0 }),
    ).rejects.toThrow(/invalidValue/);
    await expect(h.objects.invoke(IMPORT_IDML_COMMAND, {})).rejects.toThrow(
      /invalidValue/,
    );
    await expect(
      h.objects.invoke(IMPORT_IDML_COMMAND, { bytes: "x", name: "x" }),
    ).rejects.toThrow(/invalidValue/);
  });

  it("exportIdml and exportPaged answer the same shape; the .paged reopens", async () => {
    covers(
      "command:media.paged.publish.exportIdml",
      "command:media.paged.publish.exportPaged",
    );
    const idml = (await h.objects.invoke(
      EXPORT_IDML_COMMAND,
      {},
    )) as ExportResult;
    expect(validateValue(EXPORT_RESULT_TYPE, idml)).toBeNull();
    expect(head(idml.bytes, 2)).toBe("PK");
    expect(idml.fileName).toMatch(/\.idml$/);
    expect(idml.pageCount).toBe(pageCount);
    const paged = (await h.objects.invoke(
      EXPORT_PAGED_COMMAND,
      {},
    )) as ExportResult;
    expect(validateValue(EXPORT_RESULT_TYPE, paged)).toBeNull();
    expect(await h.load(paged.bytes)).toHaveLength(pageCount);
  }, 60_000);

  it("the File ▸ Export exporter shares the typed command's path", async () => {
    covers("exporter:media.paged.publish.exporter.idml");
    const [exporter] = h.exportersContributed();
    const r = await exporter!.export();
    expect(r).not.toBeNull();
    expect(head(r!.bytes, 2)).toBe("PK");
    expect(r!.fileName).toMatch(/\.idml$/);
  });
});

describe("[plugin-publish.typed-commands] page ranges", () => {
  it("maps 1-based ranges onto the engine's 0-based inclusive ones", () => {
    expect(parsePageRange("")).toEqual({ pageFrom: null, pageTo: null });
    expect(parsePageRange("all")).toEqual({ pageFrom: null, pageTo: null });
    expect(parsePageRange("3")).toEqual({ pageFrom: 2, pageTo: 2 });
    expect(parsePageRange("2 - 5")).toEqual({ pageFrom: 1, pageTo: 4 });
    expect(() => parsePageRange("0")).toThrow(/invalidValue/);
    expect(() => parsePageRange("a-b")).toThrow(/invalidValue/);
  });
});

describe("[plugin-publish.typed-commands] partial args: struct defaults and optional fields (SDK 0.2.43)", () => {
  type Fields = Record<string, { default?: unknown; optional?: true }>;
  const pdfFields = (exportPdfArgsFile as { fields: Fields }).fields;

  it("PDF_EXPORT_DEFAULTS is exactly the schema file's defaults; every other field is optional", () => {
    const defaults = Object.fromEntries(
      Object.entries(pdfFields)
        .filter(([, f]) => "default" in f)
        .map(([k, f]) => [k, f.default]),
    );
    expect(PDF_EXPORT_DEFAULTS).toEqual(defaults);
    for (const [k, f] of Object.entries(pdfFields))
      expect("default" in f || f.optional === true, k).toBe(true);
    expect(applyDefaults(EXPORT_PDF_ARGS_TYPE, {})).toEqual(
      PDF_EXPORT_DEFAULTS,
    );
    expect(validateValue(EXPORT_PDF_ARGS_TYPE, {})).toBeNull();
    // The other commands: linkBase optional, import's bytes required, name defaulted.
    expect(
      (exportIdmlArgsFile as { fields: Fields }).fields.linkBase!.optional,
    ).toBe(true);
    const imp = (importIdmlArgsFile as { fields: Fields }).fields;
    expect("default" in imp.bytes! || imp.bytes!.optional).toBeFalsy();
    expect(imp.name!.default).toBe("document.idml");
  });

  it("an absent optional field is 'not set' on the wire, never a stand-in value", () => {
    const wire = pdfWireOptions(
      applyDefaults(EXPORT_PDF_ARGS_TYPE, {}) as PdfExportArgs,
    );
    expect(wire).toMatchObject({
      standard: "pdf17",
      outputIntentProfile: null,
      outputCondition: null,
      pageFrom: null,
      pageTo: null,
      marksOffsetPt: null,
      bleedOverridePt: null,
      downsamplePpi: null,
      effectDpi: 150,
      effectCompression: null,
      colorDestination: null,
      richBlack: null,
      iccProfiles: null,
      title: null,
      bookmarks: false,
      tagged: false,
    });
    // A present marksOffset of 0 is a real offset, not "the engine's default".
    expect(
      pdfWireOptions({ ...PDF_EXPORT_DEFAULTS, marksOffset: 0 }).marksOffsetPt,
    ).toBe(0);
  });

  it("exportPdf with {} — the defaults fill in — writes every page", async () => {
    covers("command:media.paged.publish.exportPdf");
    const out = (await h.objects.invoke(
      EXPORT_PDF_COMMAND,
      {},
    )) as ExportResult;
    expect(head(out.bytes, 5)).toBe("%PDF-");
    expect(out.pageCount).toBe(pageCount);
  }, 60_000);

  it("exportPdf carries bookmarks (the outline) and tagged PDF, both off by default", async () => {
    covers("command:media.paged.publish.exportPdf");
    const text = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
    const plain = text(
      ((await h.objects.invoke(EXPORT_PDF_COMMAND, {})) as ExportResult).bytes,
    );
    expect(plain).not.toContain("/StructTreeRoot");
    expect(plain).not.toContain("/Outlines");
    const both = text(
      (
        (await h.objects.invoke(EXPORT_PDF_COMMAND, {
          bookmarks: true,
          tagged: true,
        })) as ExportResult
      ).bytes,
    );
    expect(both).toContain("/StructTreeRoot");
    expect(both).toContain("/MarkInfo");
    expect(both).toContain("/Outlines");
    expect(pdfWireOptions(pdfExportArgs({ tagged: true }))).toMatchObject({
      bookmarks: false,
      tagged: true,
    });
  }, 60_000);

  it("preflight answers the document's and the exporter's findings without the bytes", async () => {
    covers("command:media.paged.publish.preflight");
    const out = (await h.objects.invoke(PREFLIGHT_COMMAND, {
      pages: "1",
    })) as PreflightResult;
    expect(validateValue(preflightResultType as ValueType, out)).toBeNull();
    expect(out.pageCount).toBe(1);
    expect(out.errors).toBe(
      out.findings.filter((f) => f.severity === "error").length,
    );
    expect(out.ok).toBe(out.errors === 0);
    expect("bytes" in out).toBe(false);
    // The exporter's option checks hold for preflight too.
    await expect(
      h.objects.invoke(PREFLIGHT_COMMAND, { standard: "pdfx4" }),
    ).rejects.toThrow(/outputIntentProfile/);
  }, 60_000);

  it("exportPdf with only { pages, title }", async () => {
    covers("command:media.paged.publish.exportPdf");
    const out = (await h.objects.invoke(EXPORT_PDF_COMMAND, {
      pages: "1",
      title: "Partial",
    })) as ExportResult;
    expect(out.pageCount).toBe(1);
    expect(new TextDecoder("latin1").decode(out.bytes)).toContain("Partial");
  }, 60_000);

  it("an export names and counts the document it was asked of, though another is on screen when it ends", async () => {
    const asked = h.documents.activeId()!;
    const other = await h.documents.openBeside(
      buildFixtureIdml({ name: "other", pages: [{ id: "p1", items: [] }] }),
    );
    expect(pageCount).not.toBe(1);
    const client = h.host.editor.client as unknown as {
      send(m: { kind: string }): Promise<unknown>;
    };
    const send = client.send;
    for (const [command, first] of [
      [EXPORT_IDML_COMMAND, "exportIdml"],
      [EXPORT_PAGED_COMMAND, "exportPaged"],
      [EXPORT_PDF_COMMAND, "exportPdfBegin"],
    ] as const) {
      await h.documents.show(asked);
      const calm = (await h.objects.invoke(command, {})) as ExportResult;
      expect(calm.pageCount).toBe(pageCount);
      // The other document comes on screen while the engine writes.
      client.send = async (m) => {
        const reply = await send.call(client, m);
        if (m.kind === first) await h.documents.show(other);
        return reply;
      };
      const out = (await h.objects
        .invoke(command, {})
        .finally(() => (client.send = send))) as ExportResult;
      expect(h.documents.activeId(), command).toBe(other);
      expect(out.pageCount, command).toBe(pageCount);
      expect(out.fileName, command).toBe(calm.fileName);
      expect(out.bytes.length, command).toBe(calm.bytes.length);
    }
  }, 60_000);

  it("importIdml with only the bytes (name defaults)", async () => {
    covers("command:media.paged.publish.importIdml");
    const out = (await h.objects.invoke(IMPORT_IDML_COMMAND, {
      bytes: new Uint8Array(readFileSync(IDML)),
    })) as { pages: string[] };
    expect(out.pages).toHaveLength(pageCount);
  }, 60_000);
});
