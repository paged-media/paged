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

import type {
  BundleHost,
  ElementId,
  Mutation,
  PageId,
} from "@paged-media/plugin-api";
import {
  cellStyleSelf,
  createRuleCellStyle,
  createTextVariableMutation,
  dataSetBatch,
  defaultPlacement,
  idmlFit,
  insertFieldMutation,
  insertTextVariableMutation,
  paragraphRanges,
  placeableUri,
  ruleCellOps,
  ruleMutations,
  setTextVariableMutation,
  textVariableId,
  toRuleApplication,
  visibilityToMutations,
  type DataSetPlan,
  type IdmlFit,
  type ImageReference,
  type LoweredBarcode,
  type LoweredImage,
  type LoweredTable,
  type LoweredVariable,
  type LoweredVisibility,
  type RuleResult,
  type RuleTarget,
} from "../../data-host-model/src";
import { t as tr } from "@paged-media/strings";
import { STATUS } from "./messages";
import { ownTextVariables, textVariablesOn } from "./text-variables";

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

/** The text frame (and its story) a batch minted, from the outcome's
 *  `minted` list: the entry named `handle` by a `bindCreated`, else the first
 *  text frame. (Core 0.67 reports `handle: null` even for a named element,
 *  so the name alone cannot find it; every batch here mints one frame.) */
function mintedFrame(
  outcome: {
    minted?: readonly {
      handle: string | null;
      element: ElementId;
      storyId: string | null;
    }[];
  },
  handle: string,
): { element: ElementId; storyId: string | null } | null {
  const minted = outcome.minted ?? [];
  return (
    minted.find((m) => m.handle === handle) ??
    minted.find((m) => m.element.kind === "textFrame") ??
    null
  );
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

/** The index of the batch child a rejected batch names, or null. Core rolls a
 *  failed batch back and says which child failed:
 *  `Mutation::Batch child 3 (setFieldValue): … — batch rolled back`. */
export function failedBatchChild(error: unknown): number | null {
  const m = /Batch child (\d+)/.exec(errorText(error));
  return m ? Number(m[1]) : null;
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
 *  paragraph of ASCII text. Engine protocol 69 takes the caret as
 *  `insertField.contentOffset` and converts it, so a caret point is sent as
 *  both (`insertFieldMutation`): a v69 engine lands it in any paragraph, an
 *  older one ignores `contentOffset` and lands early past the first. */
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

/** A point in existing text. `caret`: the offset is the user's caret, in the
 *  caret unit (sent as `contentOffset` as well, see `insertFieldMutation`). */
interface InsertionPoint {
  storyId: string;
  offset: number;
  caret?: boolean;
}

/** Where a NEW variable field goes: a `{story, offset}` in existing text, or
 *  `{mint}` — a fresh text frame on that page, minted in the same batch as
 *  the field.
 *
 *  Precedence, best first:
 *   1. **the user's caret** (C-9) — a real insertion point, which is what
 *      "insert a variable here" has always meant (see [`readCaret`] for the
 *      offset-convention caveat).
 *   2. the SELECTED text frame's story, at offset 0.
 *   3. a fresh text frame minted on the active page, at offset 0.
 *
 *  A field placed at story start is a real tagged run either way — it survives
 *  edits and re-resolves live; only WHERE a new field first lands differs. */
async function variableInsertionPoint(
  host: BundleHost,
  ctx?: LowerContext,
): Promise<InsertionPoint | { mint: PageId } | null> {
  const caret = readCaret(host);
  if (caret) {
    host.log.info(
      `lower: inserting at the user's caret (story ${caret.storyId}, offset ${caret.offset})`,
    );
    return { storyId: caret.storyId, offset: caret.offset, caret: true };
  }

  // Selection: a selected text frame's story is the natural anchor.
  let selected: readonly ElementId[] = [];
  try {
    selected = host.selection.get();
  } catch {
    selected = [];
  }
  for (const el of selected) {
    if (el.kind === "textFrame") {
      const hit = await frameStory(host, el.id as string);
      if (hit) return { storyId: hit, offset: 0 };
    }
  }

  // Else a fresh frame on the active page. The frame and the field go in ONE
  // batch: `bindCreated` names the frame and a `storyId` of `$h:<name>`
  // addresses the story it mints (C-15), so this is one undo step and needs
  // no hitTest to find the new story (D-16, closed by core's handles).
  const pageId = await pageFor(host, ctx);
  return pageId ? { mint: pageId } : null;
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

/** What a variable is placed as (ADR 559): from engine protocol 71 a custom
 *  TEXT VARIABLE `paged:<key>` (InDesign keeps it), before that a placeholder
 *  field. `existing` maps the keys of our text variables already defined to
 *  their `Self`, so a second instance re-uses the definition instead of
 *  creating it twice (and finds it under the id an InDesign save gave it). */
interface VariableCarrier {
  textVariables: boolean;
  existing: Map<string, string>;
}

/** Read the carrier once per placement command: no host call before
 *  protocol 71 (the detection answers from the object model's probe); one
 *  text-variable query from it on. */
async function variableCarrier(host: BundleHost): Promise<VariableCarrier> {
  if (!(await textVariablesOn(host)))
    return { textVariables: false, existing: new Map() };
  try {
    return { textVariables: true, existing: await ownTextVariables(host) };
  } catch {
    return { textVariables: true, existing: new Map() };
  }
}

/** The ops that place variable `key` at a point: the placeholder field, or
 *  (protocol 71) the text variable's definition — created, or its contents
 *  set when it exists — followed by an instance of it. */
function placeVariableOps(
  carrier: VariableCarrier,
  storyId: string,
  offset: number,
  key: string,
  value: string | null,
  contentOffset?: number,
): Mutation[] {
  if (!carrier.textVariables)
    return [insertFieldMutation(storyId, offset, key, value, contentOffset)];
  const known = carrier.existing.get(key);
  const id = known ?? textVariableId(key);
  const head = known
    ? setTextVariableMutation(id, key, value)
    : createTextVariableMutation(key, value);
  carrier.existing.set(key, id);
  return [head, insertTextVariableMutation(storyId, offset, id, contentOffset)];
}

/** Place a lowered variable as a tagged placeholder FIELD (D-01, protocol v43).
 *  Inserts an `insertField` with the `placeholder` FieldKind keyed by the
 *  BINDING id (so the refresh loop resolves `{plugin, key}` back to the binding)
 *  carrying the engine-resolved display as the initial value. Returns the
 *  `{storyId, offset}` the field landed at, or null on any failure
 *  (mutate-never-throws). The refresh loop (`refreshFields` in the session)
 *  re-enumerates `placeholders()` and `setFieldValue`s changed values.
 *
 *  `bindingKey` is the field key; `targetStoryId` (when supplied) pins the story
 *  — the caret still supplies the OFFSET within it when the caret is in that
 *  story (see `variableInsertionPoint` for the full precedence + the honest
 *  status of the D-01 caret residual). Every path is ONE mutate. */
export async function commitLoweredVariable(
  host: BundleHost,
  variable: LoweredVariable,
  bindingKey: string,
  targetStoryId?: string | null,
  ctx?: LowerContext,
): Promise<{ storyId: string; offset: number } | null> {
  let point: InsertionPoint | { mint: PageId } | null;
  if (targetStoryId) {
    // A caller-pinned story still honors the caret's OFFSET, but only when the
    // caret is actually inside that story — using a foreign story's offset would
    // insert at an arbitrary point in the pinned one.
    const caret = readCaret(host);
    const inStory = !!caret && caret.storyId === targetStoryId;
    point = {
      storyId: targetStoryId,
      offset: inStory ? caret!.offset : 0,
      caret: inStory,
    };
  } else {
    point = await variableInsertionPoint(host, ctx);
  }
  if (!point) {
    host.log.warn(
      `variable "${variable.target}": no target story to place the field into`,
    );
    return null;
  }
  // The HideParagraph missing policy resolves to a null value (the field shows
  // its <key> token).
  const value = variable.hidden ? null : variable.text;
  const carrier = await variableCarrier(host);
  if ("mint" in point) {
    const placement = defaultPlacement(point.mint, {
      widthPt: 160,
      heightPt: 60,
    });
    const outcome = await host.document.mutate({
      op: "batch",
      args: {
        ops: [
          {
            op: "insertTextFrame",
            args: { pageId: point.mint, bounds: placement.bounds },
          },
          { op: "bindCreated", args: { handle: "frame" } } as Mutation,
          ...placeVariableOps(carrier, "$h:frame", 0, bindingKey, value),
        ],
      },
    });
    const storyId = outcome.applied
      ? (mintedFrame(outcome, "frame")?.storyId ?? null)
      : null;
    if (!storyId) {
      host.log.warn(
        `variable "${variable.target}": the frame + field batch was rejected`,
      );
      return null;
    }
    host.log.info(
      `variable "${variable.target}" placed as field "${bindingKey}" in a new frame (story ${storyId})`,
    );
    return { storyId, offset: 0 };
  }
  const { storyId, offset } = point;
  const ops = placeVariableOps(
    carrier,
    storyId,
    offset,
    bindingKey,
    value,
    point.caret ? offset : undefined,
  );
  const outcome = await host.document.mutate(
    ops.length === 1 ? ops[0]! : { op: "batch", args: { ops } },
  );
  if (!outcome.applied) {
    host.log.warn(`variable "${variable.target}": insertField rejected`);
    return null;
  }
  host.log.info(
    `variable "${variable.target}" placed as field "${bindingKey}" in story ${storyId}`,
  );
  return { storyId, offset };
}

/** Editor ADR 291, a record dropped on a design: each `<<field>>` span of
 *  the stories becomes a variable carrying its value, as ONE batch (one
 *  undo step). Spans go back to front per story, so a replacement moves no
 *  offset a later one uses. False when the host refused the batch. */
export async function commitSpanVariables(
  host: BundleHost,
  spans: readonly {
    storyId: string;
    start: number;
    end: number;
    key: string;
    value: string | null;
  }[],
): Promise<boolean> {
  if (spans.length === 0) return false;
  const carrier = await variableCarrier(host);
  const ordered = [...spans].sort((a, b) =>
    a.storyId === b.storyId
      ? b.start - a.start
      : a.storyId.localeCompare(b.storyId),
  );
  const ops: Mutation[] = [];
  for (const s of ordered)
    ops.push(
      {
        op: "deleteRange",
        args: { storyId: s.storyId, start: s.start, end: s.end },
      },
      ...placeVariableOps(carrier, s.storyId, s.start, s.key, s.value),
    );
  const outcome = await host.document.mutate({ op: "batch", args: { ops } });
  if (!outcome.applied)
    host.log.warn(
      `record: the fields were not placed (${String(errorText(outcome.error))})`,
    );
  return outcome.applied;
}

/** Place every collected variable of one command as ONE batch — one rebuild
 *  and one undo step (perf budget W5). The insertion point is planned once
 *  for the command (caret, else the selected frame's story, else fresh frames
 *  on the active page); with fresh frames every variable mints its own frame,
 *  named `v<i>` by `bindCreated`, and its field addresses the frame's story as
 *  `$h:v<i>`, exactly as the one-variable path does. Fields placed at the same
 *  point land in the order a run of single inserts would leave them.
 *
 *  If core refuses the batch (it rolls back whole), every variable is placed
 *  on its own instead, so one bad field cannot lose the rest. Returns where
 *  each placed key landed. */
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
  const point = await variableInsertionPoint(host, ctx);
  if (!point) {
    host.log.warn(
      `${items.length} variables: no target story to place the fields into`,
    );
    return placed;
  }
  const ops: Mutation[] = [];
  const carrier = await variableCarrier(host);
  items.forEach((it, i) => {
    const value = it.variable.hidden ? null : it.variable.text;
    if ("mint" in point) {
      const placement = defaultPlacement(point.mint, {
        widthPt: 160,
        heightPt: 60,
      });
      ops.push(
        {
          op: "insertTextFrame",
          args: { pageId: point.mint, bounds: placement.bounds },
        },
        { op: "bindCreated", args: { handle: `v${i}` } } as Mutation,
        ...placeVariableOps(carrier, `$h:v${i}`, 0, it.key, value),
      );
    } else {
      ops.push(
        ...placeVariableOps(
          carrier,
          point.storyId,
          point.offset,
          it.key,
          value,
          point.caret ? point.offset : undefined,
        ),
      );
    }
  });
  const outcome = await host.document.mutate({ op: "batch", args: { ops } });
  if (!outcome.applied) {
    host.log.warn(
      `lower: the ${items.length}-variable batch was refused (${String(errorText(outcome.error))}) — placing each on its own`,
    );
    for (const it of items) {
      const one = await commitLoweredVariable(
        host,
        it.variable,
        it.key,
        null,
        ctx,
      );
      if (one) placed.set(it.key, one);
    }
    return placed;
  }
  if ("mint" in point) {
    // Core may report `handle: null` for a named element; the frames were
    // minted in item order, so the i-th text frame is the i-th variable's.
    const frames = (outcome.minted ?? []).filter(
      (m) => m.element.kind === "textFrame",
    );
    items.forEach((it, i) => {
      const m =
        (outcome.minted ?? []).find((x) => x.handle === `v${i}`) ?? frames[i];
      if (m?.storyId) placed.set(it.key, { storyId: m.storyId, offset: 0 });
    });
  } else {
    for (const it of items)
      placed.set(it.key, { storyId: point.storyId, offset: point.offset });
  }
  host.log.info(
    `lower: ${placed.size} variable(s) placed as fields in one batch`,
  );
  return placed;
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

/** Apply a lowered visibility decision to its bound element (§9.8 — the
 *  Illustrator "visibility variable"). Writes core's OWN `elementVisible`
 *  property, so the result is the same visibility the Layers panel toggles and
 *  the IDML `Visible` attribute carries — never a parallel system, and never a
 *  delete (which would destroy the element identity every other binding on that
 *  frame is anchored to).
 *
 *  Returns true when a write was applied. `visible: null` (the `Leave` missing
 *  policy) applies NOTHING and returns false — the honest arm.
 *
 *  `elementId` may be given by a caller that already knows the kind (the panel
 *  binds from the selection); absent, it is resolved from the scene tree. */
export async function commitLoweredVisibility(
  host: BundleHost,
  lowered: LoweredVisibility,
  elementId?: ElementId | null,
  ctx?: LowerContext,
): Promise<boolean> {
  if (lowered.visible === null) {
    host.log.info(
      `visibility "${lowered.target}": the missing policy is Leave — nothing written ` +
        "(an unresolved binding never blanks artwork)",
    );
    return false;
  }
  const target =
    elementId ?? (await resolveElementId(host, lowered.target, ctx));
  if (!target) {
    host.log.warn(
      `visibility "${lowered.target}": the bound element is not in the document ` +
        "(deleted, or the host exposes no scene tree) — nothing written",
    );
    return false;
  }
  const muts = visibilityToMutations(lowered, target);
  if (muts.length === 0) return false;
  const outcome = await host.document.mutate(muts[0]);
  if (!outcome.applied) {
    host.log.warn(
      `visibility "${lowered.target}": setElementProperty rejected`,
    );
    return false;
  }
  host.log.info(
    `visibility "${lowered.target}" set to ${lowered.visible ? "shown" : "hidden"}`,
  );
  return true;
}

/** Commit a planned data-set application as ONE undoable batch (§9.9).
 *
 *  This is the undo-shape decision, made in one place and measured in
 *  `data-host-model/src/__tests__/variables.test.ts`: switching a data set moves
 *  N variables but costs the user ONE ⌘Z, because every write goes in a single
 *  `batch`. Returns `{applied, skipped}` — the count written and the per-variable
 *  reasons for everything that was not, which the panel SHOWS. A data set that
 *  half-applies in silence is the failure this reports its way out of. */
export async function commitDataSet(
  host: BundleHost,
  plan: DataSetPlan,
): Promise<{ applied: number; skipped: Record<string, string> }> {
  const batch = dataSetBatch(plan);
  if (!batch) {
    host.log.info("data set: nothing applicable to write");
    return { applied: 0, skipped: plan.skipped };
  }
  const outcome = await host.document.mutate(batch);
  if (!outcome.applied) {
    host.log.warn("data set: the apply batch was rejected — nothing changed");
    return { applied: 0, skipped: plan.skipped };
  }
  host.log.info(
    `data set applied: ${plan.ops.length} variable(s) in one undo step` +
      (Object.keys(plan.skipped).length > 0
        ? `; skipped ${Object.keys(plan.skipped).join(", ")}`
        : ""),
  );
  return { applied: plan.ops.length, skipped: plan.skipped };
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
 *  data-driven half; this drives the host mutations that apply the named
 *  DOCUMENT style (never a parallel styling system, never a literal). For a
 *  table rule it mints the cell style once (idempotent) then writes one per-cell
 *  `appliedCellStyle` over the fired rows of `target`; a paragraph/character rule
 *  emits one `applyStyle` over the target story range. Returns the count of
 *  applied style writes (0 when the rule fired on nothing or the target kind does
 *  not match the action). */
export async function commitRule(
  host: BundleHost,
  result: RuleResult,
  target: RuleTarget,
): Promise<number> {
  const application = toRuleApplication(result);
  // A table rule needs its named cell style to exist before the per-cell apply.
  // A style picked from the document's own cell styles already does.
  if (application.apply.kind === "table" && target.kind === "tableColumn") {
    let existing: string | null = null;
    let exactSelf = false;
    try {
      const styles = await host.document.collection<{
        selfId: string;
        name?: string;
      }>("cellStyles");
      const name = application.apply.name;
      existing =
        styles.find(
          (st) =>
            st.selfId === name ||
            st.selfId === cellStyleSelf(name) ||
            st.name === name,
        )?.selfId ?? null;
      exactSelf = styles.some((st) => st.selfId === name);
    } catch {
      // no collection read: mint it (idempotent at the host)
    }
    // ADR 558, protocol 71: the rule is a property binding over the cells'
    // `appliedCellStyle` — `cell:` addresses need no story id — and a missing
    // style is created in the same host.objects batch: ONE undo step.
    if (await textVariablesOn(host)) {
      const ops = ruleCellOps(
        target.tableId,
        target.col,
        target.headerRows,
        result.fires,
        application.apply.name,
        existing,
      );
      if (ops.length === 0) return 0;
      const out = await host.objects.batch(ops, {
        label: tr(STATUS.ruleUndo, { scope: result.scope }),
      });
      if (!out.applied) {
        host.log.warn(
          `rule (scope "${result.scope}"): style application batch rejected (${out.reason ?? out.code})`,
        );
        return 0;
      }
      const sets = ops.filter((o) => o.op === "set").length;
      host.log.info(
        `rule (scope "${result.scope}") applied cell style "${application.apply.name}" to ${sets} cell(s)`,
      );
      return sets;
    }
    if (!exactSelf)
      await host.document.mutate(createRuleCellStyle(application.apply.name));
  }
  // A per-record paragraph rule addresses paragraphs by their live ranges.
  let paragraphs: ReturnType<typeof paragraphRanges> = [];
  if (target.kind === "storyParagraphs") {
    try {
      const story = await host.document.storyContent(target.storyId);
      paragraphs = story ? paragraphRanges(story.paragraphs) : [];
    } catch (err) {
      host.log.warn(
        `rule (scope "${result.scope}"): the story could not be read (${String(err)})`,
      );
    }
  }
  const muts = ruleMutations(application, target, paragraphs);
  if (muts.length === 0) {
    host.log.info(
      `rule (scope "${result.scope}") fired on ${result.fires.length}/${result.total} records ` +
        "but produced no applicable mutations for the given target",
    );
    return 0;
  }
  const outcome = await host.document.mutate({
    op: "batch",
    args: { ops: muts },
  });
  if (!outcome.applied) {
    host.log.warn(
      `rule (scope "${result.scope}"): style application batch rejected`,
    );
    return 0;
  }
  host.log.info(
    `rule (scope "${result.scope}") applied style "${application.apply.name}" to ` +
      `${muts.length} target(s) (${result.fires.length}/${result.total} records fired)`,
  );
  return muts.length;
}
