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

// Typed reads: one request, one reply, narrowed to the value the caller
// asked for.
// The bodies of the `CanvasClient` methods of that group; the class holds
// their signatures and documentation and calls these.
// Internal to `@paged-media/client`: not exported from the package index.

import type {
  CaretDirection,
  CaretGeometry,
  CollectionName,
  ColorPreview,
  ContentSelection,
  ElementGeometryItem,
  ElementId,
  ElementProperties,
  FrameChainLink,
  PageHiddenCharacters,
  FrameBaselineGrid,
  ExplainAspect,
  Explanation,
  LineEvidenceQuery,
  LineEvidenceReport,
  PreviewQuery,
  PreviewReport,
  LookupAnswer,
  LookupQuery,
  PageDeleteConsequences,
  ProvenanceQuery,
  ProvenanceReport,
  StyleImpactQuery,
  StyleImpactReport,
  GradientDetail,
  LayerSummary,
  LineBounds,
  MarqueeMode,
  MarqueeScope,
  SceneTreeNode,
  PageId,
  ParagraphBounds,
  PathAnchorsResult,
  SelectionMode,
  SelectionRect,
  TextCellAddr,
  WordBounds,
} from "../protocol";
import type { CanvasClient } from "../client";
import type { ClientCore } from "./core";

/** `CanvasClient.hiddenCharacters`. */
export async function hiddenCharacters(
  client: CanvasClient,
  pageIds: readonly PageId[],
): Promise<PageHiddenCharacters[]> {
  const reply = await client.send({
    kind: "requestHiddenCharacters",
    payload: { pageIds: [...pageIds] },
  });
  if (reply.kind === "hiddenCharacters") return reply.payload.pages;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.frameBaselineGrids`. */
export async function frameBaselineGrids(
  client: CanvasClient,
  pageIds?: readonly PageId[],
): Promise<FrameBaselineGrid[]> {
  const reply = await client.send({
    kind: "requestFrameBaselineGrids",
    payload: { pageIds: [...(pageIds ?? [])] },
  });
  if (reply.kind === "frameBaselineGrids") return reply.payload.grids;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.setElementSelection`. */
export async function setElementSelection(
  client: CanvasClient,
  ids: ElementId[],
  mode: SelectionMode,
): Promise<ElementId[]> {
  const reply = await client.send({
    kind: "setElementSelection",
    payload: { ids, mode },
  });
  if (reply.kind === "elementSelectionApplied") return reply.payload.ids;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.marqueeHits`. */
export async function marqueeHits(
  client: CanvasClient,
  pageId: PageId,
  rect: [number, number, number, number],
  options: { mode?: MarqueeMode; scope?: MarqueeScope } = {},
): Promise<ElementId[]> {
  const reply = await client.send({
    kind: "requestMarqueeHits",
    payload: {
      pageId,
      rect,
      ...(options.mode ? { mode: options.mode } : {}),
      ...(options.scope ? { scope: options.scope } : {}),
    },
  });
  if (reply.kind === "marqueeHits") return reply.payload.ids;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.scopeContains`. */
export async function scopeContains(
  client: CanvasClient,
  root: ElementId,
  ids: readonly ElementId[],
): Promise<boolean[]> {
  const reply = await client.send({
    kind: "requestScopeContains",
    payload: { root, ids: [...ids] },
  });
  if (reply.kind === "scopeContains") return reply.payload.contains;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.explain`. */
export async function explain(
  client: CanvasClient,
  item: ElementId,
  options: { aspect?: ExplainAspect; selection?: ContentSelection } = {},
): Promise<Explanation> {
  const reply = await client.send({
    kind: "requestExplain",
    payload: {
      item,
      ...(options.aspect ? { aspect: options.aspect } : {}),
      ...(options.selection ? { selection: options.selection } : {}),
    },
  });
  if (reply.kind === "explained") return reply.payload;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.lineEvidence`. */
export async function lineEvidence(
  client: CanvasClient,
  query: LineEvidenceQuery,
): Promise<LineEvidenceReport> {
  const reply = await client.send({
    kind: "requestLineEvidence",
    payload: query,
  });
  if (reply.kind === "lineEvidence") return reply.payload;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.preview`. */
export async function preview(
  client: CanvasClient,
  query: PreviewQuery,
): Promise<PreviewReport> {
  const reply = await client.send({
    kind: "requestPreview",
    payload: query,
  });
  if (reply.kind === "previewed") return reply.payload;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.provenance`. */
export async function provenance(
  client: CanvasClient,
  query: ProvenanceQuery,
): Promise<ProvenanceReport> {
  const reply = await client.send({
    kind: "requestProvenance",
    payload: query,
  });
  if (reply.kind === "provenance") return reply.payload;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.styleImpact`: each request takes the next ticket; an
 *  answer whose ticket is no longer the newest is dropped (`null`). */
export async function styleImpact(
  client: CanvasClient,
  core: ClientCore,
  query: Omit<StyleImpactQuery, "ticket">,
): Promise<StyleImpactReport | null> {
  const ticket = (core.styleImpactTicket = (core.styleImpactTicket + 1) >>> 0);
  const reply = await client.send({
    kind: "requestStyleImpact",
    payload: { ...query, ticket },
  });
  if (reply.kind !== "styleImpact")
    throw new Error(`unexpected reply: ${reply.kind}`);
  return core.styleImpactTicket === ticket ? reply.payload : null;
}

/** `CanvasClient.elementGeometry`. */
export async function elementGeometry(
  client: CanvasClient,
  ids: ElementId[],
): Promise<ElementGeometryItem[]> {
  const reply = await client.send({
    kind: "requestElementGeometry",
    payload: { ids },
  });
  if (reply.kind === "elementGeometry") return reply.payload.items;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.groupLeaves`. */
export async function groupLeaves(
  client: CanvasClient,
  groupId: string,
): Promise<ElementId[]> {
  const reply = await client.send({
    kind: "requestGroupLeaves",
    payload: { groupId },
  });
  if (reply.kind === "groupLeaves") return reply.payload.ids;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.pathAnchors`. */
export async function pathAnchors(
  client: CanvasClient,
  id: ElementId,
): Promise<PathAnchorsResult | null> {
  const reply = await client.send({
    kind: "requestPathAnchors",
    payload: { id },
  });
  if (reply.kind === "pathAnchors") return reply.payload.result;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.layers`. */
export async function layers(client: CanvasClient): Promise<LayerSummary[]> {
  const reply = await client.send({
    kind: "requestLayers",
  });
  if (reply.kind === "layers") return reply.payload.items;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.collection`. */
export async function collection<T>(
  client: CanvasClient,
  name: CollectionName,
): Promise<readonly T[]> {
  const reply = await client.send({
    kind: "requestCollection",
    payload: { name },
  });
  if (reply.kind === "collectionReply") {
    const items = reply.payload.items;
    if (Array.isArray(items)) return items as T[];
    return [];
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.colorPreview`. */
export async function colorPreview(
  client: CanvasClient,
  swatchId: string,
): Promise<ColorPreview | null> {
  const reply = await client.send({
    kind: "requestColorPreview",
    payload: { swatchId },
  });
  if (reply.kind === "colorPreviewReply") return reply.payload.result;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.colorCompute`. */
export async function colorCompute(
  client: CanvasClient,
  args: {
    space: string;
    value: number[];
    tint?: number | null;
    model?: string | null;
    alternateSpace?: string | null;
    alternateValue?: number[] | null;
  },
): Promise<{
  rgbHex: string;
  cmyk: [number, number, number, number] | null;
  outOfGamut: boolean;
}> {
  const reply = await client.send({
    kind: "requestColorCompute",
    payload: args,
  });
  if (reply.kind === "colorComputeReply") return reply.payload;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.gradientDetail`. */
export async function gradientDetail(
  client: CanvasClient,
  gradientId: string,
): Promise<GradientDetail | null> {
  const reply = await client.send({
    kind: "requestGradientDetail",
    payload: { gradientId },
  });
  if (reply.kind === "gradientDetailReply") return reply.payload.result;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.elementProperties`. */
export async function elementProperties(
  client: CanvasClient,
  id: ElementId,
): Promise<ElementProperties | null> {
  const reply = await client.send({
    kind: "requestElementProperties",
    payload: { id },
  });
  if (reply.kind === "elementProperties") return reply.payload.result;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.sceneTree`. */
export async function sceneTree(
  client: CanvasClient,
): Promise<SceneTreeNode[]> {
  const reply = await client.send({
    kind: "requestSceneTree",
  });
  if (reply.kind === "sceneTree") return reply.payload.roots;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.measureText`. */
export async function measureText(
  client: CanvasClient,
  family: string,
  style: string | null,
  text: string,
  sizePt: number,
): Promise<{ advance: number; ascender: number; descender: number }> {
  const reply = await client.send({
    kind: "requestMeasureText",
    payload: { family, style, text, sizePt },
  });
  if (reply.kind === "measureTextResult") {
    const { advance, ascender, descender } = reply.payload;
    return { advance, ascender, descender };
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.measureTexts`. */
export async function measureTexts(
  client: CanvasClient,
  family: string,
  style: string | null,
  texts: readonly string[],
  sizePt: number,
): Promise<Array<{ advance: number; ascender: number; descender: number }>> {
  if (texts.length === 0) return [];
  const reply = (await client.send({
    kind: "requestMeasureTextBatch",
    payload: { family, style, texts: [...texts], sizePt },
  } as never)) as unknown as {
    kind: string;
    payload?: {
      metrics?: Array<{
        advance: number;
        ascender: number;
        descender: number;
      }>;
    };
  };
  const metrics = reply.payload?.metrics;
  if (reply.kind === "measureTextBatchResult" && Array.isArray(metrics)) {
    if (metrics.length !== texts.length) {
      throw new Error(
        `measureTexts: ${metrics.length} metrics for ${texts.length} strings`,
      );
    }
    return metrics;
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.caretGeometry`. */
export async function caretGeometry(
  client: CanvasClient,
  selection: ContentSelection,
): Promise<CaretGeometry | null> {
  const reply = await client.send({
    kind: "requestCaretGeometry",
    payload: { selection },
  });
  if (reply.kind === "caretGeometry") return reply.payload.caret;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.selectionGeometry`. */
export async function selectionGeometry(
  client: CanvasClient,
  selection: ContentSelection,
): Promise<SelectionRect[]> {
  const reply = await client.send({
    kind: "requestSelectionGeometry",
    payload: { selection },
  });
  if (reply.kind === "selectionGeometry") return reply.payload.rects;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.caretNav`. */
export async function caretNav(
  client: CanvasClient,
  storyId: string,
  offset: number,
  direction: CaretDirection,
  cell: TextCellAddr | null = null,
): Promise<number | null> {
  const reply = await client.send({
    kind: "requestCaretNav",
    payload: { storyId, offset, direction, cell },
  });
  if (reply.kind === "caretNavResult") return reply.payload.offset ?? null;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.lineBounds`. */
export async function lineBounds(
  client: CanvasClient,
  storyId: string,
  offset: number,
  cell: TextCellAddr | null = null,
): Promise<LineBounds | null> {
  const reply = await client.send({
    kind: "requestLineBounds",
    payload: { storyId, offset, cell },
  });
  if (reply.kind === "lineBoundsResult") return reply.payload.bounds ?? null;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.wordBounds`. */
export async function wordBounds(
  client: CanvasClient,
  storyId: string,
  offset: number,
  cell: TextCellAddr | null = null,
): Promise<WordBounds | null> {
  const reply = await client.send({
    kind: "requestWordBounds",
    payload: { storyId, offset, cell },
  });
  if (reply.kind === "wordBoundsResult") return reply.payload.bounds ?? null;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.paragraphBounds`. */
export async function paragraphBounds(
  client: CanvasClient,
  storyId: string,
  offset: number,
  cell: TextCellAddr | null = null,
): Promise<ParagraphBounds | null> {
  const reply = await client.send({
    kind: "requestParagraphBounds",
    payload: { storyId, offset, cell },
  });
  if (reply.kind === "paragraphBoundsResult")
    return reply.payload.bounds ?? null;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.frameChain`. */
export async function frameChain(
  client: CanvasClient,
  storyId: string,
): Promise<FrameChainLink[]> {
  const reply = await client.send({
    kind: "requestFrameChain",
    payload: { storyId },
  });
  if (reply.kind === "frameChainResult") return reply.payload.links;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.lookup`. */
export async function lookup(
  client: CanvasClient,
  query: LookupQuery,
): Promise<LookupAnswer> {
  const reply = await client.send({ kind: "requestLookup", payload: query });
  if (reply.kind === "lookup") return reply.payload;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.pageDeleteConsequences`. */
export async function pageDeleteConsequences(
  client: CanvasClient,
  pageIds: string[],
): Promise<PageDeleteConsequences> {
  const reply = await client.send({
    kind: "requestPageDeleteConsequences",
    payload: { pageIds },
  });
  if (reply.kind === "pageDeleteConsequences") return reply.payload;
  throw new Error(`unexpected reply: ${reply.kind}`);
}
