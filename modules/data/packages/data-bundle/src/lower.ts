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

// The page lower — the ONLY place the bundle calls host.document.mutate. The
// engine (Rust) resolves + lowers to the IR; the host-model translator (pure)
// shapes the mutations; this drives the host writes. Tables, images, barcodes
// and record flows go to the engine's own writers instead (`doc.dataApply`
// with `lowered`, PM-0023 D9), the ones `paged data apply` uses.

import type { BundleHost, ElementId, PageId } from "@paged-media/plugin-api";
import {
  idmlFit,
  placeableUri,
  type DataSetApply,
  type DataSetTargets,
  type IdmlFit,
  type ImageReference,
  type LoweredBarcode,
  type LoweredImage,
  type LoweredTable,
  type LoweredVariable,
  type RuleResult,
  type RuleTarget,
} from "../../data-host-model/src";

/** What one command's lowerings share: the active page, read once. */
export interface LowerContext {
  page?: Promise<PageId | null>;
  /** The scene tree indexed by raw id, built once (see `sceneIndex`). */
  scene?: Promise<Map<string, ElementId> | null>;
  /** Variable placements collected while the command runs, written together
   *  by `commitLoweredVariables` as ONE batch (one undo step). Absent: each
   *  variable is placed by its own mutate. */
  variables?: VariablePlacement[];
  /** Set when an already-placed variable asked for a field refresh: the
   *  command refreshes once at its end instead of once per variable. */
  refreshFields?: boolean;
}

/** One variable a command places: the engine's lowering and the field key
 *  (the binding id). */
export interface VariablePlacement {
  variable: LoweredVariable;
  key: string;
}

/** The active page id, read once per command when a context is given. */
function pageFor(host: BundleHost, ctx?: LowerContext): Promise<PageId | null> {
  if (!ctx) return activePageId(host);
  return (ctx.page ??= activePageId(host));
}

/** The active page id (meta first, else the first page). */
async function activePageId(host: BundleHost): Promise<PageId | null> {
  const meta = await host.document.meta();
  if (meta.activePage) return meta.activePage;
  const pages = await host.document.collection<{ selfId: string }>("pages");
  return pages.length > 0 ? (pages[0].selfId as unknown as PageId) : null;
}

/** What a lowering records in the metadata label of the content it creates:
 *  the binding it came from, the hash of that binding's definition, and the
 *  hash of the saved session part it was lowered under. The label is written
 *  through `mutate`, so it follows undo with the content. */
export interface LowerStamp {
  binding: string;
  def: string | null;
  session: string | null;
}

/** Where a table binding's table is: its frame, the frame's story, the table. */
export interface LoweredTableAt {
  frame: ElementId;
  storyId: string;
  tableId: string;
}

/** Where a table goes: the text frame it was dropped on (editor ADR 291),
 *  and the table an earlier lowering placed there as the session saw it. */
export interface TableTarget {
  frame?: string;
  tableId?: string;
}

/** Place a lowered dynamic table through the engine's one table writer
 *  (`doc.dataApply` with `lowered: { kind: "table" }`, PM-0023 D9), the one
 *  `paged data apply` uses: in the frame it was dropped on, else in the frame
 *  an earlier lowering labelled (its table swapped in place), else in a fresh
 *  frame on the active page, which is then selected. Older copies go in the
 *  same step; one undo step. Answers where the table now is, or null when
 *  the engine refused it. */
export async function commitLoweredTable(
  host: BundleHost,
  table: LoweredTable,
  stamp?: LowerStamp,
  ctx?: LowerContext,
  target?: TableTarget,
): Promise<LoweredTableAt | null> {
  const binding = stamp?.binding ?? String(table.region);
  const page = target?.frame ? null : await pageFor(host, ctx);
  const model = (host as { model?: BundleHost["model"] }).model;
  let made: { frame: string; story: string | null; tableId: string };
  let fresh = false;
  try {
    const doc = await model?.activeDocument();
    if (!doc) {
      host.log.warn(`table "${binding}": the engine cannot place it`);
      return null;
    }
    const report = (await doc.dataApply({
      lowered: {
        kind: "table",
        binding,
        table,
        ...(stamp ? { stamp } : {}),
        ...(target?.frame ? { frame: target.frame } : {}),
        ...(target?.tableId ? { tableId: target.tableId } : {}),
        ...(page ? { page } : {}),
      },
    })) as typeof made & { placed?: string };
    made = report;
    fresh = report.placed === "fresh";
  } catch (e) {
    host.log.warn(`table "${binding}": ${errorText(e)} — nothing placed`);
    return null;
  }
  if (typeof made?.frame !== "string") {
    host.log.warn(`table "${binding}": the engine named no frame`);
    return null;
  }
  const frame = {
    kind: "textFrame",
    id: made.frame.slice(made.frame.indexOf(":") + 1),
  } as unknown as ElementId;
  if (fresh) await host.selection.set([frame]);
  return { frame, storyId: made.story ?? "", tableId: made.tableId };
}

/** A host error as text (a string, an Error, or the wire's error object). */
function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  try {
    return JSON.stringify(error) ?? "";
  } catch {
    return String(error);
  }
}

/** Read the user's text caret (C-9, `host.text.caret()`, published in
 *  plugin-api since 0.2.30-canary.0), or null when the host has no caret door /
 *  no active text caret. Never throws: an older or partial host can answer
 *  `supports` without injecting the surface, and a caret inside a table cell
 *  answers `null` on purpose so cell-local offsets never leak as story-local.
 *
 *  OFFSET CONVENTION. The caret answers in the `ContentSelection` convention
 *  (UTF-8 bytes of the runs plus one synthetic `\n` per paragraph boundary),
 *  while `insertField.offset`, `setFieldValue` and `placeholders()` count
 *  CHARS with no paragraph separators. The two agree only in the first
 *  paragraph of ASCII text, so a caret point goes to the engine's variable
 *  writer as `at.caret`, which it converts (`insertField.contentOffset`,
 *  engine protocol 69). */
function readCaret(
  host: BundleHost,
): { storyId: string; offset: number } | null {
  try {
    if (!host.supports("text.caret@1")) return null;
    return host.text.caret() ?? null;
  } catch {
    return null;
  }
}

/** Where new variables go, as the engine's variable writer takes it
 *  (`paged_merge::variable::VariableAt`): a point in a story (`caret`: the
 *  user's caret, in the caret unit, which the engine converts), the start of
 *  a text frame's story, or a fresh frame per variable on a page. */
type VariablePoint =
  | { story: string; offset?: number; caret?: number }
  | { frame: string }
  | { page: PageId };

/** Where a NEW variable goes, best first:
 *   1. **the user's caret** (C-9) — a real insertion point, which is what
 *      "insert a variable here" has always meant (see [`readCaret`] for the
 *      offset-convention caveat).
 *   2. the SELECTED text frame, at the start of its story.
 *   3. a fresh text frame on the active page.
 *
 *  A variable placed at story start is a real instance either way — it
 *  survives edits and re-resolves live; only WHERE it first lands differs. */
async function variablePoint(
  host: BundleHost,
  ctx?: LowerContext,
): Promise<VariablePoint | null> {
  const caret = readCaret(host);
  if (caret) {
    host.log.info(
      `lower: inserting at the user's caret (story ${caret.storyId}, offset ${caret.offset})`,
    );
    return { story: caret.storyId, caret: caret.offset };
  }
  let selected: readonly ElementId[] = [];
  try {
    selected = host.selection.get();
  } catch {
    selected = [];
  }
  const frame = selected.find((el) => el.kind === "textFrame");
  if (frame) return { frame: String(frame.id) };
  const pageId = await pageFor(host, ctx);
  return pageId ? { page: pageId } : null;
}

/** What the engine's variable writer reports for each variable it placed. */
interface PlacedVariable {
  key: string;
  story: string;
  offset: number;
}

/** Hand `items` to the engine's variable writer (PM-0023 D9) through
 *  `host.model`: one batch, one undo step. Each key's story and offset, or
 *  null (logged) when the engine refused or cannot be reached. */
async function placeVariables(
  host: BundleHost,
  items: readonly VariablePlacement[],
  point: VariablePoint,
): Promise<PlacedVariable[] | null> {
  const model = (host as { model?: BundleHost["model"] }).model;
  try {
    const doc = await model?.activeDocument();
    if (!doc) {
      host.log.warn(
        `${items.length} variable(s): the engine cannot place them`,
      );
      return null;
    }
    const report = (await doc.dataApply({
      lowered: {
        kind: "variable",
        variables: items.map((it) => ({
          binding: it.key,
          key: it.key,
          variable: it.variable,
        })),
        ...point,
      },
    })) as { placed?: PlacedVariable[] };
    return report.placed ?? [];
  } catch (e) {
    host.log.warn(
      `${items.map((it) => `variable "${it.variable.target}"`).join(", ")}: ${errorText(e)} — nothing placed`,
    );
    return null;
  }
}

/** Resolve an EXISTING frame's story via the hitTest read door (the frame's
 *  center, on the frame's own page). */
export async function frameStory(
  host: BundleHost,
  frameId: string,
): Promise<string | null> {
  const geom = await host.document.elementGeometry([
    { kind: "textFrame", id: frameId } as ElementId,
  ]);
  const g = geom[0] as
    { bounds?: [number, number, number, number]; pageId?: string } | undefined;
  if (!g?.bounds || !g.pageId) return null;
  const [top, left, bottom, right] = g.bounds;
  const hit = await host.document.hitTest(g.pageId as PageId, [
    (left + right) / 2,
    (top + bottom) / 2,
  ]);
  return hit?.storyId ?? null;
}

/** Place a lowered variable (D-01; ADR 559: the custom text variable
 *  `paged:<bindingKey>`) through the engine's variable writer, carrying the
 *  engine-resolved display as its value. Returns the `{storyId, offset}` it
 *  landed at, or null on any failure (logged). The refresh loop
 *  (`refreshFields` in the session) re-reads the document's variables and
 *  writes changed values.
 *
 *  `targetStoryId` (when supplied) pins the story — the caret still supplies
 *  the point within it when the caret is in that story (see `variablePoint`
 *  for the full precedence). One engine call, one undo step. */
export async function commitLoweredVariable(
  host: BundleHost,
  variable: LoweredVariable,
  bindingKey: string,
  targetStoryId?: string | null,
  ctx?: LowerContext,
): Promise<{ storyId: string; offset: number } | null> {
  let point: VariablePoint | null;
  if (targetStoryId) {
    // A caller-pinned story still honors the caret, but only when the caret
    // is actually inside that story — a foreign story's offset would insert
    // at an arbitrary point in the pinned one.
    const caret = readCaret(host);
    point =
      caret && caret.storyId === targetStoryId
        ? { story: targetStoryId, caret: caret.offset }
        : { story: targetStoryId, offset: 0 };
  } else {
    point = await variablePoint(host, ctx);
  }
  if (!point) {
    host.log.warn(
      `variable "${variable.target}": no target story to place the field into`,
    );
    return null;
  }
  const placed = (
    await placeVariables(host, [{ variable, key: bindingKey }], point)
  )?.[0];
  if (!placed) return null;
  host.log.info(
    `variable "${variable.target}" placed as "${bindingKey}" ${"page" in point ? "in a new frame" : "in"} (story ${placed.story})`,
  );
  return { storyId: placed.story, offset: placed.offset };
}

/** What the engine made of one span: where it stands and, for a picture,
 *  the inline frame (its raw id) the picture goes in. */
export interface PlacedSpan {
  key: string;
  story: string;
  offset: number;
  frame?: string;
}

/** Editor ADR 291, a record dropped on a design: each `<<field>>` span of
 *  the stories becomes a variable carrying its value, and each `<<@field>>`
 *  an empty inline frame for its picture, written by the
 *  engine's variable writer (PM-0023 D9; `doc.dataApply` with kind
 *  `variableSpans`, `paged_merge::variable::replace_spans`) as ONE batch (one
 *  undo step), the spans back to front per story so that a replacement moves
 *  no offset a later one uses. Null when the engine refused it. */
export async function commitSpanVariables(
  host: BundleHost,
  spans: readonly {
    storyId: string;
    start: number;
    end: number;
    key: string;
    value: string | null;
    picture?: boolean;
  }[],
): Promise<PlacedSpan[] | null> {
  if (spans.length === 0) return null;
  const model = (host as { model?: BundleHost["model"] }).model;
  try {
    const doc = await model?.activeDocument();
    if (!doc) {
      host.log.warn("record: the engine cannot place the fields here");
      return null;
    }
    const report = (await doc.dataApply({
      lowered: {
        kind: "variableSpans",
        spans: spans.map((s) => ({
          binding: s.key,
          key: s.key,
          value: s.value,
          story: s.storyId,
          start: s.start,
          end: s.end,
          ...(s.picture ? { picture: true } : {}),
        })),
      },
    })) as { placed?: PlacedSpan[] } | null;
    return report?.placed ?? [];
  } catch (err) {
    host.log.warn(
      `record: the fields were not placed (${err instanceof Error ? err.message : String(err)})`,
    );
    return null;
  }
}

/** Place every collected variable of one command as ONE batch — one rebuild
 *  and one undo step (perf budget W5) — through the engine's variable
 *  writer. The point is planned once for the command (caret, else the
 *  selected frame's story, else fresh frames on the active page, one per
 *  variable). Variables placed at the same point land in the order a run of
 *  single inserts would leave them.
 *
 *  If the engine refuses the batch (it writes nothing), every variable is
 *  placed on its own instead, so one bad variable cannot lose the rest.
 *  Returns where each placed key landed. */
export async function commitLoweredVariables(
  host: BundleHost,
  items: readonly VariablePlacement[],
  ctx?: LowerContext,
): Promise<Map<string, { storyId: string; offset: number }>> {
  const placed = new Map<string, { storyId: string; offset: number }>();
  if (items.length === 0) return placed;
  if (items.length === 1) {
    const one = await commitLoweredVariable(
      host,
      items[0]!.variable,
      items[0]!.key,
      null,
      ctx,
    );
    if (one) placed.set(items[0]!.key, one);
    return placed;
  }
  const point = await variablePoint(host, ctx);
  if (!point) {
    host.log.warn(
      `${items.length} variables: no target story to place the fields into`,
    );
    return placed;
  }
  const all = await placeVariables(host, items, point);
  if (!all) {
    host.log.warn(
      `lower: the ${items.length}-variable batch was refused — placing each on its own`,
    );
    for (const it of items) {
      const one = (await placeVariables(host, [it], point))?.[0];
      if (one) placed.set(it.key, { storyId: one.story, offset: one.offset });
    }
    return placed;
  }
  for (const p of all)
    placed.set(p.key, { storyId: p.story, offset: p.offset });
  host.log.info(`lower: ${placed.size} variable(s) placed in one batch`);
  return placed;
}

/** One changed value of a refresh: the placeholder field at `offset` in
 *  `storyId`, or (protocol 71) the text variable `variable`, seen as a field. */
export interface FieldValueWrite {
  storyId: string;
  offset: number;
  key: string;
  value: string | null;
  variable?: string;
}

/** Field values as the engine's variable writer takes them. */
export const fieldValuesLowered = (writes: readonly FieldValueWrite[]) => ({
  kind: "fieldValues" as const,
  writes: writes.map((w) => ({
    key: w.key,
    value: w.value,
    story: w.storyId,
    offset: w.offset,
    ...(w.variable ? { variable: w.variable } : {}),
  })),
});

/** Hand a refresh's changed values to the engine's variable writer
 *  (`paged_merge::variable::write_values`, PM-0023 D9) through `host.model`:
 *  one batch, one undo step, the fields back to front. `written` counts what
 *  it wrote; `skipped` names each write it refused and why (the rest are
 *  written). An `error` when the engine cannot be reached or refused all. */
export async function commitFieldValues(
  host: BundleHost,
  writes: readonly FieldValueWrite[],
): Promise<
  | {
      written: number;
      skipped: { key: string; story: string; offset: number; error: string }[];
    }
  | { error: string }
> {
  const model = (host as { model?: BundleHost["model"] }).model;
  try {
    const doc = await model?.activeDocument();
    if (!doc) return { error: "the engine cannot write the fields" };
    const report = (await doc.dataApply({
      lowered: fieldValuesLowered(writes),
    })) as {
      written?: number;
      skipped?: {
        key: string;
        story: string;
        offset: number;
        error: string;
      }[];
    };
    return { written: report.written ?? 0, skipped: report.skipped ?? [] };
  } catch (e) {
    return { error: errorText(e) };
  }
}

/** Resolve a raw Self id to a typed `ElementId` from the live scene tree
 *  (§9.8). `setElementProperty` carries a KIND, and a binding payload stores
 *  only the id, so the kind has to come from the document. The scene tree is the
 *  read door that answers it; when the host has none (or the element is gone —
 *  deleted artwork), we return null and the caller SKIPS, never guessing
 *  `rectangle` and writing a property at a wrong address. With a context, the
 *  tree is read and indexed once for every element the command resolves. */
export async function resolveElementId(
  host: BundleHost,
  rawId: string,
  ctx?: LowerContext,
): Promise<ElementId | null> {
  const index = await (ctx
    ? (ctx.scene ??= sceneIndex(host))
    : sceneIndex(host));
  return index?.get(rawId) ?? null;
}

/** One pass over the live scene tree: every element by its raw id (the first
 *  occurrence wins), or null when the host has no tree. */
export async function sceneIndex(
  host: BundleHost,
): Promise<Map<string, ElementId> | null> {
  let roots: SceneNode[] = [];
  try {
    roots = (await host.document.tree()) as SceneNode[];
  } catch {
    return null;
  }
  const index = new Map<string, ElementId>();
  const stack: SceneNode[] = [...roots].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    const id = node.id;
    if (id && typeof id.id === "string" && !index.has(id.id))
      index.set(id.id, id as ElementId);
    if (node.children)
      for (let i = node.children.length - 1; i >= 0; i--)
        stack.push(node.children[i]!);
  }
  return index;
}

/** The shape of a scene-tree node this bundle reads (the SDK type, narrowed to
 *  the two members we walk). */
interface SceneNode {
  id?: { kind: string; id: unknown } | null;
  children?: SceneNode[];
}

/** Hand a data set's rows (the data engine's `apply_data_set`) with where
 *  each lands to the engine's one data set writer (§9.9; PM-0023 D9,
 *  `doc.dataApply({ lowered: { kind: "dataSet" } })`,
 *  `paged_merge::data_set`): text into its placeholder field or text
 *  variable, a picture into its frame, a visibility, a property, all in ONE
 *  batch, so that switching a data set that moves N variables costs ONE
 *  undo step. `hosts` maps a binding carried by its element's label to that
 *  element's selector. Returns the variables written and, for each one that
 *  was not, the engine's reason, which the panel SHOWS: a data set never
 *  half-applies in silence. */
export async function commitDataSet(
  host: BundleHost,
  applies: readonly DataSetApply[],
  targets: DataSetTargets,
  hosts: Readonly<Record<string, string>> = {},
): Promise<{ applied: number; skipped: Record<string, string> }> {
  if (applies.length === 0) return { applied: 0, skipped: {} };
  const elements: Record<string, string> = {};
  for (const [variable, el] of Object.entries(targets.elements ?? {}))
    elements[variable] = `${el.kind}:${String(el.id)}`;
  const refuse = (why: string) => ({
    applied: 0,
    skipped: Object.fromEntries(applies.map((a) => [a.variable, why])),
  });
  const model = (host as { model?: BundleHost["model"] }).model;
  try {
    const doc = await model?.activeDocument();
    if (!doc) return refuse("the engine cannot write the data set here");
    const report = (await doc.dataApply({
      lowered: {
        kind: "dataSet",
        applies: [...applies],
        targets: {
          fields: targets.fields ?? {},
          frames: targets.frames ?? {},
          elements,
        },
        hosts,
        ...(targets.fit ? { fit: targets.fit } : {}),
      },
    })) as {
      written?: Record<string, number>;
      skipped?: Record<string, string>;
    };
    const written = Object.keys(report.written ?? {});
    const skipped = report.skipped ?? {};
    host.log.info(
      `data set applied: ${written.length} variable(s) in one undo step` +
        (Object.keys(skipped).length > 0
          ? `; skipped ${Object.keys(skipped).join(", ")}`
          : ""),
    );
    return { applied: written.length, skipped };
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    host.log.warn(`data set: the engine refused the apply (${why})`);
    return refuse(`the engine refused the data set: ${why}`);
  }
}

/** A short human description of a resolved image reference. */
function describeRef(r: ImageReference): string {
  switch (r.ref) {
    case "uri":
      return r.uri;
    case "path":
      return r.path;
    case "assetId":
      return `asset:${r.id}`;
    case "bytes":
      return `<${r.bytes.length} bytes>`;
    case "none":
      return "(none)";
  }
}

/** Hand the link an image binding resolved to the engine's one image writer
 *  (PM-0023 D9; `doc.dataApply({ lowered })`, `paged_merge::image`, the
 *  writer `paged data apply` places its bytes with): the frame takes the
 *  link whatever the last run left in it (bytes, the last picture's
 *  transform), fit included, as one undo step. */
async function placeLink(
  host: BundleHost,
  image: LoweredImage,
  elementId: string,
  uri: string,
  fit: IdmlFit,
  binding: string,
): Promise<boolean> {
  const model = (host as { model?: BundleHost["model"] }).model;
  try {
    const doc = await model?.activeDocument();
    if (!doc) {
      host.log.warn(`image "${image.target}": the engine cannot place it`);
      return false;
    }
    await doc.dataApply({
      lowered: { kind: "image", binding, frame: elementId, uri, fit },
    });
    return true;
  } catch (e) {
    host.log.warn(
      `image "${image.target}": ${errorText(e)} on ${elementId} — nothing placed`,
    );
    return false;
  }
}

/** Place a lowered image onto its bound graphic frame (D-14, protocol v43).
 *  The engine resolved + classified the reference and applied the missing
 *  policy; the asset pipeline here turns it into a link the host serves, and
 *  the engine's image writer places it (`placeLink`; never `plugin-image`,
 *  §2.1). `elementId` is the bound frame's raw Self id. `fitOverride` lets
 *  the bindings panel pick an explicit IDML `FittingOnEmptyFrame` value;
 *  absent, the engine `ImgFit` maps via `idmlFit`. Returns true on a placed
 *  image, false on a skipped/missing/unplaceable reference (honest — no fake
 *  placement, no grey-X). */
export async function commitLoweredImage(
  host: BundleHost,
  image: LoweredImage,
  elementId: string,
  fitOverride?: IdmlFit,
  /** Data ADR 563: an asset column's pipeline (fetch, keep, act) maps the
   *  reference to what is placed, or says why there is nothing to place. */
  resolveUri?: (uri: string) => Promise<{ uri: string } | { reason: string }>,
  /** Data ADR 563 (amended 2026-10-28): an `asset:<id>` reference is read
   *  from the bytes the document carries; without this, it is not placed. */
  resolveAsset?: (id: string) => Promise<{ uri: string } | { reason: string }>,
  /** The binding placed, for the engine's report. */
  binding: string = String(image.target),
): Promise<boolean> {
  if (image.status !== "present") {
    host.log.info(
      `image "${image.target}": ${image.status} (missing policy applied — nothing placed)`,
    );
    return false;
  }
  if (image.reference.ref === "assetId") {
    const id = image.reference.id;
    const r = resolveAsset
      ? await resolveAsset(id)
      : { reason: "no asset store is wired to resolve it" };
    if ("reason" in r) {
      host.log.warn(
        `image "${image.target}": asset:${id}: ${r.reason} — nothing placed`,
      );
      return false;
    }
    const fit = fitOverride ?? idmlFit(image.fit);
    if (!(await placeLink(host, image, elementId, r.uri, fit, binding)))
      return false;
    host.log.info(
      `image "${image.target}" placed on ${elementId} (asset:${id}, fit ${fit})`,
    );
    return true;
  }
  const uri = placeableUri(image.reference);
  if (!uri) {
    host.log.info(
      `image "${image.target}" resolved to ${describeRef(image.reference)} — ` +
        "not a URI-addressable reference (inline bytes need the asset-store door); " +
        "placement skipped, never faked",
    );
    return false;
  }
  let placed = uri;
  if (resolveUri) {
    const r = await resolveUri(uri);
    if ("reason" in r) {
      host.log.warn(`image "${image.target}": ${r.reason} — nothing placed`);
      return false;
    }
    placed = r.uri;
  }
  const fit = fitOverride ?? idmlFit(image.fit);
  if (!(await placeLink(host, image, elementId, placed, fit, binding)))
    return false;
  host.log.info(
    `image "${image.target}" placed on ${elementId} (uri ${placed === uri ? uri : `${uri} → asset`}, fit ${fit})`,
  );
  return true;
}

/** Draw a lowered barcode through the engine's one barcode writer (PM-0023
 *  D9; `doc.dataApply({ lowered })`, `paged_merge::barcode`, the writer
 *  `paged data apply` uses too): one native vector path per dark module on
 *  the bound FRAME's page through its transform (data ADR 551, amendment of
 *  2026-11-18), never the active page; a frame on the pasteboard is refused.
 *  Only a symbol with no frame (or a frame the document no longer has) lands
 *  at the start of the active page. Every module is stamped, and the symbol
 *  the last lowering drew is removed in the same batch: one undo step. The
 *  bars are black; a document without `Color/Black` gets it in that batch.
 *  Answers the modules drawn (0: nothing). */
export async function commitLoweredBarcode(
  host: BundleHost,
  barcode: LoweredBarcode,
  elementId?: string | null,
  stamp?: LowerStamp,
  replace?: BarcodeReplace,
): Promise<number> {
  const binding = stamp?.binding ?? String(barcode.target);
  const page = await activePageId(host);
  const model = (host as { model?: BundleHost["model"] }).model;
  let made: { targets: string[] };
  try {
    const doc = await model?.activeDocument();
    if (!doc) {
      host.log.warn(`barcode "${barcode.target}": the engine cannot draw it`);
      return 0;
    }
    made = (await doc.dataApply({
      lowered: {
        kind: "barcode",
        binding,
        barcode,
        ...(elementId ? { frame: elementId } : {}),
        ...(page ? { page } : {}),
        ...(stamp ? { stamp } : {}),
      },
    })) as typeof made;
  } catch (e) {
    host.log.warn(
      `barcode "${barcode.target}": ${errorText(e)} — nothing drawn`,
    );
    return 0;
  }
  replace?.onMinted?.(
    made.targets.map(
      (t) =>
        ({ kind: "polygon", id: t.slice(t.indexOf(":") + 1) }) as ElementId,
    ),
  );
  if (barcode.modules.length === 0) {
    host.log.info(
      `barcode "${barcode.target}" resolved to no value (missing policy) — nothing drawn`,
    );
    return 0;
  }
  host.log.info(
    `barcode "${barcode.target}" (${barcode.symbology}) drawn as ${barcode.modules.length} ` +
      "vector modules" +
      (barcode.text ? ` (HRI "${barcode.text}")` : ""),
  );
  return barcode.modules.length;
}

/** What a barcode lowering tells its caller. */
export interface BarcodeReplace {
  /** Told every element the new symbol minted (all its modules). */
  onMinted?: (ids: ElementId[]) => void;
}

/** Apply a data-driven formatting rule to the document (D-13, spec §9.5). The
 *  engine (`evaluate_rule`) already decided WHICH records fired WHICH style — the
 *  data-driven half; the engine's one rule writer (PM-0023 D9;
 *  `doc.dataApply({ lowered: { kind: "rule" } })`, `paged_merge::rule`, the
 *  writer `paged data apply` uses) writes the named DOCUMENT style (never a
 *  parallel styling system, never a literal): for a table rule the cell style,
 *  created in the same batch when the document has none by that name, on each
 *  fired row's cell of the target column; for a paragraph or character rule
 *  the style over the target story range, or over each fired record's
 *  paragraph. One undo step. Returns the count of styled targets (0 when the
 *  rule fired on nothing, the target kind does not take the action, or the
 *  engine refused it). */
export async function commitRule(
  host: BundleHost,
  result: RuleResult,
  target: RuleTarget,
  binding?: string,
): Promise<number> {
  const model = (host as { model?: BundleHost["model"] }).model;
  try {
    const doc = await model?.activeDocument();
    if (!doc) {
      host.log.warn(
        `rule (scope "${result.scope}"): the engine cannot apply it`,
      );
      return 0;
    }
    const report = (await doc.dataApply({
      lowered: { kind: "rule", binding, result, target },
    })) as {
      outcome?: string;
      reason?: string;
      style?: string;
      applied?: number;
    };
    if (report.outcome !== "written") {
      host.log.info(
        `rule (scope "${result.scope}") fired on ${result.fires.length}/${result.total} records ` +
          `but wrote nothing: ${report.reason ?? "no applicable target"}`,
      );
      return 0;
    }
    host.log.info(
      `rule (scope "${result.scope}") applied style "${report.style}" to ` +
        `${report.applied ?? 0} target(s) (${result.fires.length}/${result.total} records fired)`,
    );
    return report.applied ?? 0;
  } catch (err) {
    host.log.warn(
      `rule (scope "${result.scope}"): ${err instanceof Error ? err.message : String(err)}`,
    );
    return 0;
  }
}

/** Map an explicit IDML FittingOnEmptyFrame choice back to the engine's coarse
 *  `ImgFit` (fit/fill/crop) for the binding `policy`. The engine ImgFit is only
 *  a default hint; the explicit IDML `fit` overrides at commit time. */
export function engineFit(fit?: IdmlFit): "fit" | "fill" | "crop" {
  switch (fit) {
    case "FillProportionally":
      return "fill";
    case "FitContentToFrame":
    case "ContentAwareFit":
      return "crop";
    case "Proportionally":
    case "":
    case undefined:
      return "fit";
  }
}
