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

// Place as vectors (publish ADR 658): one page of a PDF or an Illustrator
// file into the OPEN document as native page items — paths, clip groups,
// gradients, images, text frames — in one batch and one undo step, with
// a loss report. Where the page goes is the reader's answer, the same on
// every surface (publish ADR 662); the reader wasm lowers the page into an engine snippet,
// its text set in paragraphs as File ▸ Open reads them, which
// `pasteElements` grafts on top of the target page. Converting a placed PDF
// frame is the same placement under the frame's own transform, clipped to
// the frame, with the frame deleted in the same batch.
//
// The wasm and the fonts take their time, so each placement holds the
// document it was asked in (`hostHere`): what it reads, its batch and the
// amend of that batch are that document's.

import { hostHere } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import type {
  BundleHost,
  ElementId,
  MutationInput,
  MutationOutcome,
} from "@paged-media/plugin-api";

import { loadPdfReader, type PdfReader } from "../engine-loader";
import { lossLines, type LossLine } from "./losses";
import {
  refusalOf,
  type PdfInfo,
  type PlaceArgs,
  type Planned,
  type PlaceRequest,
  type PlaceResult,
} from "./ir";

const M = defineMessages("publish.pdfVectors", {
  noReader: "the PDF reader is not available",
  noDocument: "no document is open",
  noPage: "the document has no page to place onto",
  noSuchPage: "page {page} is not in the document",
  refused: "the document refused the placement: {why}",
  notPlaced: "the frame is not a placed PDF or Illustrator file",
  selectOne: "select one placed PDF or Illustrator frame",
  noBytes: "the placed file's bytes are not available yet",
});

/** How text lands. */
export type TextChoice = "frames" | "outlines";

/** `media.paged.pdf.placeVectors`' arguments (schema/place-vectors.args.json). */
export interface PlaceVectorsArgs extends PlaceArgs {
  bytes: Uint8Array;
  /** The page to place on; absent = the active page. */
  pageId?: string;
}

/** A PDF page's boxes (ISO 32000 §14.11.2). */
export type PageBox = NonNullable<PlaceRequest["page_box"]>;
export const PAGE_BOXES: readonly PageBox[] = [
  "crop",
  "trim",
  "bleed",
  "art",
  "media",
];

/** What placing a page would make, read before anything is placed (Direct
 *  Layout 13.10): the counts and the conversion exceptions. */
export interface PreviewVectorsResult {
  format: "pdf" | "ai";
  pageCount: number;
  counts: PlaceResult["counts"];
  losses: LossLine[];
  /** Font families the document lacks, which would land as outlines. */
  outlinedFonts: string[];
  /** The page it would land on: its id and its name (folio). */
  destination: { pageId: string; name: string };
}

/** What a placement did. */
export interface PlaceVectorsResult {
  placed: boolean;
  /** The pasted root (one group, or the one item the page held). */
  root: ElementId | null;
  format: "pdf" | "ai";
  pageCount: number;
  counts: PlaceResult["counts"];
  /** What could not be carried exactly, worded. */
  losses: LossLine[];
  /** Font families the document does not have that were drawn as
   *  outlines instead. */
  outlinedFonts: string[];
}

/** The reader, or a `failed:` throw. */
async function pdfReader(host: BundleHost): Promise<PdfReader> {
  const r = await loadPdfReader(host);
  if (!r) throw new Error(`failed: ${t(M.noReader)}`);
  return r;
}

/** The reader's answer, a refusal as `"<code>: <why>"`. */
function asked<T>(ask: () => T): T {
  try {
    return ask();
  } catch (err) {
    const r = refusalOf(err);
    throw new Error(`${r.code}: ${r.message}`);
  }
}

/** What a file is, or a throw that names why it cannot be read
 *  (`aiWithoutPdf: …` for an Illustrator file without PDF content). */
export async function inspectPdf(
  host: BundleHost,
  bytes: Uint8Array,
): Promise<PdfInfo> {
  const reader = await pdfReader(host);
  return asked(() => reader.inspect(bytes));
}

interface PageRow {
  selfId?: string;
  index?: number;
  name?: string;
  sizePt?: [number, number];
}

/** An id, which may be written as an address (a page's, `#2` by its number). */
const idOf = (address: string): string =>
  address.slice(address.indexOf(":") + 1);

/** Where a placement lands: the page and its size. */
async function targetPage(
  host: BundleHost,
  pageId?: string,
): Promise<{ id: string; name: string; size: [number, number] }> {
  const meta = await host.document.meta().catch(() => null);
  if (!meta) throw new Error(`failed: ${t(M.noDocument)}`);
  const rows = await host.document
    .collection<PageRow>("pages")
    .catch(() => [] as readonly PageRow[]);
  const wanted = pageId === undefined ? meta.activePage : idOf(pageId);
  const row =
    rows.find((r, i) => r.selfId === wanted || wanted === `#${i + 1}`) ??
    (pageId === undefined ? rows[0] : undefined);
  if (!row && pageId !== undefined)
    throw new Error(`invalidValue: ${t(M.noSuchPage, { page: idOf(pageId) })}`);
  if (!row?.selfId) throw new Error(`failed: ${t(M.noPage)}`);
  return {
    id: row.selfId,
    name: row.name ?? String(row.index ?? ""),
    size: row.sizePt ?? [612, 792],
  };
}

/** The families `families` names that the document cannot resolve (the
 *  `fonts` collection's `isMissing`, which the engine derives from what
 *  its build resolved). */
async function missingFamilies(
  host: BundleHost,
  families: readonly string[],
): Promise<string[]> {
  if (families.length === 0) return [];
  const rows = await host.document
    .collection<{ family: string; isMissing?: boolean }>("fonts")
    .catch(() => [] as readonly { family: string; isMissing?: boolean }[]);
  return rows
    .filter((r) => r.isMissing === true && families.includes(r.family))
    .map((r) => r.family);
}

/** A page item's own id (an element id may also name a text range). */
function rawId(id: ElementId): string | null {
  return typeof id.id === "string" ? id.id : null;
}

/** The first element a paste minted: its root. */
function rootOf(outcome: MutationOutcome): ElementId | null {
  if (!outcome.applied) return null;
  return outcome.minted?.[0]?.element ?? outcome.createdId ?? null;
}

/** Commit `ops` (one batch = one undo step), joining `amend` when given. */
async function commit(
  host: BundleHost,
  ops: MutationInput[],
  amend?: number,
): Promise<MutationOutcome> {
  const mutation: MutationInput =
    ops.length === 1 ? ops[0]! : { op: "batch", args: { ops } };
  return amend === undefined
    ? host.document.mutate(mutation)
    : host.document.mutate(mutation, { amend });
}

/**
 * Lower the page and paste it; then, when a family the frames name turns
 * out missing in the document, put the same page back with that text as
 * outlines — amending the same undo step, so one undo still takes the
 * whole placement away.
 */
async function pasteLowered(
  host: BundleHost,
  reader: PdfReader,
  bytes: Uint8Array,
  request: PlaceRequest,
  pageId: string,
  extra: MutationInput[],
): Promise<{
  result: PlaceResult;
  root: ElementId | null;
  outlinedFonts: string[];
}> {
  const result = asked(() => reader.place(bytes, request));
  const paste: MutationInput = {
    op: "pasteElements",
    args: { snippet: result.snippet, pageId },
  };
  const outcome = await commit(host, [paste, ...extra]);
  if (!outcome.applied) {
    throw new Error(
      `failed: ${t(M.refused, { why: JSON.stringify(outcome.error) })}`,
    );
  }
  let root = rootOf(outcome);
  const missing = await missingFamilies(host, result.fonts);
  if (missing.length === 0 || !root || outcome.appliedSeq === undefined) {
    return { result, root, outlinedFonts: [] };
  }
  let again: PlaceResult;
  try {
    again = reader.place(bytes, { ...request, missing_fonts: missing });
  } catch {
    return { result, root, outlinedFonts: [] };
  }
  const swap = await commit(
    host,
    [
      { op: "deleteItems", args: { items: [root] } },
      { op: "pasteElements", args: { snippet: again.snippet, pageId } },
    ],
    outcome.appliedSeq,
  );
  if (!swap.applied) return { result, root, outlinedFonts: [] };
  root = rootOf(swap);
  return { result: again, root, outlinedFonts: missing };
}

/** The reader's request for `args`, and the page it lands on. */
async function placeRequest(
  host: BundleHost,
  reader: PdfReader,
  { bytes, pageId, ...args }: PlaceVectorsArgs,
): Promise<Planned & { target: { id: string; name: string } }> {
  const target = await targetPage(host, pageId);
  const planned = asked(() => reader.placeRequest(bytes, args, target.size));
  return { ...planned, target };
}

/** What placing page `args.page` would make, placing nothing: the counts
 *  and the conversion exceptions (Direct Layout 13.10). */
export async function previewVectors(
  host: BundleHost,
  args: PlaceVectorsArgs,
): Promise<PreviewVectorsResult> {
  const here = hostHere(host);
  const reader = await pdfReader(host);
  const { info, request, target } = await placeRequest(here, reader, args);
  const result = asked(() => reader.place(args.bytes, request));
  const outlinedFonts = await missingFamilies(here, result.fonts);
  return {
    format: info.format,
    pageCount: info.pages.length,
    counts: result.counts,
    losses: lossLines(result.losses, info, outlinedFonts),
    outlinedFonts,
    destination: { pageId: target.id, name: target.name },
  };
}

/** Place page `args.page` of a PDF or `.ai` onto the open document. */
export async function placeVectors(
  host: BundleHost,
  args: PlaceVectorsArgs,
): Promise<PlaceVectorsResult> {
  const here = hostHere(host);
  const reader = await pdfReader(host);
  const { info, request, target } = await placeRequest(here, reader, args);
  const { result, root, outlinedFonts } = await pasteLowered(
    here,
    reader,
    args.bytes,
    request,
    target.id,
    [],
  );
  const losses = lossLines(result.losses, info, outlinedFonts);
  return {
    placed: true,
    root,
    format: info.format,
    pageCount: info.pages.length,
    counts: result.counts,
    losses,
    outlinedFonts,
  };
}

/** `media.paged.pdf.convertPlacedToVectors`' arguments. */
export interface ConvertPlacedArgs {
  /** The frame; absent = the one selected. */
  elementId?: string;
  text?: TextChoice;
}

interface LinkRow {
  hostSelfId: string;
  imageTransform?: readonly number[] | null;
}

/** Convert a placed PDF or `.ai` frame into native items where it is:
 *  the frame goes, its page lands clipped to the frame — one undo step. */
export async function convertPlacedToVectors(
  host: BundleHost,
  args: ConvertPlacedArgs,
): Promise<PlaceVectorsResult> {
  const here = hostHere(host);
  const reader = await pdfReader(host);
  const named = args.elementId && idOf(args.elementId);
  const sel = named ? [] : here.selection.get();
  if (!named && sel.length !== 1) throw new Error(`failed: ${t(M.selectOne)}`);
  const ids = named
    ? ["rectangle", "oval", "polygon"].map(
        (kind) => ({ kind, id: named }) as ElementId,
      )
    : [sel[0]!];
  const [geo] = await here.document.elementGeometry(ids).catch(() => []);
  const frameId = geo && geo.hasImage !== false ? rawId(geo.id) : null;
  if (!geo?.pageId || !frameId) throw new Error(`failed: ${t(M.notPlaced)}`);
  const asset = await here.assets.getPlacedImage(frameId).catch(() => null);
  if (!asset) throw new Error(`failed: ${t(M.noBytes)}`);
  // The page the frame shows (engine ADR 1003), 1-based.
  const props = await here.document.elementProperties(geo.id).catch(() => null);
  const page = props?.entries.find((e) => e.path === "framePdfPage")?.value;
  const links = await here.document
    .collection<LinkRow>("links")
    .catch(() => [] as readonly LinkRow[]);
  const { info, request } = asked(() =>
    reader.convertRequest(asset.bytes, {
      bounds: geo.bounds,
      itemTransform: geo.itemTransform,
      imageTransform: links.find((r) => r.hostSelfId === frameId)
        ?.imageTransform,
      ...(page?.type === "length" && typeof page.value === "number"
        ? { page: page.value }
        : {}),
      text: args.text,
    }),
  );
  const { result, root, outlinedFonts } = await pasteLowered(
    here,
    reader,
    asset.bytes,
    request,
    geo.pageId,
    [{ op: "deleteFrame", args: { frameId } }],
  );
  return {
    placed: true,
    root,
    format: info.format,
    pageCount: info.pages.length,
    counts: result.counts,
    losses: lossLines(result.losses, info, outlinedFonts),
    outlinedFonts,
  };
}
