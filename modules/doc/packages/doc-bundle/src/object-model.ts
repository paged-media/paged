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

// paged.doc's OBJECT MODEL (ADR 323): a placed Word document, its blocks,
// runs and mail-merge fields, addressable through `host.objects` by scripts,
// the Node CLI, data bindings and schema-driven fields.
//
//   plugin:media.paged.doc/docxDocument/<frame>
//   plugin:media.paged.doc/block/<frame>/b<i>              paragraph or table
//   plugin:media.paged.doc/block/<frame>/b<i>/c<k>/p<m>    a table cell's
//                                                          paragraph (listed
//                                                          within its table)
//   plugin:media.paged.doc/block/<frame>/b<i>/i<k>         an inline picture
//   plugin:media.paged.doc/run/<frame>/b<i>/r<j>           a body run
//   plugin:media.paged.doc/run/<frame>/b<i>/c<k>/p<m>/r<j> a table-cell run
//   plugin:media.paged.doc/mergeField/<frame>/b<i>/f<o>    the o-th MERGEFIELD
//                                                          of a paragraph
//
// Ids are LOWERED story coordinates — the coordinates save-back patches by —
// so they are stable for as long as the document's block structure is (text
// writes never change it). A binding stores a selector over the field's
// NAME (`mergeField[name="First Name"]`), never an id (ADR 559).
//
// The state is what the frame's label names (doc-state.ts): the .docx part
// and the docLowered cache. A write (`run.text`, `mergeField.value`,
// `block.text`, `block.listItems`) is one ObjectWrite, ONE undo step:
//   · the engine (docx-js `save_object_edits`) patches the .docx — the run's
//     `w:t` only; a merge field's RESULT runs, never its field code; a
//     paragraph's text as its first run's, the others emptied (so the first
//     run's look carries the text); a list's items removed whole or added as
//     copies of its last item's paragraph (the same list, the same look);
//   · the poured native text changes in the same batch (deleteRange +
//     insertText at the run's place in its story — in a table cell, at its
//     place in the cell — checked against the live paragraph or cell first:
//     one edited on the canvas since is refused, not written over);
//   · the new .docx and its lowering are content-addressed parts, and the
//     label names them — undo reverts the label to the previous state.
// No DOCX semantics here: which runs a field spans is the engine's answer,
// where a run was poured is doc-host-model's.

import { WORD_COMMAND } from "./word/commands.js";
import { STORY_COMMANDS, type StoryCommandResult } from "./story/ids.js";
import {
  REVIEW_COMMAND,
  type ReviewArgs,
  type ReviewResult,
} from "./word/review.js";
import type { LoweredDoc, LoweredParagraph } from "@paged-media/doc-host-model";
import {
  bodyParagraphLocation,
  bodyRunLocation,
  cellRunLocation,
} from "@paged-media/doc-host-model";
import type {
  Address,
  BundleHost,
  ElementId,
  MutationInput,
  ObjectKindContribution,
  ObjectModelContribution,
  ObjectModelHandle,
  ObjectOp,
  ObjectValue,
  ObjectWrite,
  PartChange,
  PropertySchema,
  TypedCommandContribution,
} from "@paged-media/plugin-api";
import {
  escapeLabelValue,
  fromElementId,
  parseAddress,
} from "@paged-media/plugin-sdk";

import { documentStays } from "@paged-media/helpers";
import { t } from "@paged-media/strings";

import manifestJson from "../manifest.json" with { type: "json" };
import { documentHere } from "./document-here.js";
import { DocEngine } from "./engine.js";
import { DOC } from "./messages.js";
import { headingLevel, styleNameById } from "./panels/outline-model.js";
import { locateTables } from "./tables.js";
import { docTemplateFields } from "./template-fields.js";
import {
  discoverDocs,
  LABEL_KEY,
  plannedState,
  readDocBytes,
  readLowered,
  tableLayoutOf,
  type DocState,
} from "./doc-state.js";

export const PLUGIN_ID = "media.paged.doc";

type KindName = "docxDocument" | "block" | "run" | "mergeField";

/** The schema rows the manifest declares for `kind` (one declaration). */
export function schemaOf(kind: KindName): readonly PropertySchema[] {
  const k = manifestJson.contributes.objectModel.kinds.find(
    (x) => x.kind === kind,
  );
  if (!k)
    throw new Error(
      `paged.doc: the manifest declares no object kind "${kind}"`,
    );
  return k.schema as unknown as readonly PropertySchema[];
}

const decl = (id: string) => {
  const c = manifestJson.contributes.objectModel.commands.find(
    (x) => x.id === id,
  );
  if (!c)
    throw new Error(
      `paged.doc: the manifest declares no typed command "${id}"`,
    );
  return c as unknown as Pick<
    TypedCommandContribution,
    "id" | "title" | "args" | "result"
  >;
};

/** The address of one of this bundle's objects. */
export const docAddress = (kind: KindName, id: string): Address =>
  `plugin:${PLUGIN_ID}/${kind}/${id}`;

/** The schema-driven panel fields (ADR 323 / Wave 4) for the host's shared
 *  `PropertyField`: what the outline panel shows per selection. */
export const PANEL_FIELDS: ReadonlyArray<{
  kind: KindName;
  path: string;
  group: string;
}> = [
  { kind: "docxDocument", path: "fileName", group: "Document" },
  { kind: "docxDocument", path: "blockCount", group: "Document" },
  { kind: "docxDocument", path: "mergeFieldNames", group: "Mail merge" },
  { kind: "mergeField", path: "value", group: "Mail merge" },
  { kind: "block", path: "paragraphStyle", group: "Block" },
  { kind: "run", path: "text", group: "Run" },
];

// ------------------------------------------------------------ ids

/** A parsed object id: the frame plus the lowered coordinates. */
interface DocId {
  frame: string;
  block?: number;
  image?: number;
  cell?: number;
  para?: number;
  run?: number;
  field?: number;
}

const SEG = /^(b|i|c|p|r|f)(\d+)$/;

function parseId(address: Address, kind: KindName): DocId | null {
  const a = parseAddress(address);
  if (
    !a ||
    a.kind !== "plugin" ||
    a.plugin !== PLUGIN_ID ||
    a.objectKind !== kind
  )
    return null;
  const [frame, ...segs] = a.id.split("/");
  if (!frame) return null;
  const id: DocId = { frame };
  const key = {
    b: "block",
    i: "image",
    c: "cell",
    p: "para",
    r: "run",
    f: "field",
  } as const;
  for (const s of segs) {
    const m = SEG.exec(s);
    if (!m) return null;
    const k = key[m[1] as keyof typeof key];
    if (id[k] !== undefined) return null;
    id[k] = Number(m[2]);
  }
  const shape: Record<KindName, (d: DocId) => boolean> = {
    docxDocument: () => segs.length === 0,
    block: (d) =>
      d.block !== undefined &&
      d.run === undefined &&
      d.field === undefined &&
      (d.cell === undefined) === (d.para === undefined) &&
      (d.cell === undefined || d.image === undefined),
    run: (d) =>
      d.block !== undefined &&
      d.run !== undefined &&
      (d.cell === undefined) === (d.para === undefined),
    mergeField: (d) =>
      d.block !== undefined &&
      d.field !== undefined &&
      (d.cell === undefined) === (d.para === undefined),
  };
  return shape[kind](id) ? id : null;
}

const idText = (d: DocId, tail: string) =>
  [
    d.frame,
    `b${d.block}`,
    ...(d.cell !== undefined ? [`c${d.cell}`, `p${d.para}`] : []),
    tail,
  ].join("/");

// ----------------------------------------------------- reading helpers

const val = (value: unknown): ObjectValue => ({ kind: "value", value });
const refuse = (
  code: "badAddress" | "unknownAddress" | "unknownPath",
  reason: string,
): ObjectValue => ({
  kind: "refused",
  code,
  reason,
});

/** A document's state and lowering by frame id (one discovery per call). */
async function docOf(
  host: BundleHost,
  frame: string,
): Promise<{ state: DocState; ir: LoweredDoc } | null> {
  const state = (await discoverDocs(host)).find(
    (s) => (s.frame as { id: string }).id === frame,
  );
  if (!state) return null;
  const ir = await readLowered(host, state);
  return ir ? { state, ir } : null;
}

/** The paragraph a run / field id names (body or table cell). */
function paragraphOf(ir: LoweredDoc, d: DocId): LoweredParagraph | null {
  const b = ir.story.blocks[d.block ?? -1];
  if (!b) return null;
  if (d.cell === undefined) return b.kind === "paragraph" ? b : null;
  if (b.kind !== "table") return null;
  return b.cells[d.cell]?.paragraphs[d.para ?? -1] ?? null;
}

/** Every paragraph with its id prefix: body paragraphs and table cells. */
function paragraphs(
  ir: LoweredDoc,
  frame: string,
): Array<{ d: DocId; p: LoweredParagraph }> {
  const out: Array<{ d: DocId; p: LoweredParagraph }> = [];
  ir.story.blocks.forEach((b, block) => {
    if (b.kind === "paragraph") out.push({ d: { frame, block }, p: b });
    else
      b.cells.forEach((c, cell) =>
        c.paragraphs.forEach((p, para) =>
          out.push({ d: { frame, block, cell, para }, p }),
        ),
      );
  });
  return out;
}

/** The merge fields of a paragraph: occurrence → its result run indices. */
function fieldsOf(p: LoweredParagraph): Map<number, number[]> {
  const out = new Map<number, number[]>();
  p.runs.forEach((r, i) => {
    const o = r.mergeField?.occurrence;
    if (o === undefined) return;
    out.set(o, [...(out.get(o) ?? []), i]);
  });
  return out;
}

const textOfParagraph = (p: LoweredParagraph) =>
  p.runs.map((r) => r.text).join("");

/** The blocks of the list `block` is an item of: the contiguous body
 *  paragraphs that share its `w:numId`, first to last. `null` when the
 *  block is not a list item. */
export function listRange(
  ir: LoweredDoc,
  block: number,
): { first: number; last: number } | null {
  const numId = (b: LoweredDoc["story"]["blocks"][number] | undefined) =>
    b?.kind === "paragraph" ? (b.list?.numId ?? null) : null;
  const id = numId(ir.story.blocks[block]);
  if (id === null) return null;
  let first = block;
  while (first > 0 && numId(ir.story.blocks[first - 1]) === id) first -= 1;
  let last = block;
  while (numId(ir.story.blocks[last + 1]) === id) last += 1;
  return { first, last };
}

/** The items of the list `block` is in, as text; `null` when it is none. */
function listItemsOf(ir: LoweredDoc, block: number): string[] | null {
  const range = listRange(ir, block);
  if (!range) return null;
  const out: string[] = [];
  for (let i = range.first; i <= range.last; i += 1) {
    const b = ir.story.blocks[i]!;
    if (b.kind === "paragraph") out.push(textOfParagraph(b));
  }
  return out;
}

// ---------------------------------------------------------- writing

class Rejected extends Error {}

/** What one document's writes come to, before they are committed. */
interface DocPlan {
  state: DocState;
  ir: LoweredDoc;
  runs: Array<{
    block: number;
    cell?: number;
    para?: number;
    run: number;
    text: string;
  }>;
  mergeFields: Array<{
    block: number;
    cell?: number;
    para?: number;
    occurrence: number;
    value: string;
  }>;
  /** Native text writes: one per edited run, by its lowered place. */
  native: Array<{
    block: number;
    cell?: number;
    para?: number;
    run: number;
    text: string;
  }>;
  /** Body paragraphs removed whole (a list's items taken away). */
  deleteParagraphs: number[];
  /** Paragraphs added: copies of `source` after `after`, in order. */
  cloneParagraphs: Array<{ source: number; after: number; text: string }>;
  /** The paragraphs this plan writes whole (text, list items), so one is
   *  not written twice: a body block by its index, a cell paragraph as
   *  `<block>/<cell>/<para>` ({@link paraKey}). */
  written: Set<string>;
  /** The paragraphs whose single runs or merge fields this plan writes. */
  partial: Set<string>;
}

const utf8 = (s: string) => new TextEncoder().encode(s).length;

/** A paragraph's key in a plan's `written` / `partial`. */
const paraKey = (d: { block?: number; cell?: number; para?: number }) =>
  d.cell === undefined ? `${d.block}` : `${d.block}/${d.cell}/${d.para}`;

/** The cell part of a plan entry: present only for a table cell. */
const cellPart = (d: DocId) =>
  d.cell === undefined ? {} : { cell: d.cell, para: d.para };

/** Plan and turn the per-document plans into ONE ObjectWrite. */
async function commitPlans(
  host: BundleHost,
  plans: Map<string, DocPlan>,
): Promise<ObjectWrite> {
  const labels: Array<{ frame: ElementId; text: string }> = [];
  const parts: PartChange[] = [];
  const mutations: MutationInput[] = [];
  for (const plan of plans.values()) {
    const bytes = await readDocBytes(host, plan.state);
    if (!bytes)
      throw new Rejected(
        `the .docx part ${plan.state.data.part} is missing — re-link the document`,
      );
    // 1. The .docx, patched by the engine, and its new lowering.
    const engine = await DocEngine.boot();
    let saved: Uint8Array;
    try {
      engine.loadDocx(bytes);
      engine.setMidPageColumns(plan.state.data.midPageColumns ?? true);
      let out: { bytes: Uint8Array; skips: string[] };
      try {
        out = engine.saveObjectEdits({
          runs: plan.runs,
          mergeFields: plan.mergeFields,
          deleteParagraphs: plan.deleteParagraphs,
          cloneParagraphs: plan.cloneParagraphs,
        });
      } catch (err) {
        throw new Rejected(String(err instanceof Error ? err.message : err));
      }
      if (out.skips.length > 0)
        throw new Rejected(
          `save-back refused the edit: ${out.skips.join("; ")}`,
        );
      saved = out.bytes;
    } finally {
      engine.dispose();
    }
    const after = await DocEngine.boot();
    let ir: LoweredDoc;
    try {
      after.loadDocx(saved);
      after.setMidPageColumns(plan.state.data.midPageColumns ?? true);
      ir = after.lowered();
    } finally {
      after.dispose();
    }
    // 2. The native text: each edited run's range in the LIVE story, checked.
    const stories = plan.state.data.sections ?? [];
    const edits: Array<{
      story: string;
      start: number;
      end: number;
      text: string;
    }> = [];
    const contents = new Map<
      string,
      Array<{ runs: Array<{ text: string }> }>
    >();
    /** The live paragraphs of the story `at` names, checked against the
     *  lowering: a paragraph edited on the canvas since is refused. */
    const live = async (
      at: { story: number; paragraph: number; paragraphText: string },
      block: number,
    ) => {
      const storyId = stories[at.story];
      if (!storyId)
        throw new Rejected(
          "the document's label names no story to write (placed by an older version)",
        );
      let paras = contents.get(storyId);
      if (!paras) {
        const c = await host.document.storyContent(storyId);
        if (!c) throw new Rejected(`story ${storyId} cannot be read`);
        paras = c.paragraphs;
        contents.set(storyId, paras);
      }
      const here = paras[at.paragraph];
      if (!here || here.runs.map((r) => r.text).join("") !== at.paragraphText) {
        throw new Rejected(
          `the paragraph of block ${block} was edited on the canvas since the document was last written; ` +
            "export the document (save-back) before writing it through the object model",
        );
      }
      let start = 0;
      for (let k = 0; k < at.paragraph; k += 1)
        start += utf8(paras[k]!.runs.map((r) => r.text).join("")) + 1;
      return { storyId, start, end: start + utf8(at.paragraphText) };
    };
    const paragraphAt = (block: number) => {
      const at = bodyParagraphLocation(
        plan.ir,
        block,
        tableLayoutOf(plan.state.data),
      );
      if (!at)
        throw new Rejected(
          `block ${block} has no place in a story this document can write`,
        );
      return at;
    };
    // A list's items taken away: from the end of the item before the first
    // one to the end of the last, so the paragraph breaks go with them.
    const removed = [...plan.deleteParagraphs].sort((x, y) => x - y);
    const ranges: Array<[number, number]> = [];
    for (const b of removed) {
      const r = ranges.at(-1);
      if (r && r[1] === b - 1) r[1] = b;
      else ranges.push([b, b]);
    }
    for (const [from, to] of ranges) {
      const before = paragraphAt(from - 1);
      const last = paragraphAt(to);
      if (before.story !== last.story)
        throw new Rejected(
          `the list ending at block ${to} spans two stories and cannot lose items`,
        );
      for (let b = from; b <= to; b += 1) await live(paragraphAt(b), b);
      const a = await live(before, from - 1);
      const z = await live(last, to);
      edits.push({ story: a.storyId, start: a.end, end: z.end, text: "" });
    }
    // Items added: a paragraph break and the text of each, at the end of
    // the item they follow (the new paragraphs take its properties).
    const appended = new Map<number, string[]>();
    for (const c of plan.cloneParagraphs)
      appended.set(c.after, [...(appended.get(c.after) ?? []), c.text]);
    for (const [after, texts] of appended) {
      const z = await live(paragraphAt(after), after);
      edits.push({
        story: z.storyId,
        start: z.end,
        end: z.end,
        text: texts.map((t) => `\n${t}`).join(""),
      });
    }
    // A table cell's runs: the native table is found on the canvas by
    // signature (`locateTables`), the cell is its row and column; checked
    // against the cell's live text.
    let located: Awaited<ReturnType<typeof locateTables>> | null = null;
    const cells = new Map<
      string,
      { story: string; tableId: string; row: number; col: number }
    >();
    const liveCell = async (
      at: NonNullable<ReturnType<typeof cellRunLocation>>,
      block: number,
    ) => {
      if (!stories[at.story])
        throw new Rejected(
          "the document's label names no story to write (placed by an older version)",
        );
      located ??= await locateTables(host, plan.ir, stories);
      const place = located.places.get(block);
      if (!place)
        throw new Rejected(
          `the table of block ${block} cannot be found on the canvas (deleted, or reshaped with every cell edited)`,
        );
      const key = `${place.tableId}/${at.row},${at.col}`;
      if (!cells.has(key)) {
        const text = place.cells[`${at.row},${at.col}`];
        if (text === undefined)
          throw new Rejected(
            `the cell of block ${block} cannot be read; this engine cannot write a table cell`,
          );
        if (text !== at.cellText)
          throw new Rejected(
            `a cell of block ${block} was edited on the canvas since the document was last written; ` +
              "export the document (save-back) before writing it through the object model",
          );
        cells.set(key, {
          story: place.storyId,
          tableId: place.tableId,
          row: at.row,
          col: at.col,
        });
      }
      return cells.get(key)!;
    };
    const cellEdits: Array<{
      cell: { story: string; tableId: string; row: number; col: number };
      start: number;
      end: number;
      text: string;
    }> = [];
    for (const n of plan.native) {
      if (n.cell !== undefined) {
        const at = cellRunLocation(plan.ir, n.block, n.cell, n.para!, n.run);
        if (!at)
          throw new Rejected(
            `block ${n.block} cell ${n.cell} has no place in a table this document can write`,
          );
        const cell = await liveCell(at, n.block);
        const start = utf8(at.prefix);
        cellEdits.push({
          cell,
          start,
          end: start + utf8(at.text),
          text: n.text,
        });
        continue;
      }
      const at = bodyRunLocation(
        plan.ir,
        n.block,
        n.run,
        tableLayoutOf(plan.state.data),
      );
      if (!at)
        throw new Rejected(
          `block ${n.block} run ${n.run} has no place in a story this document can write`,
        );
      const para = await live(at, n.block);
      const start = para.start + utf8(at.prefix);
      edits.push({
        story: para.storyId,
        start,
        end: start + utf8(at.text),
        text: n.text,
      });
    }
    // Back to front, so an edit never moves the offsets of the next.
    edits.sort((a, b) =>
      a.story === b.story ? b.start - a.start : a.story < b.story ? -1 : 1,
    );
    for (const e of edits) {
      if (e.end > e.start)
        mutations.push({
          op: "deleteRange",
          args: { storyId: e.story, start: e.start, end: e.end },
        } as MutationInput);
      if (e.text.length > 0)
        mutations.push({
          op: "insertText",
          args: { storyId: e.story, offset: e.start, text: e.text },
        } as MutationInput);
    }
    // The cells' edits, back to front within each cell (cell-local offsets).
    cellEdits.sort((a, b) => b.start - a.start);
    for (const e of cellEdits) {
      const cell = {
        tableId: e.cell.tableId,
        row: e.cell.row,
        col: e.cell.col,
      };
      if (e.end > e.start)
        mutations.push({
          op: "deleteRange",
          args: { storyId: e.cell.story, start: e.start, end: e.end, cell },
        } as MutationInput);
      if (e.text.length > 0)
        mutations.push({
          op: "insertText",
          args: { storyId: e.cell.story, offset: e.start, text: e.text, cell },
        } as MutationInput);
    }
    // 3. The new state's parts and the label naming them.
    const next = await plannedState(plan.state, saved, ir);
    parts.push(...next.parts);
    labels.push({ frame: plan.state.frame, text: next.labelText });
  }
  if (labels.length === 0) return { kind: "mutations", mutations };
  const [first, ...rest] = labels;
  for (const l of rest) {
    mutations.push({
      op: "setPluginMetadata",
      args: {
        elementId: l.frame,
        key: LABEL_KEY,
        value: escapeLabelValue(l.text),
        caller: PLUGIN_ID,
      },
    } as MutationInput);
  }
  return {
    kind: "both",
    mutations,
    parts,
    host: fromElementId(first!.frame),
    labelKey: LABEL_KEY,
    labelValue: first!.text,
  };
}

/** Plan a paragraph's whole text: the first run takes it, the others are
 *  emptied (as a merge field's result runs are). */
function planParagraphText(
  p: DocPlan,
  at: DocId,
  text: string,
  where: string,
): void {
  const block = at.block!;
  const b = paragraphOf(p.ir, at);
  if (!b) throw new Rejected(`${where}: only a paragraph's text is writable`);
  if (text.includes("\n") || text.includes("\r"))
    throw new Rejected(
      `${where}: a paragraph's text is one paragraph and cannot hold a line break`,
    );
  if (b.runs.length === 0)
    throw new Rejected(
      `${where}: the paragraph is empty in the Word document, so it has no run to carry text`,
    );
  const key = paraKey(at);
  if (p.written.has(key) || p.partial.has(key))
    throw new Rejected(`${where}: block ${key} is written twice in one batch`);
  p.written.add(key);
  b.runs.forEach((_, run) => {
    const t = run === 0 ? text : "";
    p.runs.push({ block, ...cellPart(at), run, text: t });
    p.native.push({ block, ...cellPart(at), run, text: t });
  });
}

/** `block.text` (a paragraph's text) or `block.listItems` (the items of the
 *  list the block is in: the first items take the new texts, the rest go,
 *  and items past the old count are copies of the last item). */
function planBlock(
  p: DocPlan,
  d: DocId,
  address: string,
  path: string,
  value: unknown,
): void {
  if (d.image !== undefined)
    throw new Rejected(`${address}: a picture has no text to write`);
  const block = d.block!;
  if (path === "text") {
    planParagraphText(p, d, value as string, address);
    return;
  }
  if (d.cell !== undefined)
    throw new Rejected(`${address}: a table cell's paragraph is no list item`);
  const range = listRange(p.ir, block);
  if (!range) throw new Rejected(`${address}: the block is not a list item`);
  const items = value as readonly string[];
  if (!Array.isArray(items) || items.some((t) => typeof t !== "string"))
    throw new Rejected(`${address}: a list's items are a list of texts`);
  if (items.length === 0)
    throw new Rejected(`${address}: a list keeps at least one item`);
  const count = range.last - range.first + 1;
  items.forEach((text, i) => {
    if (i < count) {
      const b = p.ir.story.blocks[range.first + i]!;
      const old = b.kind === "paragraph" ? textOfParagraph(b) : "";
      if (old !== text)
        planParagraphText(
          p,
          { frame: d.frame, block: range.first + i },
          text,
          `${address} item ${i + 1}`,
        );
      return;
    }
    if (text.includes("\n") || text.includes("\r"))
      throw new Rejected(
        `${address} item ${i + 1}: an item is one paragraph and cannot hold a line break`,
      );
    p.cloneParagraphs.push({
      source: range.last,
      after: range.last,
      text,
    });
  });
  for (let i = items.length; i < count; i += 1) {
    const key = `${range.first + i}`;
    if (p.written.has(key) || p.partial.has(key))
      throw new Rejected(
        `${address}: block ${range.first + i} is written twice in one batch`,
      );
    p.written.add(key);
    p.deleteParagraphs.push(range.first + i);
  }
}

/** The PLUGIN-level planner (ADR 323): every write op of a batch on any of
 *  this bundle's kinds, grouped into ONE plan per document — run and merge
 *  field writes on the same document compose into one save-back and one
 *  label — answered as ONE write. */
async function planDocOps(
  screen: BundleHost,
  ops: readonly ObjectOp[],
): Promise<ObjectWrite> {
  const host = documentHere(screen);
  const stays = documentStays(screen);
  try {
    const plans = new Map<string, DocPlan>();
    const states = await discoverDocs(host);
    for (const op of ops) {
      if (op.op !== "set")
        throw new Rejected(
          `paged.doc objects take set only (${op.op} refused)`,
        );
      const a = parseAddress(op.address);
      const kind = a && a.kind === "plugin" ? a.objectKind : "";
      if (kind !== "run" && kind !== "mergeField" && kind !== "block") {
        throw new Rejected(
          `${op.address}: a Word document is written through its blocks, runs and merge fields`,
        );
      }
      const d = parseId(op.address, kind);
      if (!d) throw new Rejected(`${op.address} is not a ${kind} address`);
      const writable =
        kind === "run"
          ? op.path === "text"
          : kind === "mergeField"
            ? op.path === "value"
            : op.path === "text" || op.path === "listItems";
      if (!writable) {
        throw new Rejected(`${kind}.${op.path} is not writable`);
      }
      let p = plans.get(d.frame);
      if (!p) {
        const state = states.find(
          (s) => (s.frame as { id: string }).id === d.frame,
        );
        if (!state)
          throw new Rejected(
            `${op.address}: no Word document on frame ${d.frame}`,
          );
        const ir = await readLowered(host, state);
        if (!ir)
          throw new Rejected(`${op.address}: the document's parts are missing`);
        p = {
          state,
          ir,
          runs: [],
          mergeFields: [],
          native: [],
          deleteParagraphs: [],
          cloneParagraphs: [],
          written: new Set(),
          partial: new Set(),
        };
        plans.set(d.frame, p);
      }
      if (kind === "block") {
        planBlock(p, d, op.address, op.path, op.value);
        continue;
      }
      const para = paragraphOf(p.ir, d);
      if (!para) throw new Rejected(`${op.address}: no such paragraph`);
      if (p.written.has(paraKey(d)))
        throw new Rejected(
          `${op.address}: block ${paraKey(d)} is written twice in one batch`,
        );
      p.partial.add(paraKey(d));
      const value = op.value as string;
      if (kind === "run") {
        if (d.run! >= para.runs.length)
          throw new Rejected(`${op.address}: no such run`);
        p.runs.push({
          block: d.block!,
          ...cellPart(d),
          run: d.run!,
          text: value,
        });
        p.native.push({
          block: d.block!,
          ...cellPart(d),
          run: d.run!,
          text: value,
        });
      } else {
        const runs = fieldsOf(para).get(d.field!);
        if (!runs) throw new Rejected(`${op.address}: no such merge field`);
        p.mergeFields.push({
          block: d.block!,
          ...cellPart(d),
          occurrence: d.field!,
          value,
        });
        runs.forEach((r, k) =>
          p!.native.push({
            block: d.block!,
            ...cellPart(d),
            run: r,
            text: k === 0 ? value : "",
          }),
        );
      }
    }
    const write = await commitPlans(host, plans);
    // The host applies the answer to the document on screen.
    if (!stays()) throw new Rejected("another document is on screen now");
    return write;
  } catch (err) {
    if (err instanceof Rejected)
      return { kind: "rejected", reason: err.message };
    throw err;
  }
}

/** A `list` scope (`query.within`) → the frame (and block) it confines
 *  to: one of this bundle's documents or blocks, or the page item hosting a
 *  document (`<frame> > plugin:media.paged.doc/<kind>` — a panel's
 *  selection). `null` = unscoped. */
function scopeOf(
  within: string | undefined,
): { frame: string; block?: number } | null {
  if (!within) return null;
  const doc = parseId(within, "docxDocument");
  if (doc) return { frame: doc.frame };
  const block = parseId(within, "block");
  if (block) return { frame: block.frame, block: block.block };
  const a = parseAddress(within);
  if (a && (a.kind === "item" || a.kind === "frame")) return { frame: a.id };
  return { frame: "\u0000none" };
}

// ------------------------------------------------------------- kinds

function documentKind(host: BundleHost): ObjectKindContribution {
  return {
    kind: "docxDocument",
    title: t(DOC.kindDocument),
    schema: schemaOf("docxDocument"),
    content: {
      kind: "blob",
      mime: [
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ],
    },
    hostOf: (address) => {
      const d = parseId(address, "docxDocument");
      return d ? `frame:${d.frame}` : null;
    },
    async list(query) {
      const scoped = scopeOf(query.within);
      return (await discoverDocs(host))
        .map((s) => (s.frame as { id: string }).id)
        .filter((frame) => !scoped || scoped.frame === frame)
        .map((frame) => docAddress("docxDocument", frame));
    },
    async get(address, path) {
      const d = parseId(address, "docxDocument");
      if (!d)
        return refuse(
          "badAddress",
          `${address} is not a Word document address`,
        );
      const doc = await docOf(host, d.frame);
      if (!doc)
        return refuse(
          "unknownAddress",
          `${address}: no Word document on frame ${d.frame}`,
        );
      const { state, ir } = doc;
      const all = paragraphs(ir, d.frame);
      switch (path) {
        case "fileName":
          return val(state.data.fileName ?? null);
        case "frame":
          return val(fromElementId(state.frame));
        case "stories":
          return val((state.data.sections ?? []).map((s) => `story:${s}`));
        case "sourcePart":
          return val(state.data.part);
        case "blockCount":
          return val(ir.story.blocks.length);
        case "paragraphCount":
          return val(
            ir.story.blocks.filter((b) => b.kind === "paragraph").length,
          );
        case "tableCount":
          return val(ir.story.blocks.filter((b) => b.kind === "table").length);
        case "imageCount":
          return val(all.reduce((n, x) => n + (x.p.images?.length ?? 0), 0));
        case "mergeFieldNames": {
          const names: string[] = [];
          for (const { p } of all)
            for (const r of p.runs)
              if (r.mergeField && !names.includes(r.mergeField.name))
                names.push(r.mergeField.name);
          return val(names);
        }
        case "diagnostics":
          return val(ir.diagnostics.map((x) => x.message));
        case "content": {
          const bytes = await readDocBytes(host, state);
          return bytes
            ? val(bytes)
            : refuse("unknownAddress", `${address}: the .docx part is missing`);
        }
        default:
          return refuse("unknownPath", `docxDocument has no path "${path}"`);
      }
    },
  };
}

function blockKind(host: BundleHost): ObjectKindContribution {
  return {
    kind: "block",
    title: t(DOC.kindBlock),
    schema: schemaOf("block"),
    hostOf: (address) => {
      const d = parseId(address, "block");
      return d ? `frame:${d.frame}` : null;
    },
    async list(query) {
      const scoped = scopeOf(query.within);
      const out: Address[] = [];
      for (const s of await discoverDocs(host)) {
        const frame = (s.frame as { id: string }).id;
        if (scoped && scoped.frame !== frame) continue;
        const ir = await readLowered(host, s);
        // Within a table: its cells' paragraphs.
        if (scoped?.block !== undefined) {
          const t = ir?.story.blocks[scoped.block];
          if (t?.kind === "table")
            t.cells.forEach((c, k) =>
              c.paragraphs.forEach((_, m) =>
                out.push(
                  docAddress("block", `${frame}/b${scoped.block}/c${k}/p${m}`),
                ),
              ),
            );
          continue;
        }
        ir?.story.blocks.forEach((b, i) => {
          out.push(docAddress("block", `${frame}/b${i}`));
          if (b.kind === "paragraph")
            (b.images ?? []).forEach((_, k) =>
              out.push(docAddress("block", `${frame}/b${i}/i${k}`)),
            );
        });
      }
      return out;
    },
    async get(address, path) {
      const d = parseId(address, "block");
      if (!d)
        return refuse("badAddress", `${address} is not a Word block address`);
      const doc = await docOf(host, d.frame);
      const b = doc?.ir.story.blocks[d.block!];
      if (!doc || !b)
        return refuse("unknownAddress", `${address}: no such block`);
      // The paragraph the address names: a body paragraph, or a table
      // cell's (whose `index` is its table's).
      const para = d.cell !== undefined ? paragraphOf(doc.ir, d) : null;
      if (d.cell !== undefined && !para)
        return refuse("unknownAddress", `${address}: no such paragraph`);
      const p = para ?? (b.kind === "paragraph" ? b : null);
      const image = d.image !== undefined ? p?.images?.[d.image] : undefined;
      if (d.image !== undefined && !image)
        return refuse("unknownAddress", `${address}: no such picture`);
      switch (path) {
        case "kind":
          return val(image ? "image" : p ? "paragraph" : b.kind);
        case "index":
          return val(d.block);
        case "text":
          if (image) return val("");
          if (p) return val(textOfParagraph(p));
          if (b.kind !== "table") return val("");
          return val(
            Array.from({ length: b.rows }, (_, r) =>
              b.cells
                .filter((c) => c.row === r)
                .map((c) => c.paragraphs.map(textOfParagraph).join("\n"))
                .join("\t"),
            ).join("\n"),
          );
        case "paragraphStyle":
          return val(!image && p ? (p.paraStyleId ?? null) : null);
        case "headingLevel":
          return val(
            !image && p
              ? headingLevel(p.paraStyleId, styleNameById(doc.ir))
              : null,
          );
        case "bookmarks":
          return val(!image && p ? (p.bookmarks ?? []) : []);
        case "listItems":
          return val(
            image || d.cell !== undefined
              ? null
              : listItemsOf(doc.ir, d.block!),
          );
        case "runCount":
          return val(!image && p ? p.runs.length : 0);
        case "rows":
          return val(!image && !p && b.kind === "table" ? b.rows : null);
        case "columns":
          return val(!image && !p && b.kind === "table" ? b.cols : null);
        case "widthPt":
          return val(image ? image.widthPt : null);
        case "heightPt":
          return val(image ? image.heightPt : null);
        case "document":
          return val(docAddress("docxDocument", d.frame));
        default:
          return refuse("unknownPath", `block has no path "${path}"`);
      }
    },
  };
}

function runKind(host: BundleHost): ObjectKindContribution {
  return {
    kind: "run",
    title: t(DOC.kindRun),
    schema: schemaOf("run"),
    hostOf: (address) => {
      const d = parseId(address, "run");
      return d ? `frame:${d.frame}` : null;
    },
    async list(query) {
      const scope = scopeOf(query.within);
      const out: Address[] = [];
      for (const s of await discoverDocs(host)) {
        const frame = (s.frame as { id: string }).id;
        if (scope && scope.frame !== frame) continue;
        const ir = await readLowered(host, s);
        for (const { d, p } of ir ? paragraphs(ir, frame) : []) {
          if (scope?.block !== undefined && scope.block !== d.block) continue;
          p.runs.forEach((_, j) =>
            out.push(docAddress("run", idText(d, `r${j}`))),
          );
        }
      }
      return out;
    },
    async get(address, path) {
      const d = parseId(address, "run");
      if (!d)
        return refuse("badAddress", `${address} is not a Word run address`);
      const doc = await docOf(host, d.frame);
      const r = doc ? paragraphOf(doc.ir, d)?.runs[d.run!] : undefined;
      if (!r) return refuse("unknownAddress", `${address}: no such run`);
      switch (path) {
        case "text":
          return val(r.text);
        case "characterStyle":
          return val(r.charStyleId ?? null);
        case "hyperlink":
          return val(r.hyperlinkUrl ?? null);
        case "mergeField":
          return val(r.mergeField?.name ?? null);
        case "block":
          return val(
            docAddress(
              "block",
              [
                d.frame,
                `b${d.block}`,
                ...(d.cell !== undefined ? [`c${d.cell}`, `p${d.para}`] : []),
              ].join("/"),
            ),
          );
        default:
          return refuse("unknownPath", `run has no path "${path}"`);
      }
    },
  };
}

function mergeFieldKind(host: BundleHost): ObjectKindContribution {
  return {
    kind: "mergeField",
    title: t(DOC.kindMergeField),
    schema: schemaOf("mergeField"),
    hostOf: (address) => {
      const d = parseId(address, "mergeField");
      return d ? `frame:${d.frame}` : null;
    },
    async list(query) {
      const scoped = scopeOf(query.within);
      const out: Address[] = [];
      for (const s of await discoverDocs(host)) {
        const frame = (s.frame as { id: string }).id;
        if (scoped && scoped.frame !== frame) continue;
        const ir = await readLowered(host, s);
        for (const { d, p } of ir ? paragraphs(ir, frame) : []) {
          if (scoped?.block !== undefined && scoped.block !== d.block) continue;
          for (const o of fieldsOf(p).keys())
            out.push(docAddress("mergeField", idText(d, `f${o}`)));
        }
      }
      return out;
    },
    async get(address, path) {
      const d = parseId(address, "mergeField");
      if (!d)
        return refuse("badAddress", `${address} is not a merge field address`);
      const doc = await docOf(host, d.frame);
      const p = doc ? paragraphOf(doc.ir, d) : null;
      const runs = p ? fieldsOf(p).get(d.field!) : undefined;
      if (!p || !runs)
        return refuse("unknownAddress", `${address}: no such merge field`);
      const f = p.runs[runs[0]!]!.mergeField!;
      switch (path) {
        case "name":
          return val(f.name);
        case "value":
          return val(runs.map((i) => p.runs[i]!.text).join(""));
        case "instruction":
          return val(f.instruction);
        case "before":
          return val(f.before ?? null);
        case "after":
          return val(f.after ?? null);
        case "format":
          return val(f.format ?? []);
        case "mapped":
          return val(f.mapped ?? false);
        case "writable":
          return val(
            d.cell === undefined
              ? bodyRunLocation(doc!.ir, d.block!, runs[0]!) !== null
              : cellRunLocation(
                  doc!.ir,
                  d.block!,
                  d.cell,
                  d.para!,
                  runs[0]!,
                ) !== null,
          );
        case "runs":
          return val(runs.map((i) => docAddress("run", idText(d, `r${i}`))));
        case "block":
          return val(
            docAddress(
              "block",
              [
                d.frame,
                `b${d.block}`,
                ...(d.cell !== undefined ? [`c${d.cell}`, `p${d.para}`] : []),
              ].join("/"),
            ),
          );
        case "document":
          return val(docAddress("docxDocument", d.frame));
        default:
          return refuse("unknownPath", `mergeField has no path "${path}"`);
      }
    },
  };
}

// ---------------------------------------------------------- commands

function typedCommands(
  host: BundleHost,
  place: (
    name: string,
    bytes: Uint8Array,
  ) => Promise<{ frame: ElementId; story: string | null } | null>,
  exportBytes: (state: DocState) => Promise<Uint8Array | null>,
  files: Pick<DocObjectModelDeps, "saveAsDocx" | "pasteRtf"> = {},
): TypedCommandContribution[] {
  const cmd = <A>(
    id: string,
    handler: TypedCommandContribution<A>["handler"],
  ): TypedCommandContribution =>
    ({ ...decl(id), handler }) as TypedCommandContribution;
  /** Call at a command's start, then again before what it found is used:
   *  it refuses when another document has come on screen since. */
  const sameDocument = () => {
    const stays = documentStays(host);
    return () => {
      if (!stays())
        throw new Error("failed: another document is on screen now");
    };
  };
  const docArg = async (ref: string): Promise<DocState> => {
    const unchanged = sameDocument();
    const d = parseId(ref, "docxDocument");
    const state = d
      ? (await discoverDocs(host)).find(
          (s) => (s.frame as { id: string }).id === d.frame,
        )
      : undefined;
    unchanged();
    if (!state)
      throw new Error(`invalidValue: ${ref} is not a placed Word document`);
    return state;
  };
  return [
    cmd<{ bytes: Uint8Array; fileName: string }>(
      "media.paged.doc.command.placeDoc",
      async (_ctx, args) => {
        const placed = await place(args.fileName, args.bytes);
        if (!placed)
          throw new Error(
            "failed: the document could not be placed (see the log and diagnostics)",
          );
        const frame = (placed.frame as { id: string }).id;
        return {
          document: docAddress("docxDocument", frame),
          frame: fromElementId(placed.frame),
          story: placed.story ? `story:${placed.story}` : "",
        };
      },
    ),
    cmd<{ document: string }>(
      "media.paged.doc.command.exportDocx",
      async (_ctx, args) => {
        const state = await docArg(args.document);
        const bytes = await exportBytes(state);
        if (!bytes)
          throw new Error(
            `failed: ${args.document} has no .docx part to export`,
          );
        return { bytes, fileName: state.data.fileName ?? "document.docx" };
      },
    ),
    // Doc ADR 616 — "Save as .docx": the Word document the open document
    // is (its save-back, or a new package for a document not from Word).
    cmd<Record<string, never>>(
      "media.paged.doc.command.saveAsDocx",
      async () => {
        const out = await files.saveAsDocx?.();
        if (!out)
          throw new Error(
            "failed: the document has no text this host can read to write as .docx",
          );
        return out;
      },
    ),
    // Doc ADR 616 — styled paste: RTF (Word's clipboard format) poured at
    // the caret with its styles. The system clipboard does not carry RTF
    // to bundles yet (contract C8), so the RTF comes as the argument.
    cmd<{ rtf: string }>(
      "media.paged.doc.command.pasteRtf",
      async (_ctx, args) => {
        const n = (await files.pasteRtf?.(args.rtf)) ?? 0;
        if (n === 0)
          throw new Error(
            "unavailable: no text caret, or the RTF holds no paragraph",
          );
        return { paragraphs: n };
      },
    ),
    cmd<{ document: string; values: Record<string, string> }>(
      "media.paged.doc.command.fillMergeFields",
      async (ctx, args) => {
        const unchanged = sameDocument();
        const state = await docArg(args.document);
        const frame = (state.frame as { id: string }).id;
        const fields = await ctx.objects.query(
          `plugin:${PLUGIN_ID}/mergeField`,
        );
        const ops: ObjectOp[] = [];
        const seen = new Set<string>();
        for (const address of fields) {
          if (!address.startsWith(docAddress("mergeField", `${frame}/`)))
            continue;
          const name = await ctx.objects.get(address, "name");
          const n = name.kind === "value" ? (name.value as string) : "";
          if (!Object.prototype.hasOwnProperty.call(args.values, n)) continue;
          seen.add(n);
          ops.push({
            op: "set",
            address,
            path: "value",
            value: args.values[n],
          });
        }
        if (ops.length > 0) {
          unchanged();
          const out = await ctx.objects.batch(ops, {
            label: t(DOC.fillMergeFields),
          });
          if (!out.applied)
            throw new Error(
              `failed: ${out.reason ?? "the fields were not written"}`,
            );
        }
        return {
          filled: ops.length,
          unknown: Object.keys(args.values).filter((k) => !seen.has(k)),
        };
      },
    ),
  ];
}

/** The typed twins of the Word commands (ADR 323): no arguments, an empty
 *  result; each runs the same command the shortcut and the control bar run,
 *  on the host's current text selection. */
function wordTypedCommands(
  deps: DocObjectModelDeps,
): TypedCommandContribution[] {
  return Object.values(WORD_COMMAND).map(
    (id) =>
      ({
        ...decl(id),
        handler: async () => {
          if (!(await deps.wordCommand?.(id)))
            throw new Error(
              `unavailable: ${id} needs the Word chrome (an edit context and a text selection)`,
            );
          return {};
        },
      }) as TypedCommandContribution,
  );
}

/** Doc ADR 613 — the typed twins of the review commands: each takes the
 *  arguments its command reads (a change or comment id, an author, a text)
 *  and answers `{ applied, id? }`; a refusal (nothing at the caret, no
 *  change by that author) answers `applied: false` with the reason. */
function reviewTypedCommands(
  deps: DocObjectModelDeps,
): TypedCommandContribution[] {
  return Object.values(REVIEW_COMMAND).map(
    (id) =>
      ({
        ...decl(id),
        handler: async (_ctx: unknown, args: ReviewArgs) => {
          const out = await deps.reviewCommand?.(id, args ?? {});
          if (out === undefined || out === false)
            throw new Error(
              `unavailable: ${id} needs the Word chrome (the wordDocument context)`,
            );
          return out.id === undefined
            ? { applied: out.applied }
            : { applied: out.applied, id: out.id };
        },
      }) as TypedCommandContribution,
  );
}

/** Doc ADR 630 — the typed twins of the story commands: no arguments;
 *  each runs what its menu row runs and answers `{ applied, story? }`, the
 *  story shown or gone to (Go to next overset story with none overset
 *  answers `applied: false`). */
function storyTypedCommands(
  deps: DocObjectModelDeps,
): TypedCommandContribution[] {
  return STORY_COMMANDS.map(
    (id) =>
      ({
        ...decl(id),
        handler: async () => {
          const out = await deps.storyCommand?.(id);
          if (out === undefined || out === false)
            throw new Error(
              `unavailable: ${id} needs the story contribution (the editor's shell)`,
            );
          return out.storyId === undefined
            ? { applied: out.applied }
            : { applied: out.applied, story: `story:${out.storyId}` };
        },
      }) as TypedCommandContribution,
  );
}

// ------------------------------------------------------------ entry

export interface DocObjectModelDeps {
  /** Place a .docx into the current document (the bundle's embedded place). */
  place(
    name: string,
    bytes: Uint8Array,
  ): Promise<{ frame: ElementId; story: string | null } | null>;
  /** A document's bytes for export: its save-back, or the stored part. */
  exportBytes(state: DocState): Promise<Uint8Array | null>;
  /** Run a Word command by id (the Word chrome, ADR 608); false when the
   *  chrome is not contributed or the id is not a Word command. */
  wordCommand?(id: string): Promise<boolean>;
  /** Doc ADR 613 — run a review command by id with its typed arguments;
   *  false when the id is not one, undefined without the Word chrome. */
  reviewCommand?(
    id: string,
    args: ReviewArgs,
  ): Promise<ReviewResult | false | undefined>;
  /** Doc ADR 616 — the open document as a .docx (save-back, or a new
   *  package for a document that did not come from Word). */
  saveAsDocx?(): Promise<{ bytes: Uint8Array; fileName: string } | null>;
  /** Doc ADR 616 — pour RTF at the caret; the paragraphs inserted. */
  pasteRtf?(rtf: string): Promise<number>;
  /** Doc ADR 630 — run a story command by id; false when the id is not
   *  one or the story contribution is not there yet. */
  storyCommand?(id: string): Promise<StoryCommandResult | false>;
}

/** The bundle's object model over `host` (headless). */
export function createDocObjectModel(
  host: BundleHost,
  deps: DocObjectModelDeps,
): ObjectModelContribution {
  return {
    kinds: [
      documentKind(host),
      blockKind(host),
      runKind(host),
      mergeFieldKind(host),
    ],
    commands: [
      ...typedCommands(host, deps.place, deps.exportBytes, deps),
      ...wordTypedCommands(deps),
      ...reviewTypedCommands(deps),
      ...storyTypedCommands(deps),
    ],
    // Editor plan G3a: a paragraph's text, a merge field, a list's items.
    templateFields: docTemplateFields(host),
    batch: (ops) => planDocOps(host, ops),
  };
}

/** Register it with the host. */
export function contributeDocObjectModel(
  host: BundleHost,
  deps: DocObjectModelDeps,
): ObjectModelHandle {
  return host.contribute.objectModel(createDocObjectModel(host, deps));
}
