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

// paged.publish TYPED COMMANDS (plugin-sdk ADR 323): import and export as
// commands whose arguments and results carry value types, so the Node CLI
// (`paged export --format pdf …`), Boa scripts and a generated options form
// call them with validated args — `host.objects.invoke` checks the args
// against the schema before the handler runs, and never coerces.
//
//   media.paged.publish.exportPdf    PDF options          → ExportResult
//   media.paged.publish.exportIdml   { linkBase? }        → ExportResult
//   media.paged.publish.exportPaged  {}                   → ExportResult
//   media.paged.publish.importIdml   { bytes, name? }     → { pages }
//   media.paged.publish.preflight    PDF options          → PreflightResult
//
// Every exporter answers ONE result shape (`schema/export-result.json`), so
// a caller writes `bytes` to `fileName` and reports `diagnostics` without
// knowing the format. The plugin has no editable state of its own, so it
// contributes no object kinds.
//
// Struct fields are `optional` or carry a `default` (SDK 0.2.43,
// `StructField`): `host.objects.invoke` fills the defaults before the
// handler runs, so a caller passes only what it means (`{}` exports every
// page with the defaults); an absent optional field means "not set", never a
// stand-in value. `PDF_EXPORT_DEFAULTS` is read from the schema file.
//
// `preflight` answers what the engine's preflight finds in the document
// (`paged.preflight`, engine ADR 1352: what `paged preflight` reports) and
// what the PDF exporter adds with the same options, without the bytes; `ok`
// when none of them is an error.

import type {
  BundleHost,
  LossEntry,
  ObjectModelHandle,
  TypedCommandContribution,
  ValueType,
} from "@paged-media/plugin-api";

import { lossDiagnostics } from "@paged-media/plugin-sdk";
import { defineMessages, t } from "@paged-media/strings";

import exportResult from "../schema/export-result.json";
import exportPdfArgs from "../schema/export-pdf.args.json";
import exportIdmlArgs from "../schema/export-idml.args.json";
import exportPagedArgs from "../schema/export-paged.args.json";
import importIdmlArgs from "../schema/import-idml.args.json";
import importResult from "../schema/import-result.json";
import preflightResult from "../schema/preflight-result.json";

/** The commands' titles and refusals, in the editor's locale. */
const M = defineMessages("publish.commands", {
  exportPdf: "Export PDF",
  exportIdml: "Export IDML",
  savePaged: "Save as .paged",
  openIdml: "Open IDML",
  preflight: "Preflight",
  pagesNotRange: `pages "{pages}" is not "all", "n" or "a-b"`,
  pagesNotAscending: `pages "{pages}" is not an ascending 1-based range`,
  bleedFour: "bleed is [top, inside, bottom, outside]",
  bleedRange: "bleed values are 0–432 pt",
  marksOffsetRange: "marksOffset is 0–72 pt",
  downsampleRange: "downsamplePpi is 1–2400 (absent = never resample)",
  jpegQualityRange: "jpegQuality is 1–100",
  effectDpiRange: "effectDpi is 36–1200",
  pdfx4Profile:
    "{standard} needs an outputIntentProfile (a registered profile name)",
  hostDeclined: "the host declined to open {name}",
  hostCannotOpen: "this host cannot open a document",
  hostCannotExportPdf: "this host cannot export a PDF",
});

export const EXPORT_PDF_COMMAND = "media.paged.publish.exportPdf";
export const EXPORT_IDML_COMMAND = "media.paged.publish.exportIdml";
export const EXPORT_PAGED_COMMAND = "media.paged.publish.exportPaged";
export const IMPORT_IDML_COMMAND = "media.paged.publish.importIdml";
export const PREFLIGHT_COMMAND = "media.paged.publish.preflight";

export const EXPORT_RESULT_TYPE = exportResult as ValueType;
export const EXPORT_PDF_ARGS_TYPE = exportPdfArgs as ValueType;

/** The engine's PDF export options as this bundle fills them: every field
 *  of the wire's `ExportPdfWireOptions` it sets, none optional. */
export interface PdfWireOptions {
  standard: string | null;
  flattener: string | null;
  flattenerPreset: string | null;
  flattenText: string | null;
  outputIntentProfile: string | null;
  outputCondition: string | null;
  colorPolicy: string | null;
  colorDestination: string | null;
  richBlack: boolean | null;
  iccProfiles: string | null;
  pageFrom: number | null;
  pageTo: number | null;
  cropMarks: boolean;
  registrationMarks: boolean;
  colorBars: boolean;
  pageInfo: boolean;
  marksOffsetPt: number | null;
  bleedOverridePt: [number, number, number, number] | null;
  downsamplePpi: number | null;
  downsampleAbovePpi: number | null;
  grayDownsamplePpi: number | null;
  grayDownsampleAbovePpi: number | null;
  monoDownsamplePpi: number | null;
  monoDownsampleAbovePpi: number | null;
  imageCompression: string | null;
  jpegQuality: number | null;
  fontSubsetBelow: number | null;
  pdfVersion: string | null;
  hyperlinks: boolean | null;
  includeSlug: boolean;
  effectDpi: number | null;
  effectCompression: string | null;
  restrictedFontPolicy: string | null;
  title: string | null;
  bookmarks: boolean;
  tagged: boolean;
}

/** One exporter diagnostic; `page` is 1-based, 0 = the whole document.
 *  `items` are the page items it stood on, when the exporter names them
 *  (an IDML loss entry's `items`), so a report can go to them. */
export interface ExportDiagnostic {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  page: number;
  items?: string[];
}

/** What every exporter command answers (`schema/export-result.json`). */
export interface ExportResult {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  pageCount: number;
  diagnostics: ExportDiagnostic[];
}

/** `media.paged.publish.exportPdf`'s args (`schema/export-pdf.args.json`)
 *  as the handler sees them: `host.objects.invoke` has filled every
 *  defaulted field; an OPTIONAL field is absent when not given, which means
 *  "not set" (the engine's or the document's own value) — never a stand-in. */
export interface PdfExportArgs {
  /** `pdf17` (PDF 1.7), `pdfx4` (PDF/X-4), `pdfx1a` (PDF/X-1a:2001) or
   *  `pdfx3` (PDF/X-3:2002); every PDF/X level needs `outputIntentProfile`. */
  standard: "pdf17" | "pdfx4" | "pdfx1a" | "pdfx3";
  /** How a `pdfx1a` or `pdfx3` export flattens transparency (engine ADR
   *  1336); absent = none, and a document that holds any is refused. */
  flattener?: "vector" | "raster";
  /** The flattener's resolutions; absent = `high`. */
  flattenerPreset?: "high" | "medium" | "low";
  /** Text on a flattened page; absent = `live`. */
  flattenText?: "live" | "outlines";
  /** 1-based page range: `"all"`, `"3"`, `"2-5"`; absent = every page. */
  pages?: string;
  /** Output-intent profile name; absent = the working CMYK space. */
  outputIntentProfile?: string;
  /** Output condition text for the OutputIntent; absent = none. */
  outputCondition?: string;
  colorPolicy: "preserveNumbers" | "convertToDestination";
  /** Engine ADR 1377 — where `convertToDestination` converts colours;
   *  absent = `outputIntent` (its CMYK). `srgb`: every colour as the sRGB
   *  the document shows. */
  colorDestination?: "outputIntent" | "srgb";
  /** Engine ADR 1377 — under `srgb`, 100 % black ink as RGB black. */
  richBlack: boolean;
  /** Engine ADR 1377 — which colour spaces carry their ICC profile;
   *  absent = `all`. */
  iccProfiles?: "all" | "rgb" | "tagged" | "none";
  cropMarks: boolean;
  registrationMarks: boolean;
  colorBars: boolean;
  pageInfo: boolean;
  /** Printer's-marks offset from the trim, pt (0–72); absent = the engine's default. */
  marksOffset?: number;
  /** [top, inside, bottom, outside] pt; absent = the document's bleed. */
  bleed?: number[];
  /** Resample images above this effective ppi (1–2400); absent = never. */
  downsamplePpi?: number;
  /** Engine ADR 1355 — the effective ppi above which a colour picture is
   *  resampled; absent = 1.25 × downsamplePpi. */
  downsampleAbovePpi?: number;
  /** Greyscale pictures' target and threshold; absent = the colour ones. */
  grayDownsamplePpi?: number;
  grayDownsampleAbovePpi?: number;
  /** Monochrome pictures' target and threshold; absent = never resampled. */
  monoDownsamplePpi?: number;
  monoDownsampleAbovePpi?: number;
  /** How pictures are compressed; absent = `keep` (a JPEG passes through,
   *  the rest is lossless). */
  imageCompression?: "keep" | "zip" | "jpeg" | "auto";
  /** JPEG quality (1–100) where a picture is JPEG-encoded; absent = 90. */
  jpegQuality?: number;
  /** Embed a font whole when at least this % of its glyphs is used;
   *  absent = always subset. */
  fontSubsetBelow?: number;
  /** A plain PDF's header version; absent = 1.7. */
  pdfVersion?: "1.4" | "1.5" | "1.6" | "1.7";
  /** The document's hyperlinks as Link annotations. */
  hyperlinks: boolean;
  /** The document's slug inside the media box. */
  includeSlug: boolean;
  /** Raster resolution of effect soft masks, ppi. */
  effectDpi: number;
  /** Engine ADR 1377 — how effect rasters are compressed; absent = `zip`
   *  (lossless). `jpeg` uses `jpegQuality`. */
  effectCompression?: "zip" | "jpeg";
  restrictedFontPolicy: "outline" | "fail";
  /** Document title (Info / XMP); absent = none. */
  title?: string;
  /** Write the document's bookmarks as the PDF's outline (engine ADR 171). */
  bookmarks: boolean;
  /** Create a tagged PDF: stories and their paragraphs as the logical
   *  structure, with `/MarkInfo` and `/Lang` (engine ADR 182). */
  tagged: boolean;
}

/** The fields the schema DEFAULTS (every other field is optional). */
export type PdfExportDefaults = Pick<
  PdfExportArgs,
  | "standard"
  | "colorPolicy"
  | "cropMarks"
  | "registrationMarks"
  | "colorBars"
  | "pageInfo"
  | "effectDpi"
  | "restrictedFontPolicy"
  | "bookmarks"
  | "tagged"
  | "hyperlinks"
  | "includeSlug"
  | "richBlack"
>;

/** The schema's struct-field defaults, read from `schema/export-pdf.args.json`
 *  (the ONE source the manifest, the CLI's options form and
 *  `host.objects.invoke` all see). */
export const PDF_EXPORT_DEFAULTS: Readonly<PdfExportDefaults> = Object.freeze(
  Object.fromEntries(
    Object.entries(
      (exportPdfArgs as { fields: Record<string, { default?: unknown }> })
        .fields,
    )
      .filter(([, f]) => "default" in f)
      .map(([k, f]) => [k, f.default]),
  ) as unknown as PdfExportDefaults,
);

/** The defaults with `overrides` applied: a complete, valid args record
 *  (what `invoke` hands the handler for the same partial args). */
export function pdfExportArgs(
  overrides: Partial<PdfExportArgs> = {},
): PdfExportArgs {
  return {
    ...PDF_EXPORT_DEFAULTS,
    ...overrides,
    ...(overrides.bleed ? { bleed: [...overrides.bleed] } : {}),
  };
}

/** A refusal the registry reports as `invalidValue: …` (the code prefix
 *  `host.objects.invoke` uses for every refusal). */
function invalid(reason: string): Error {
  return new Error(`invalidValue: ${reason}`);
}

/** Parse a 1-based page range into the engine's 0-based inclusive one. */
export function parsePageRange(pages: string): {
  pageFrom: number | null;
  pageTo: number | null;
} {
  const range = pages.trim().toLowerCase();
  if (range === "" || range === "all") return { pageFrom: null, pageTo: null };
  const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(range);
  if (!m) throw invalid(t(M.pagesNotRange, { pages }));
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : Number(m[2]);
  if (from < 1 || to < from) throw invalid(t(M.pagesNotAscending, { pages }));
  return { pageFrom: from - 1, pageTo: to - 1 };
}

/** The checked args as the engine's wire options. Ranges a struct field
 *  cannot carry (ADR 132 puts `range` on rows) are checked here. */
export function pdfWireOptions(args: PdfExportArgs): PdfWireOptions {
  const { bleed, marksOffset, downsamplePpi } = args;
  if (bleed !== undefined && bleed.length !== 4) throw invalid(t(M.bleedFour));
  if (bleed?.some((b) => b < 0 || b > 432)) throw invalid(t(M.bleedRange));
  if (marksOffset !== undefined && (marksOffset < 0 || marksOffset > 72))
    throw invalid(t(M.marksOffsetRange));
  if (
    downsamplePpi !== undefined &&
    (downsamplePpi < 1 || downsamplePpi > 2400)
  ) {
    throw invalid(t(M.downsampleRange));
  }
  if (args.effectDpi < 36 || args.effectDpi > 1200)
    throw invalid(t(M.effectDpiRange));
  for (const ppi of [
    args.downsampleAbovePpi,
    args.grayDownsamplePpi,
    args.grayDownsampleAbovePpi,
    args.monoDownsamplePpi,
    args.monoDownsampleAbovePpi,
  ]) {
    if (ppi !== undefined && (ppi < 1 || ppi > 2400))
      throw invalid(t(M.downsampleRange));
  }
  if (
    args.jpegQuality !== undefined &&
    (args.jpegQuality < 1 || args.jpegQuality > 100)
  )
    throw invalid(t(M.jpegQualityRange));
  const text = (s: string | undefined): string | null =>
    s === undefined || s === "" ? null : s;
  const outputIntentProfile = text(args.outputIntentProfile);
  if (args.standard !== "pdf17" && outputIntentProfile === null) {
    throw invalid(t(M.pdfx4Profile, { standard: args.standard }));
  }
  return {
    standard: args.standard,
    flattener: args.flattener ?? null,
    flattenerPreset: args.flattenerPreset ?? null,
    flattenText: args.flattenText ?? null,
    outputIntentProfile,
    outputCondition: text(args.outputCondition),
    colorPolicy: args.colorPolicy,
    colorDestination: args.colorDestination ?? null,
    richBlack: args.richBlack ? true : null,
    iccProfiles: args.iccProfiles ?? null,
    ...parsePageRange(args.pages ?? ""),
    cropMarks: args.cropMarks,
    registrationMarks: args.registrationMarks,
    colorBars: args.colorBars,
    pageInfo: args.pageInfo,
    marksOffsetPt: marksOffset ?? null,
    bleedOverridePt: bleed ? (bleed as [number, number, number, number]) : null,
    downsamplePpi: downsamplePpi ?? null,
    downsampleAbovePpi: args.downsampleAbovePpi ?? null,
    grayDownsamplePpi: args.grayDownsamplePpi ?? null,
    grayDownsampleAbovePpi: args.grayDownsampleAbovePpi ?? null,
    monoDownsamplePpi: args.monoDownsamplePpi ?? null,
    monoDownsampleAbovePpi: args.monoDownsampleAbovePpi ?? null,
    imageCompression: args.imageCompression ?? null,
    jpegQuality: args.jpegQuality ?? null,
    fontSubsetBelow: args.fontSubsetBelow ?? null,
    pdfVersion: args.pdfVersion ?? null,
    hyperlinks: args.hyperlinks ? null : false,
    includeSlug: args.includeSlug,
    effectDpi: args.effectDpi,
    effectCompression: args.effectCompression ?? null,
    restrictedFontPolicy: args.restrictedFontPolicy,
    title: text(args.title),
    bookmarks: args.bookmarks,
    tagged: args.tagged,
  };
}

function severityOf(s: string): ExportDiagnostic["severity"] {
  return s === "error" || s === "warning" ? s : "info";
}

// An export takes its time, and another document may be on screen when it is
// done. Its name and its page count are asked for together with it, so they
// are those of the document that was exported.

/** The document's name for an output file, from the engine's meta. */
async function baseName(host: BundleHost): Promise<string> {
  try {
    const meta = (await host.document.meta()) as {
      documentName?: string | null;
      name?: string | null;
    };
    const n = (meta.documentName ?? meta.name ?? "").trim();
    return n === "" ? "document" : n.replace(/\.(idml|paged|pdf)$/i, "");
  } catch {
    return "document";
  }
}

/** Export the active document to PDF through the host's export door
 *  (`host.documents.exportPdf`: the engine's session, begin → one page per
 *  call → finish, cancelled on failure). */
export async function exportPdf(
  host: BundleHost,
  args: PdfExportArgs,
): Promise<ExportResult> {
  const options = pdfWireOptions(args);
  if (!host.supports("documents.exportPdf@1"))
    throw new Error(`failed: ${t(M.hostCannotExportPdf)}`);
  const name = baseName(host);
  const done = await host.documents.exportPdf(options).catch((err: unknown) => {
    throw new Error(
      `failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  });
  const diagnostics: ExportDiagnostic[] = [
    ...done.findings.map((f) => ({
      severity: severityOf(f.severity),
      code: f.code,
      message: f.message,
      page: f.pageIndex == null ? 0 : f.pageIndex + 1,
    })),
    // The flat list repeats findings as text; keep only what it adds.
    ...done.diagnostics
      .filter((d) => !done.findings.some((f) => d.includes(f.message)))
      .map((message) => ({
        severity: "info" as const,
        code: "pdf",
        message,
        page: 0,
      })),
  ];
  return {
    bytes: done.bytes,
    fileName: `${await name}.pdf`,
    mimeType: "application/pdf",
    pageCount: done.pageCount,
    diagnostics,
  };
}

/** What `preflight` answers (`schema/preflight-result.json`). */
export interface PreflightResult {
  /** No finding is an error. */
  ok: boolean;
  pageCount: number;
  errors: number;
  warnings: number;
  findings: ExportDiagnostic[];
}

/** What the exporter reports of the layout, which the engine's preflight
 *  has judged under its own rules. */
const JUDGED = new Set([
  "overset_text_dropped",
  "image_link_missing",
  "image_decode_failed",
  "image_content_unrenderable",
  "image_drawn_from_preview",
  "footnote_overflow",
  "font_substituted",
]);

/** What the engine's `basic` preflight finds on the pages `args` export. */
async function documentFindings(
  host: BundleHost,
  args: PdfExportArgs,
): Promise<ExportDiagnostic[]> {
  const { pageFrom, pageTo } = pdfWireOptions(args);
  const reply = await host.editor.client.send({
    kind: "executeScript",
    payload: { source: "paged.preflight()" },
  });
  if (reply.kind !== "scriptResult" || reply.payload.error)
    throw new Error(
      `failed: ${reply.kind === "scriptResult" ? reply.payload.error : reply.kind}`,
    );
  const report = JSON.parse(reply.payload.output[0] ?? "{}") as {
    findings?: {
      rule: string;
      severity: string;
      message: string;
      item?: string;
      page?: number;
    }[];
  };
  return (report.findings ?? [])
    .filter(
      ({ page }) =>
        page === undefined ||
        (page > (pageFrom ?? 0) && page <= (pageTo ?? Infinity) + 1),
    )
    .map((f) => ({
      severity: severityOf(f.severity),
      code: f.rule,
      message: f.message,
      page: f.page ?? 0,
      ...(f.item ? { items: [f.item.slice(f.item.indexOf(":") + 1)] } : {}),
    }));
}

/** Preflight the active document for a PDF with `args`: what stands wrong
 *  in it, and what the exporter adds, without the bytes. */
async function preflightForPdf(
  host: BundleHost,
  args: PdfExportArgs,
): Promise<PreflightResult> {
  const out = await exportPdf(host, args);
  const findings = [
    ...(await documentFindings(host, args)),
    ...out.diagnostics.filter((d) => !JUDGED.has(d.code)),
  ];
  const count = (s: ExportDiagnostic["severity"]) =>
    findings.filter((d) => d.severity === s).length;
  const errors = count("error");
  return {
    ok: errors === 0,
    pageCount: out.pageCount,
    errors,
    warnings: count("warning"),
    findings,
  };
}

/** Export the active document to IDML through the engine's writer. Every
 *  loss the engine reports becomes a diagnostic with the loss's own
 *  `idml.<area>.<what>` code (engine ADR 1097): a warning, or info for one
 *  that changes nothing InDesign shows (the SDK's `lossDiagnostics`). The
 *  entry passes through whole: its first page (1-based) and the items it
 *  stood on ride the diagnostic (`UXI-FIL-002`). */
export async function exportIdmlResult(
  host: BundleHost,
  linkBase?: string,
): Promise<ExportResult> {
  return (await exportIdmlWithLosses(host, linkBase)).result;
}

/** `exportIdmlResult` and the engine's loss entries themselves, for the
 *  host's compatibility report (editor ADR 1222). */
export async function exportIdmlWithLosses(
  host: BundleHost,
  linkBase?: string,
): Promise<{ result: ExportResult; lost: LossEntry[] }> {
  const [reply, name, pages] = await Promise.all([
    host.editor.client.send({
      kind: "exportIdml",
      payload: {
        linkBase: linkBase === undefined || linkBase === "" ? null : linkBase,
      },
    }),
    baseName(host),
    host.document.collection("pages"),
  ]);
  if (reply.kind === "exportIdmlFailed")
    throw new Error(`failed: ${reply.payload.error}`);
  if (reply.kind !== "idmlExported")
    throw new Error(`failed: unexpected reply ${reply.kind}`);
  const lost = reply.payload.lost ?? [];
  const result: ExportResult = {
    bytes: Uint8Array.from(reply.payload.idmlBytes),
    fileName: `${name}.idml`,
    mimeType: "application/vnd.adobe.indesign-idml-package",
    pageCount: pages.length,
    diagnostics: lost.map((loss) => {
      const [row] = lossDiagnostics([loss]);
      const first = loss.pages?.[0];
      return {
        severity: row!.severity,
        code: loss.code,
        message: row!.message,
        page: first === undefined ? 0 : first + 1,
        ...(loss.items?.length ? { items: [...loss.items] } : {}),
      };
    }),
  };
  return { result, lost };
}

/** Export the active document as a `.paged` container. */
async function exportPagedResult(host: BundleHost): Promise<ExportResult> {
  const write = async (): Promise<Uint8Array> => {
    if (host.supports("documents.exportPaged@1"))
      return host.documents.exportPaged();
    const reply = await host.editor.client.send({
      kind: "exportPaged",
      payload: {},
    });
    if (reply.kind === "pagedPartFailed")
      throw new Error(`failed: ${reply.payload.error}`);
    if (reply.kind !== "pagedExported")
      throw new Error(`failed: unexpected reply ${reply.kind}`);
    return Uint8Array.from(reply.payload.bytes);
  };
  const [bytes, name, pages] = await Promise.all([
    write(),
    baseName(host),
    host.document.collection("pages"),
  ]);
  return {
    bytes,
    fileName: `${name}.paged`,
    mimeType: "application/zip",
    pageCount: pages.length,
    diagnostics: [],
  };
}

/** Open IDML bytes as the active document: the native-document door (the
 *  editor), else the documents door (headless hosts, the Node CLI). */
export async function openIdml(
  host: BundleHost,
  bytes: Uint8Array,
  name: string,
): Promise<string[]> {
  if (host.supports("document.openNative@1")) {
    await host.nativeDocument.open(bytes);
  } else if (host.supports("documents.open@1")) {
    const r = await host.documents.open(bytes, { name });
    if (!r.opened) throw new Error(`failed: ${t(M.hostDeclined, { name })}`);
  } else {
    throw new Error(`failed: ${t(M.hostCannotOpen)}`);
  }
  return (await host.document.collection<{ selfId: string }>("pages")).map(
    (p) => p.selfId,
  );
}

/** Register the typed commands. */
export function contributePublishCommands(host: BundleHost): ObjectModelHandle {
  const commands: TypedCommandContribution[] = [
    {
      id: EXPORT_PDF_COMMAND,
      title: t(M.exportPdf),
      args: EXPORT_PDF_ARGS_TYPE,
      result: EXPORT_RESULT_TYPE,
      handler: (_ctx, args) => exportPdf(host, args as PdfExportArgs),
    },
    {
      id: EXPORT_IDML_COMMAND,
      title: t(M.exportIdml),
      args: exportIdmlArgs as ValueType,
      result: EXPORT_RESULT_TYPE,
      handler: (_ctx, args) =>
        exportIdmlResult(host, (args as { linkBase?: string }).linkBase),
    },
    {
      id: EXPORT_PAGED_COMMAND,
      title: t(M.savePaged),
      args: exportPagedArgs as ValueType,
      result: EXPORT_RESULT_TYPE,
      handler: () => exportPagedResult(host),
    },
    {
      id: IMPORT_IDML_COMMAND,
      title: t(M.openIdml),
      args: importIdmlArgs as ValueType,
      result: importResult as ValueType,
      async handler(_ctx, args) {
        const { bytes, name } = args as { bytes: Uint8Array; name: string };
        const pages = await openIdml(host, bytes, name);
        return { pages: pages.map((id) => `page:${id}`) };
      },
    },
    {
      id: PREFLIGHT_COMMAND,
      title: t(M.preflight),
      args: EXPORT_PDF_ARGS_TYPE,
      result: preflightResult as ValueType,
      handler: (_ctx, args) => preflightForPdf(host, args as PdfExportArgs),
    },
  ];
  return host.contribute.objectModel({ kinds: [], commands });
}
